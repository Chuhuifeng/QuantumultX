/**
 * Loon 自动签到：WorkBuddy / Trae / Qoder
 *
 * 改写自 https://github.com/iicookies/auto-checkin （Python 版），
 * 接口地址、请求头、返回解析均与 Python 版保持一致。
 *
 * 使用方式：
 *   1. 导入 auto-checkin.plugin，开启 MITM 并安装/信任 Loon 证书；
 *   2. 用 Safari 打开并登录对应网站，Loon 会自动抓取凭证并弹通知：
 *        - WorkBuddy：https://www.codebuddy.cn
 *        - Trae：     https://www.trae.cn
 *        - Qoder：网页登录态无法直接签到，需在下方 QODER_PAT 填 pt- 开头的令牌
 *   3. 插件内置每天 10:05 自动签到（Qoder 每日额度 10:00 刷新）。
 */

'use strict';

// ============ 需要手动配置的项 ============

// Qoder 只有 PAT 鉴权，无法从网页 Cookie 抓到。
// 打开 https://qoder.cn/account/integrations 创建 pt- 开头的令牌后填到这里。
const QODER_PAT = '';

// 可选：Trae 桌面端 Aha 设备号（16 位数字），用于规避 9074「当前参与用户太多」。
// 一般留空即可，Loon 会优先使用从 Safari 请求里抓到的 x-device-id。
const TRAE_DEVICE_OVERRIDE = '';

// ==========================================

const WB_BASE = 'https://www.codebuddy.cn';
const WB_AUTH = 'https://copilot.tencent.com';
const WB_UA = 'CLI/2.63.2 CodeBuddy/2.63.2';

const TRAE_BASE = 'https://api.trae.cn';
const TRAE_AUTH = 'https://api.trae.com.cn';
const TRAE_UA = 'Trae/0.1.43';
const TRAE_CLIENT_ID = 'en1oxy7wnw8j9n';

const QODER_BASE = 'https://openapi.qoder.com.cn';
const QODER_UA = 'Qoder';

const K = {
  WB_AUTHZ: 'ac_wb_authz',
  WB_REFRESH: 'ac_wb_refresh',
  WB_EXPIRES: 'ac_wb_expires',
  WB_COOKIE: 'ac_wb_cookie',
  TRAE_AUTHZ: 'ac_trae_authz',
  TRAE_REFRESH: 'ac_trae_refresh',
  TRAE_DEVICE: 'ac_trae_device',
  TRAE_EXPIRES: 'ac_trae_expires',
  TRAE_USER: 'ac_trae_user',
  QODER_PAT: 'ac_qoder_pat',
};

// ============ 基础工具 ============

function storeGet(key) {
  try {
    return $persistentStore.read(key) || '';
  } catch (e) {
    return '';
  }
}

function storeSet(key, value) {
  try {
    $persistentStore.write(String(value), key);
  } catch (e) {}
}

function getHeader(headers, name) {
  if (!headers) return '';
  const target = String(name).toLowerCase();
  for (const key in headers) {
    if (String(key).toLowerCase() === target) {
      const v = headers[key];
      return Array.isArray(v) ? v.join('; ') : String(v == null ? '' : v);
    }
  }
  return '';
}

function notify(title, subtitle, content) {
  try {
    $notification.post(title || '自动签到', subtitle || '', content || '');
  } catch (e) {}
}

function saveCred(key, value, label) {
  if (!value) return false;
  const old = storeGet(key);
  if (old === value) return false;
  storeSet(key, value);
  if (!old && label) {
    notify('自动签到', label + ' 凭证已抓取', '之后将按计划自动签到');
    console.log('[capture] ' + label + ' -> ' + String(value).slice(0, 12) + '***');
  }
  return true;
}

// 统一 HTTP 封装：返回解析后的 JSON，并附加 _status；网络错误返回 {error}
function request(method, url, headers, body) {
  return new Promise(function (resolve) {
    const opts = { url: url, headers: headers || {}, timeout: 10000 };
    if (body !== undefined && body !== null) opts.body = body;
    const cb = function (err, resp, data) {
      if (err) return resolve({ error: String(err) });
      let json;
      try {
        json = data ? JSON.parse(data) : {};
      } catch (e) {
        json = { _raw: data || '' };
      }
      if (!json || typeof json !== 'object') json = { _raw: String(json) };
      json._status = resp && resp.status ? resp.status : 0;
      resolve(json);
    };
    if (String(method).toUpperCase() === 'GET') $httpClient.get(opts, cb);
    else $httpClient.post(opts, cb);
  });
}

function isAuthFail(r) {
  if (!r || typeof r !== 'object') return false;
  if (r.code === 1001) return true;
  return r._status === 401 || r._status === 403;
}

function toEpoch(v) {
  const n = Number(v);
  if (!n || n <= 0) return null;
  return n > 1e12 ? Math.floor(n / 1000) : n;
}

function pad2(n) {
  return n < 10 ? '0' + n : String(n);
}

function fmtNum(n) {
  const v = Number(n);
  return v % 1 === 0 ? String(v) : String(Math.round(v * 100) / 100);
}

function bodyOf(obj) {
  return typeof obj === 'string' ? obj : String(obj == null ? '' : obj);
}

// ============ 抓取：Safari 登录时保存凭证 ============

function handleRequest() {
  const url = $request.url || '';
  const headers = $request.headers || {};
  const body = bodyOf($request.body || '');
  const authz = getHeader(headers, 'authorization');
  const cookie = getHeader(headers, 'cookie');

  // WorkBuddy：网页/接口请求里的 Bearer token 与 Cookie
  if (/^https?:\/\/(www\.)?codebuddy\.cn\//.test(url)) {
    if (/^Bearer\s+/i.test(authz)) saveCred(K.WB_AUTHZ, authz, 'WorkBuddy');
    if (cookie) saveCred(K.WB_COOKIE, cookie, storeGet(K.WB_AUTHZ) ? '' : 'WorkBuddy');
  }

  // WorkBuddy：刷新 token 时抓 refreshToken
  if (/^https?:\/\/copilot\.tencent\.com\/v2\/plugin\/auth\//.test(url)) {
    const rt = getHeader(headers, 'x-refresh-token');
    if (rt) saveCred(K.WB_REFRESH, rt, '');
  }

  // Trae：接口请求里的 Cloud-IDE-JWT 与 x-device-id
  if (/^https?:\/\/[^\/]*trae\.(cn|com\.cn)\//i.test(url)) {
    if (/^Cloud-IDE-JWT\s+/i.test(authz)) saveCred(K.TRAE_AUTHZ, authz, 'Trae');
    const did = getHeader(headers, 'x-device-id');
    if (did) saveCred(K.TRAE_DEVICE, did, '');
  }

  // Trae：ExchangeToken 请求体里的 refreshToken / userId
  if (/\/cloudide\/api\/v3\/trae\/oauth\/ExchangeToken/.test(url) && body) {
    try {
      const b = JSON.parse(body) || {};
      if (b.RefreshToken) saveCred(K.TRAE_REFRESH, b.RefreshToken, '');
      if (b.UserID) saveCred(K.TRAE_USER, b.UserID, '');
    } catch (e) {}
  }

  // Qoder：只接受 pt- 开头的 PAT，避免把网页短期 token 存进来
  if (/^https?:\/\/openapi\.qoder\.com\.cn\//.test(url)) {
    const m = /^Bearer\s+(pt-[A-Za-z0-9_-]+)$/i.exec(authz);
    if (m) saveCred(K.QODER_PAT, m[1], 'Qoder');
    const pt = getHeader(headers, 'personal-token') || getHeader(headers, 'x-personal-token');
    if (/^pt-/.test(pt)) saveCred(K.QODER_PAT, pt, 'Qoder');
  }

  $done({});
}

function handleResponse() {
  const url = ($request && $request.url) || '';
  const body = $response && $response.body ? bodyOf($response.body) : '';
  let json = {};
  try {
    json = JSON.parse(body || '{}') || {};
  } catch (e) {
    json = {};
  }

  // WorkBuddy：登录/刷新接口返回 accessToken、refreshToken
  if (/^https?:\/\/copilot\.tencent\.com\/v2\/plugin\/auth\/token/.test(url)) {
    const d = json.data || json || {};
    if (d.accessToken || d.access_token) {
      saveCred(K.WB_AUTHZ, 'Bearer ' + (d.accessToken || d.access_token), 'WorkBuddy');
    }
    const rt = d.refreshToken || d.refresh_token;
    if (rt) saveCred(K.WB_REFRESH, rt, '');
    const expiresIn = Number(d.expiresIn || d.expires_in || 0);
    if (expiresIn > 0) {
      storeSet(K.WB_EXPIRES, String(Math.floor(Date.now() / 1000) + expiresIn));
    }
  }

  // Trae：ExchangeToken 返回 Token、RefreshToken、BoundDeviceID
  if (/\/cloudide\/api\/v3\/trae\/oauth\/ExchangeToken/.test(url)) {
    const r = json.Result || json.data || {};
    if (r.Token) saveCred(K.TRAE_AUTHZ, 'Cloud-IDE-JWT ' + r.Token, 'Trae');
    if (r.RefreshToken) saveCred(K.TRAE_REFRESH, r.RefreshToken, '');
    if (r.BoundDeviceID) saveCred(K.TRAE_DEVICE, r.BoundDeviceID, '');
    const exp = toEpoch(r.TokenExpireAt || r.expiresAt);
    if (exp) storeSet(K.TRAE_EXPIRES, String(exp));
  }

  $done({});
}

// ============ WorkBuddy（腾讯 CodeBuddy 国内版） ============

function wbHeaders() {
  const h = {
    'User-Agent': WB_UA,
    'Content-Type': 'application/json',
    'X-Requested-With': 'XMLHttpRequest',
    Referer: WB_BASE + '/',
    Origin: WB_BASE,
  };
  const authz = storeGet(K.WB_AUTHZ);
  const cookie = storeGet(K.WB_COOKIE);
  if (authz) h.Authorization = authz;
  if (cookie) h.Cookie = cookie;
  return h;
}

function wbDead(r) {
  const raw = JSON.stringify(r || {});
  return raw.indexOf('Offline user session not found') !== -1 || raw.indexOf('12153') !== -1;
}

async function wbRefresh() {
  const rt = storeGet(K.WB_REFRESH);
  if (!rt) return false;
  const r = await request(
    'POST',
    WB_AUTH + '/v2/plugin/auth/token/refresh',
    {
      'User-Agent': WB_UA,
      'Content-Type': 'application/json',
      'X-Refresh-Token': rt,
      'X-Auth-Refresh-Source': 'workbuddy',
    },
    '{}'
  );
  const d = (r && (r.data || r)) || {};
  const access = d.accessToken || d.access_token;
  if (!access) return false;
  saveCred(K.WB_AUTHZ, 'Bearer ' + access, 'WorkBuddy');
  const newRt = d.refreshToken || d.refresh_token;
  if (newRt) storeSet(K.WB_REFRESH, newRt);
  storeSet(K.WB_EXPIRES, String(Math.floor(Date.now() / 1000) + Number(d.expiresIn || d.expires_in || 7 * 24 * 3600)));
  return true;
}

function wbParseCheckin(r) {
  if (r._status === 401 || r._status === 403) return '认证失败 (HTTP ' + r._status + ')';
  const code = r.code;
  const msg = r.message || r.msg || '';
  const data = r.data || {};
  if (code === 0 || code === 200 || r.success) {
    let text = '签到成功';
    if (data.credit !== undefined && data.credit !== null) text += ' +' + data.credit + '积分';
    if (data.streak_days) text += '，连续' + data.streak_days + '天';
    return text;
  }
  const raw = JSON.stringify(r || {});
  const kws = ['已签到', '已领取', '明日', 'already', 'claimed', 'checked', 'today_checked_in'];
  for (let i = 0; i < kws.length; i++) {
    if (String(msg).indexOf(kws[i]) !== -1 || raw.indexOf(kws[i]) !== -1) {
      return '今日已签到' + (msg ? ' (' + msg + ')' : '');
    }
  }
  return '签到结果: code=' + code + ' msg=' + msg;
}

function wbParseCredits(r) {
  const d = r.data || {};
  const resp = d.Response || {};
  const rd = resp.Data || {};
  let total = rd.TotalDosage;
  if (total === undefined || total === null) {
    const cands = [d.credits, d.totalCredits, d.balance, d.TotalCount];
    for (let i = 0; i < cands.length; i++) {
      if (cands[i] !== undefined && cands[i] !== null) {
        total = cands[i];
        break;
      }
    }
  }
  return total === undefined || total === null ? '' : '当前积分: ' + total;
}

async function checkinWorkBuddy() {
  const out = { name: 'WorkBuddy', status: '', credits: '' };
  if (!storeGet(K.WB_AUTHZ) && !storeGet(K.WB_COOKIE)) {
    out.status = '未抓取凭证，请用 Safari 登录 codebuddy.cn';
    return out;
  }

  const exp = Number(storeGet(K.WB_EXPIRES) || 0);
  if (storeGet(K.WB_REFRESH) && (!storeGet(K.WB_AUTHZ) || (exp && exp - Date.now() / 1000 < 86400))) {
    await wbRefresh();
  }

  let st = await request('POST', WB_BASE + '/v2/billing/meter/checkin-activity-status', wbHeaders(), '{}');
  if (st.error) {
    out.status = '网络错误: ' + st.error;
    return out;
  }

  if ((wbDead(st) || isAuthFail(st)) && storeGet(K.WB_REFRESH)) {
    if (await wbRefresh()) {
      st = await request('POST', WB_BASE + '/v2/billing/meter/checkin-activity-status', wbHeaders(), '{}');
      if (st.error) {
        out.status = '网络错误: ' + st.error;
        return out;
      }
    }
  }

  if (wbDead(st) || isAuthFail(st)) {
    out.status = '凭证已失效，请用 Safari 重新登录 codebuddy.cn';
    return out;
  }

  const r = await request('POST', WB_BASE + '/v2/billing/meter/daily-checkin', wbHeaders(), '{}');
  if (r.error) {
    out.status = '签到请求失败: ' + r.error;
    return out;
  }
  out.status = wbParseCheckin(r);

  const cr = await request('POST', WB_BASE + '/v2/billing/meter/get-user-resource', wbHeaders(), '{}');
  if (!cr.error) out.credits = wbParseCredits(cr);
  return out;
}

// ============ Trae（字节 Trae 国内版） ============

function traeHeaders() {
  const h = {
    'Content-Type': 'application/json',
    'X-User-Region': 'CN',
    'User-Agent': TRAE_UA,
  };
  const authz = storeGet(K.TRAE_AUTHZ);
  const device = TRAE_DEVICE_OVERRIDE || storeGet(K.TRAE_DEVICE);
  if (authz) h.Authorization = authz;
  if (device) h['x-device-id'] = device;
  return h;
}

async function traeRefresh() {
  const rt = storeGet(K.TRAE_REFRESH);
  if (!rt) return false;
  const r = await request(
    'POST',
    TRAE_AUTH + '/cloudide/api/v3/trae/oauth/ExchangeToken',
    { 'Content-Type': 'application/json' },
    JSON.stringify({
      ClientID: TRAE_CLIENT_ID,
      RefreshToken: rt,
      ClientSecret: '-',
      UserID: storeGet(K.TRAE_USER) || '',
    })
  );
  const res = (r && (r.Result || r.data)) || {};
  if (!res.Token) return false;
  saveCred(K.TRAE_AUTHZ, 'Cloud-IDE-JWT ' + res.Token, 'Trae');
  if (res.RefreshToken) storeSet(K.TRAE_REFRESH, res.RefreshToken);
  if (res.BoundDeviceID) storeSet(K.TRAE_DEVICE, res.BoundDeviceID);
  const exp = toEpoch(res.TokenExpireAt || res.expiresAt);
  if (exp) storeSet(K.TRAE_EXPIRES, String(exp));
  return true;
}

function traeParseClaim(r) {
  if (!r) return '领取请求无响应';
  if (r.error) return '领取请求失败: ' + r.error;
  const code = r.code;
  const msg = r.message || r.Message || '';
  const data = r.data || r.Result || {};
  if (code === 0 || code === 200 || r.success || (data && data.success)) return '领取成功';
  if (code === 9074) return '服务端限流，领取失败 (' + msg + ')';
  const raw = JSON.stringify(r || {});
  const kws = ['已签到', '已领取', '明日再来', 'already', 'checked', 'claimed'];
  for (let i = 0; i < kws.length; i++) {
    if (String(msg).indexOf(kws[i]) !== -1 || raw.indexOf(kws[i]) !== -1) {
      return '今日已领取 (' + msg + ')';
    }
  }
  if (code === 1001) return '认证失败，无法确认领取状态 (' + msg + ')';
  if (r._status === 401 || r._status === 403) return '认证失败，无法确认领取状态 (HTTP ' + r._status + ')';
  return '领取结果: code=' + code + ' msg=' + msg;
}

function traeParseCredits(r) {
  const packs = r.user_entitlement_pack_list || [];
  let total = 0;
  const parts = [];
  if (Array.isArray(packs)) {
    packs.forEach(function (pk) {
      const quota = (pk.entitlement_base_info || {}).quota || pk.quota || {};
      const limit = Number(quota.credits_limit || 0);
      if (limit) {
        parts.push((pk.group_name || pk.display_desc || '') + '=' + limit);
        total += limit;
      }
    });
  }
  if (parts.length) return '当前积分: ' + total + ' (' + parts.slice(0, 3).join(', ') + ')';
  const data = r.data || r.Result || {};
  const credits = data.credits || data.balance || data.totalCredits || data.workCredits;
  return credits === undefined || credits === null ? '' : '当前积分: ' + credits;
}

async function checkinTrae() {
  const out = { name: 'Trae', status: '', credits: '' };
  if (!storeGet(K.TRAE_AUTHZ)) {
    out.status = '未抓取凭证，请用 Safari 登录 trae.cn';
    return out;
  }

  const exp = Number(storeGet(K.TRAE_EXPIRES) || 0);
  if (storeGet(K.TRAE_REFRESH) && (exp && exp - Date.now() / 1000 < 86400)) {
    await traeRefresh();
  }

  let st = await request('POST', TRAE_BASE + '/trae/api/v2/ug/checkin_credits/status', traeHeaders(), '{}');
  if (st.error) {
    out.status = '网络错误: ' + st.error;
    return out;
  }
  if (isAuthFail(st) && storeGet(K.TRAE_REFRESH) && (await traeRefresh())) {
    st = await request('POST', TRAE_BASE + '/trae/api/v2/ug/checkin_credits/status', traeHeaders(), '{}');
    if (st.error) {
      out.status = '网络错误: ' + st.error;
      return out;
    }
  }
  if (isAuthFail(st)) {
    out.status = '认证失败，请用 Safari 重新登录 trae.cn';
    return out;
  }

  if (st.checked_in) {
    out.status = '今日已领取';
    if (st.credits) out.status += ' +' + st.credits;
    const cr0 = await request('POST', TRAE_BASE + '/trae/api/v2/pay/ide_user_ent_usage', traeHeaders(), '{}');
    if (!cr0.error) out.credits = traeParseCredits(cr0);
    return out;
  }

  let r = await request('POST', TRAE_BASE + '/trae/api/v2/ug/checkin_credits/claim', traeHeaders(), '{}');
  if (isAuthFail(r) && storeGet(K.TRAE_REFRESH) && (await traeRefresh())) {
    r = await request('POST', TRAE_BASE + '/trae/api/v2/ug/checkin_credits/claim', traeHeaders(), '{}');
  }
  out.status = traeParseClaim(r);

  const cr = await request('POST', TRAE_BASE + '/trae/api/v2/pay/ide_user_ent_usage', traeHeaders(), '{}');
  if (!cr.error) out.credits = traeParseCredits(cr);
  return out;
}

// ============ Qoder（阿里 Qoder 国内版，PAT 鉴权） ============

function qoderHeaders(token) {
  const h = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
    'User-Agent': QODER_UA,
  };
  if (token) {
    h.Authorization = 'Bearer ' + token;
    h['Cosy-ClientType'] = '10';
  }
  return h;
}

async function qoderExchange(pat) {
  const fields = ['personal_token', 'personal_access_token'];
  for (let i = 0; i < fields.length; i++) {
    const payload = {};
    payload[fields[i]] = pat;
    const r = await request('POST', QODER_BASE + '/api/v1/jobToken/exchange', qoderHeaders(''), JSON.stringify(payload));
    if (r.error) continue;
    const token = r.token || r.job_token || r.jobToken;
    if (token) return token;
  }
  return '';
}

function qoderInWindow(c) {
  if (!c || typeof c !== 'object') return true;
  const now = Date.now() / 1000;
  const start = toEpoch(c.startAt);
  const end = toEpoch(c.endAt);
  if (start !== null && now < start) return false;
  if (end !== null && now > end) return false;
  return true;
}

function qoderAmount(node) {
  if (!node || typeof node !== 'object') return 0;
  const benefit = node.benefit;
  if (benefit && typeof benefit === 'object') {
    const keys = ['amount', 'value', 'credits'];
    for (let i = 0; i < keys.length; i++) {
      const v = benefit[keys[i]];
      if (v !== undefined && v !== null && !isNaN(Number(v))) return Number(v);
    }
  }
  const direct = ['amount', 'credits'];
  for (let i = 0; i < direct.length; i++) {
    const v = node[direct[i]];
    if (v !== undefined && v !== null && !isNaN(Number(v))) return Number(v);
  }
  return 0;
}

async function checkinQoder() {
  const out = { name: 'Qoder', status: '', credits: '' };
  const pat = String(QODER_PAT || storeGet(K.QODER_PAT) || '').trim();
  if (!pat) {
    out.status = '未配置 PAT，请在脚本顶部填写或在 qoder.cn 创建';
    return out;
  }

  const token = await qoderExchange(pat);
  if (!token) {
    out.status = 'PAT 无效或已过期，请重新创建';
    return out;
  }

  const resp = await request('GET', QODER_BASE + '/sash/api/v1/me/campaigns', qoderHeaders(token));
  if (resp.error) {
    out.status = '查询活动失败: ' + resp.error;
    return out;
  }
  if (isAuthFail(resp)) {
    out.status = 'job token 无效，PAT 可能已失效';
    return out;
  }

  const campaigns = Array.isArray(resp.campaigns) ? resp.campaigns : [];
  const benefits = campaigns.filter(function (c) {
    return c && c.actionType === 'CLAIM_BENEFIT';
  });
  const claimable = benefits.filter(function (c) {
    return c.claimStatus === 'CLAIMABLE';
  });

  if (claimable.length) {
    let total = 0;
    const fails = [];
    for (let i = 0; i < claimable.length; i++) {
      const c = claimable[i];
      const cid = String(c.campaignId || c.id || '');
      if (!cid) {
        fails.push('活动缺少 id');
        continue;
      }
      const r = await request(
        'POST',
        QODER_BASE + '/sash/api/v1/me/campaigns/' + encodeURIComponent(cid) + '/claim',
        qoderHeaders(token),
        '{}'
      );
      const body = (r && (r.data || r)) || {};
      const ok = body.status === 'CLAIMED' || body.replayed === true;
      if (!ok) {
        fails.push('领取未成功');
        continue;
      }
      total += qoderAmount(body) || qoderAmount(c);
    }
    if (fails.length) {
      out.status = '部分活动领取失败（' + fails.length + '/' + claimable.length + '）: ' + fails[0];
    } else {
      out.status = '领取成功';
      if (total) out.credits = '本次获得: ' + fmtNum(total) + ' Credits';
    }
    return out;
  }

  const claimed = benefits.some(function (c) {
    return c.claimStatus === 'CLAIMED' && qoderInWindow(c);
  });
  if (claimed) {
    out.status = '今日已领取';
    return out;
  }
  out.status = '本轮活动未下发（10:00 后刷新，稍后重试）';
  return out;
}

// ============ 定时任务入口 ============

function hasWorkBuddy() {
  return !!(storeGet(K.WB_AUTHZ) || storeGet(K.WB_COOKIE));
}

function hasTrae() {
  return !!storeGet(K.TRAE_AUTHZ);
}

function hasQoder() {
  return !!(String(QODER_PAT || '').trim() || storeGet(K.QODER_PAT));
}

async function runAll() {
  const jobs = [];
  if (hasWorkBuddy()) jobs.push(checkinWorkBuddy());
  if (hasTrae()) jobs.push(checkinTrae());
  if (hasQoder()) jobs.push(checkinQoder());

  if (!jobs.length) {
    notify('自动签到', '未抓取到任何凭证', '请用 Safari 登录 codebuddy.cn / trae.cn；Qoder 需填写 PAT');
    $done();
    return;
  }

  const results = await Promise.all(
    jobs.map(function (p) {
      return p.catch(function (e) {
        return { name: '签到', status: '异常: ' + e, credits: '' };
      });
    })
  );

  const lines = results.map(function (r) {
    let line = r.name + ': ' + (r.status || '未知');
    if (r.credits) line += '\n  ' + r.credits;
    return line;
  });
  const now = new Date();
  const dateText = now.getFullYear() + '-' + pad2(now.getMonth() + 1) + '-' + pad2(now.getDate());

  console.log('[checkin] ' + lines.join(' | '));
  notify('自动签到 ' + dateText, '', lines.join('\n'));
  $done();
}

// ============ 分发 ============

if (typeof $response !== 'undefined' && $response) {
  handleResponse();
} else if (typeof $request !== 'undefined' && $request) {
  handleRequest();
} else {
  runAll();
}
