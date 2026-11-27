/**
 * Loon 版每日自动签到：WorkBuddy(CodeBuddy 国内版) + Trae + Qoder
 * 移植自 https://github.com/iicookies/auto-checkin 的 checkin.py
 *
 * ========================== 用法一：自动抓取凭证（推荐）==========================
 * 把本文件同时挂到 Rewrite，Loon 会从客户端真实请求里提取 token 存到本地，
 * 签到 cron 的 argument 可以完全留空：
 *
 * [Script]
 * cron "5 10 * * *" script-path=https://raw.githubusercontent.com/Chuhuifeng/QuantumultX/refs/heads/main/WTQ.js, timeout=120, tag=每日签到, enabled=true
 *
 * [Rewrite]
 * http-request ^https:\/\/(www\.)?codebuddy\.cn\/ script-path=https://raw.githubusercontent.com/Chuhuifeng/QuantumultX/refs/heads/main/WTQ.js, tag=WB抓取
 * http-request ^https:\/\/copilot\.tencent\.com\/ script-path=https://raw.githubusercontent.com/Chuhuifeng/QuantumultX/refs/heads/main/WTQ.js, tag=WB抓取
 * http-response ^https:\/\/copilot\.tencent\.com\/v2\/plugin\/auth\/token script-path=https://raw.githubusercontent.com/Chuhuifeng/QuantumultX/refs/heads/main/WTQ.js, requires-body=true, tag=WB登录抓取
 * http-request ^https:\/\/api\.trae\.cn\/ script-path=https://raw.githubusercontent.com/Chuhuifeng/QuantumultX/refs/heads/main/WTQ.js, tag=Trae抓取
 * http-response ^https:\/\/api\.trae\.com\.cn\/cloudide\/api\/v3\/trae\/oauth\/ExchangeToken script-path=https://raw.githubusercontent.com/Chuhuifeng/QuantumultX/refs/heads/main/WTQ.js, requires-body=true, tag=Trae刷新抓取
 *
 * [MITM]
 * hostname = %APPEND% www.codebuddy.cn, copilot.tencent.com, api.trae.cn, api.trae.com.cn
 *
 * 说明：开着 Loon 正常使用 WorkBuddy / Trae 客户端，token 会自动写入本地存储；
 * 抓到新凭证时会弹一次「凭证已更新」通知。Qoder 的 PAT 无法从流量中获取，必须手填。
 *
 * ========================== 用法二：手填凭证 ==========================
 * cron "5 10 * * *" script-path=https://raw.githubusercontent.com/Chuhuifeng/QuantumultX/refs/heads/main/WTQ.js, timeout=120, tag=每日签到, enabled=true, argument=wb=ACCESS|REFRESH|0|me&trae=ACCESS|REFRESH|USERID|DEVICEID|me&qoder=pt-xxxx|me
 *
 * argument 说明（字段用 | 分隔，多个账号追加 wb2 / trae2 / qoder2 ...）：
 *   wb    = accessToken | refreshToken | expiresAt(秒，可填 0) | 名称
 *   trae  = accessToken | refreshToken | userId | deviceId | 名称
 *   qoder = PAT(pt- 开头) | 名称
 *
 * 只填 refreshToken（accessToken 留空、expiresAt 填 0）也能用，脚本会先自动刷新。
 * 首次运行后刷新得到的 token 会写入 Loon 本地存储，后续运行自动沿用；
 * 想换号或更新凭证时，改 argument 里的 refreshToken / PAT 即可覆盖旧值；
 * 把 argument 清空则回到自动抓取模式。
 */

const REFRESH_MARGIN = 24 * 3600; // 提前 24 小时刷新

function nowSec() {
  return Math.floor(Date.now() / 1000);
}

function s(v) {
  return v === undefined || v === null ? '' : String(v);
}

// ---------------------------------------------------------------------------
// HTTP 封装：统一返回 JSON 对象，附带 _status；网络错误返回 { _err }
// ---------------------------------------------------------------------------
function http(method, url, headers, body) {
  return new Promise((resolve) => {
    const opt = { url: url, headers: headers || {}, timeout: 20000 };
    if (body !== undefined && body !== null) {
      opt.body = typeof body === 'string' ? body : JSON.stringify(body);
    }
    const cb = (err, resp, data) => {
      if (err) {
        resolve({ _err: String(err) });
        return;
      }
      let obj;
      try {
        obj = data ? JSON.parse(data) : {};
      } catch (e) {
        obj = { _raw: data };
      }
      if (!obj || typeof obj !== 'object') obj = { _raw: String(obj) };
      obj._status = resp && resp.status ? resp.status : 0;
      resolve(obj);
    };
    if (method === 'GET') $httpClient.get(opt, cb);
    else $httpClient.post(opt, cb);
  });
}

function isAuthFail(r) {
  if (!r || typeof r !== 'object') return false;
  if (r.code === 1001) return true;
  return r._status === 401 || r._status === 403;
}

function needsRefresh(cred) {
  if (!cred.expiresAt) return true;
  return cred.expiresAt - nowSec() < REFRESH_MARGIN;
}

// ---------------------------------------------------------------------------
// WorkBuddy（腾讯 CodeBuddy 国内版）
// ---------------------------------------------------------------------------
const WB = {
  BASE: 'https://www.codebuddy.cn',
  AUTH: 'https://copilot.tencent.com',
  UA: 'CLI/2.63.2 CodeBuddy/2.63.2',
  DEAD_MARKERS: ['Offline user session not found', '12153'],
};

function wbHeaders(c) {
  return {
    'User-Agent': WB.UA,
    'Authorization': 'Bearer ' + c.accessToken, // 实测必须带 Bearer
    'Content-Type': 'application/json',
  };
}

async function wbRefresh(c) {
  // 注意：刷新接口不读 body，refreshToken 必须放 X-Refresh-Token 头
  const r = await http('POST', WB.AUTH + '/v2/plugin/auth/token/refresh', {
    'User-Agent': WB.UA,
    'Content-Type': 'application/json',
    'X-Refresh-Token': c.refreshToken,
    'X-Auth-Refresh-Source': 'workbuddy',
  }, '{}');
  if (r._err) return false;
  const p = r.data && typeof r.data === 'object' ? r.data : r;
  const access = p.accessToken || p.access_token;
  if (!access) return false;
  const exp = p.expiresIn || p.expires_in || 0;
  c.accessToken = access;
  c.refreshToken = p.refreshToken || p.refresh_token || c.refreshToken;
  c.expiresAt = nowSec() + (exp || 7 * 24 * 3600);
  if (p.domain) c.domain = p.domain;
  return true;
}

function wbParseCheckin(r) {
  const code = r.code;
  const msg = s(r.message || r.msg);
  const data = r.data || {};
  if (r._status === 401 || r._status === 403) return '认证失败，无法签到 (HTTP ' + r._status + ')';
  if (code === 0 || code === 200 || r.success) {
    const credit = data.credit;
    const streak = data.streak_days;
    if (credit !== undefined && credit !== null) {
      return '签到成功 +' + credit + '积分' + (streak ? '，连续' + streak + '天' : '');
    }
    return '签到成功';
  }
  const raw = JSON.stringify(r);
  const kws = ['已签到', '已领取', '明日', 'already', 'claimed', 'checked', 'today_checked_in'];
  for (let i = 0; i < kws.length; i++) {
    if (msg.indexOf(kws[i]) >= 0 || raw.indexOf(kws[i]) >= 0) {
      if (data.today_checked_in || data.checked_in) return '今日已签到';
      return '今日已签到 (' + msg + ')';
    }
  }
  return '签到结果: code=' + code + ' msg=' + msg;
}

function wbParseCredits(r) {
  const data = r.data || {};
  const resp = data.Response || {};
  const rd = resp.Data || {};
  const total = rd.TotalDosage;
  if (total !== undefined && total !== null) return '当前积分: ' + total;
  const credits = data.credits || data.totalCredits || data.balance || data.TotalCount;
  if (credits === undefined || credits === null) return JSON.stringify(data).slice(0, 120);
  return '当前积分: ' + credits;
}

async function wbRun(c) {
  const res = { product: 'WorkBuddy', name: c.name };
  if (!c.accessToken && !c.refreshToken) {
    res.status = '未获取到凭证（请开 MITM 后登录客户端，或填写 argument）';
    return res;
  }
  // 有 refreshToken 才刷新；只抓到 accessToken 时直接用它签到
  if (needsRefresh(c) && c.refreshToken) {
    const ok = await wbRefresh(c);
    if (!ok && !c.accessToken) {
      res.status = 'token 失效，请重新获取凭证';
      return res;
    }
  }

  const st = await http('POST', WB.BASE + '/v2/billing/meter/checkin-activity-status', wbHeaders(c), '{}');
  if (st._err) {
    res.status = '查询状态失败: ' + st._err;
    return res;
  }
  const raw = JSON.stringify(st);
  for (let i = 0; i < WB.DEAD_MARKERS.length; i++) {
    if (raw.indexOf(WB.DEAD_MARKERS[i]) >= 0) {
      res.status = '会话已失效，请重新获取 refreshToken';
      return res;
    }
  }
  if (isAuthFail(st)) {
    res.status = '认证失败，accessToken 已失效（请重新登录客户端抓取）';
    return res;
  }

  const r = await http('POST', WB.BASE + '/v2/billing/meter/daily-checkin', wbHeaders(c), '{}');
  if (r._err) {
    res.status = '签到请求失败: ' + r._err;
    return res;
  }
  res.status = wbParseCheckin(r);

  const cr = await http('POST', WB.BASE + '/v2/billing/meter/get-user-resource', wbHeaders(c), '{}');
  if (cr._err) res.credits = '查询积分失败: ' + cr._err;
  else res.credits = wbParseCredits(cr);
  return res;
}

// ---------------------------------------------------------------------------
// Trae
// ---------------------------------------------------------------------------
const TRAE = {
  BASE: 'https://api.trae.cn',
  AUTH: 'https://api.trae.com.cn',
  UA: 'Trae/0.1.43',
};

function traeHeaders(c) {
  return {
    'Content-Type': 'application/json',
    'Authorization': 'Cloud-IDE-JWT ' + c.accessToken,
    'x-device-id': c.deviceId || '',
    'X-User-Region': 'CN',
    'User-Agent': TRAE.UA,
  };
}

async function traeRefresh(c) {
  const r = await http('POST', TRAE.AUTH + '/cloudide/api/v3/trae/oauth/ExchangeToken', {
    'Content-Type': 'application/json',
  }, JSON.stringify({
    ClientID: 'en1oxy7wnw8j9n',
    RefreshToken: c.refreshToken,
    ClientSecret: '-',
    UserID: c.userId || '',
  }));
  if (r._err) return { ok: false, rejected: false };

  const result = r.Result || r.data || {};
  const token = result.Token || result.AccessToken || result.access_token;
  if (!token) {
    // 带 Error.Code（如 20101 refresh token is invalid）说明被服务端明确拒绝
    const errCode = ((r.ResponseMetadata || {}).Error || {}).Code;
    return { ok: false, rejected: !!errCode };
  }
  c.accessToken = token;
  c.refreshToken = result.RefreshToken || result.refresh_token || c.refreshToken;
  if (result.BoundDeviceID && !c.deviceId) c.deviceId = s(result.BoundDeviceID);
  const exp = result.TokenExpireAt || result.expiresAt;
  if (exp) {
    const n = Number(exp);
    c.expiresAt = n > 1e12 ? Math.floor(n / 1000) : n;
  } else {
    c.expiresAt = nowSec() + 3600;
  }
  return { ok: true, rejected: false };
}

function traeParseClaim(r) {
  if (!r) return '领取请求无响应';
  if (r._err) return '领取请求失败: ' + r._err;
  const code = r.code;
  const msg = s(r.message || r.Message);
  const data = r.data || r.Result || {};
  if (code === 0 || code === 200 || r.success || data.success) return '领取成功';
  if (code === 9074) return '服务端限流，领取失败 (' + msg + ')';
  const raw = JSON.stringify(r);
  const kws = ['已签到', '已领取', '明日再来', 'already', 'checked', 'claimed'];
  for (let i = 0; i < kws.length; i++) {
    if (msg.indexOf(kws[i]) >= 0 || raw.indexOf(kws[i]) >= 0) return '今日已领取 (' + msg + ')';
  }
  if (code === 1001) return '认证失败，无法确认领取状态 (' + msg + ')';
  if (r._status === 401 || r._status === 403) return '认证失败，无法确认领取状态 (HTTP ' + r._status + ')';
  return '领取结果: code=' + code + ' msg=' + msg;
}

function traeParseCredits(r) {
  const packs = r.user_entitlement_pack_list || [];
  if (packs.length) {
    let total = 0;
    const parts = [];
    for (let i = 0; i < packs.length; i++) {
      const pk = packs[i] || {};
      const quota = (pk.entitlement_base_info || {}).quota || pk.quota || {};
      const limit = quota.credits_limit || 0;
      if (limit) {
        const name = pk.group_name || pk.display_desc || '';
        parts.push(name + '=' + limit);
        total += limit;
      }
    }
    if (parts.length) return '当前积分: ' + total + ' (' + parts.slice(0, 3).join(', ') + ')';
    return JSON.stringify(packs[0]).slice(0, 120);
  }
  const data = r.data || r.Result || {};
  const credits = data.credits || data.balance || data.totalCredits || data.workCredits;
  if (credits === undefined || credits === null) return JSON.stringify(r).slice(0, 120);
  return '当前积分: ' + credits;
}

async function traeQueryCredits(c, res) {
  const cr = await http('POST', TRAE.BASE + '/trae/api/v2/pay/ide_user_ent_usage', traeHeaders(c), '{}');
  if (cr._err) {
    res.credits = '查询积分失败: ' + cr._err;
    return;
  }
  const parsed = traeParseCredits(cr);
  if (parsed.indexOf('当前积分') === 0) res.credits = parsed;
}

async function traeRun(c) {
  const res = { product: 'Trae', name: c.name };
  if (!c.accessToken && !c.refreshToken) {
    res.status = '未获取到凭证（请开 MITM 后登录客户端，或填写 argument）';
    return res;
  }

  // 有 refreshToken 才刷新；只抓到 accessToken 时直接用它签到
  if (needsRefresh(c) && c.refreshToken) {
    const r = await traeRefresh(c);
    if (!r.ok && r.rejected && !c.accessToken) {
      res.status = 'token 失效，请重新获取凭证';
      return res;
    }
  }

  let st = await http('POST', TRAE.BASE + '/trae/api/v2/ug/checkin_credits/status', traeHeaders(c), '{}');
  if (st._err) {
    res.status = '查询状态失败: ' + st._err;
    return res;
  }
  if (isAuthFail(st)) {
    if (!c.refreshToken) {
      res.status = '认证失败，accessToken 已过期（请重新登录客户端抓取）';
      return res;
    }
    const r = await traeRefresh(c);
    if (!r.ok) {
      res.status = '认证失败，无法确认领取状态';
      return res;
    }
    st = await http('POST', TRAE.BASE + '/trae/api/v2/ug/checkin_credits/status', traeHeaders(c), '{}');
    if (st._err || isAuthFail(st)) {
      res.status = '认证失败，无法确认领取状态';
      return res;
    }
  }

  if (st.checked_in) {
    res.status = '今日已领取（status 确认）';
    if (st.credits) res.status += ' +' + st.credits;
    await traeQueryCredits(c, res);
    return res;
  }

  // 领取积分，9074 服务端限流时短间隔重试（受 Loon 脚本超时限制，勿设过长）
  const delays = [5000, 10000];
  let r = null;
  let authRetried = false;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt > 0) {
      const st2 = await http('POST', TRAE.BASE + '/trae/api/v2/ug/checkin_credits/status', traeHeaders(c), '{}');
      if (st2 && st2.checked_in) {
        res.status = '今日已领取（重试前确认）';
        await traeQueryCredits(c, res);
        return res;
      }
    }
    r = await http('POST', TRAE.BASE + '/trae/api/v2/ug/checkin_credits/claim', traeHeaders(c), '{}');
    if (r._err) {
      res.status = '领取请求失败: ' + r._err;
      return res;
    }
    if (r.code === 9074 && attempt < 2) {
      await sleep(delays[attempt]);
      continue;
    }
    if (isAuthFail(r) && !authRetried) {
      const rr = await traeRefresh(c);
      if (!rr.ok) {
        res.status = '认证失败，无法确认领取状态';
        return res;
      }
      authRetried = true;
      continue;
    }
    break;
  }

  res.status = traeParseClaim(r);
  await traeQueryCredits(c, res);
  return res;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// ---------------------------------------------------------------------------
// Qoder（阿里 Qoder 国内版，PAT 鉴权）
// ---------------------------------------------------------------------------
const QODER = {
  BASE: 'https://openapi.qoder.com.cn',
  UA: 'Qoder',
  ACTION_CLAIM: 'CLAIM_BENEFIT',
  STATUS_CLAIMABLE: 'CLAIMABLE',
  STATUS_CLAIMED: 'CLAIMED',
};

function qoderPlainHeaders() {
  return { 'Content-Type': 'application/json', 'Accept': 'application/json', 'User-Agent': QODER.UA };
}

function qoderAuthHeaders(token) {
  return {
    'Accept': 'application/json',
    'User-Agent': QODER.UA,
    'Cosy-ClientType': '10',
    'Authorization': 'Bearer ' + token,
  };
}

async function qoderExchange(pat) {
  // 服务端两种字段名都认，依次尝试；只用失败原因做提示，不提前退出
  let authStatus = 0;
  let lastErr = '';
  for (let i = 0; i < 2; i++) {
    const field = i === 0 ? 'personal_token' : 'personal_access_token';
    const body = {};
    body[field] = pat;
    const r = await http('POST', QODER.BASE + '/api/v1/jobToken/exchange', qoderPlainHeaders(), JSON.stringify(body));
    if (r._err) {
      lastErr = '网络请求失败: ' + r._err;
      continue;
    }
    const token = r.token || r.job_token || r.jobToken;
    if (token) return { ok: true, token: token };
    const status = r._status || 0;
    if ((status === 400 || status === 401 || status === 403) && !authStatus) authStatus = status;
    lastErr = JSON.stringify(r).slice(0, 200);
  }
  if (authStatus) return { ok: false, auth: true, status: authStatus };
  return { ok: false, auth: false, error: lastErr || '换取 job token 失败' };
}

function qoderInWindow(c) {
  function toEpoch(v) {
    if (typeof v === 'number' && v > 0) return v > 1e12 ? v / 1000 : v;
    return null;
  }
  const now = Date.now() / 1000;
  const start = toEpoch(c.startAt);
  const end = toEpoch(c.endAt);
  if (start !== null && now < start) return false;
  if (end !== null && now > end) return false;
  return true;
}

function qoderAmount(node) {
  if (!node || typeof node !== 'object') return null;
  const benefit = node.benefit;
  if (benefit && typeof benefit === 'object') {
    const keys = ['amount', 'value', 'credits'];
    for (let i = 0; i < keys.length; i++) {
      const v = benefit[keys[i]];
      if (v !== undefined && v !== null) {
        const n = Number(v);
        if (!isNaN(n)) return n;
      }
    }
  }
  const keys2 = ['amount', 'credits'];
  for (let i = 0; i < keys2.length; i++) {
    const v = node[keys2[i]];
    if (v !== undefined && v !== null) {
      const n = Number(v);
      if (!isNaN(n)) return n;
    }
  }
  return null;
}

async function qoderRun(c) {
  const res = { product: 'Qoder', name: c.name };
  if (!c.pat) {
    res.status = '未配置 PAT';
    return res;
  }

  const ex = await qoderExchange(c.pat);
  if (!ex.ok) {
    res.status = ex.auth
      ? 'PAT 无效或已过期 (HTTP ' + ex.status + ')'
      : (ex.error || '换取 job token 失败');
    return res;
  }
  const jobToken = ex.token;

  const resp = await http('GET', QODER.BASE + '/sash/api/v1/me/campaigns', qoderAuthHeaders(jobToken));
  if (resp._err) {
    res.status = '查询活动失败: ' + resp._err;
    return res;
  }
  if (isAuthFail(resp)) {
    res.status = 'job token 无效（PAT 可能已失效）';
    return res;
  }

  let campaigns = resp.campaigns;
  if (!Array.isArray(campaigns)) campaigns = [];
  const benefits = [];
  const claimable = [];
  for (let i = 0; i < campaigns.length; i++) {
    const item = campaigns[i];
    if (!item || typeof item !== 'object') continue;
    if (item.actionType !== QODER.ACTION_CLAIM) continue;
    benefits.push(item);
    if (item.claimStatus === QODER.STATUS_CLAIMABLE) claimable.push(item);
  }

  if (claimable.length) {
    let total = 0;
    const fails = [];
    for (let i = 0; i < claimable.length; i++) {
      const item = claimable[i];
      const cid = s(item.campaignId || item.id);
      if (!cid) {
        fails.push('活动缺少 id');
        continue;
      }
      let r = null;
      let token = jobToken;
      for (let t = 0; t < 2; t++) {
        r = await http('POST', QODER.BASE + '/sash/api/v1/me/campaigns/' + encodeURIComponent(cid) + '/claim',
          qoderAuthHeaders(token), '{}');
        if (!r._err && !isAuthFail(r)) break;
        // job token 中途过期：重新兑换后再试一次
        const ex2 = await qoderExchange(c.pat);
        if (!ex2.ok) {
          fails.push('重新兑换 job token 失败');
          r = null;
          break;
        }
        token = ex2.token;
      }
      if (!r) continue;
      if (r._err) {
        fails.push('领取请求失败: ' + r._err);
        continue;
      }
      const body = r.data && typeof r.data === 'object' ? r.data : r;
      const okClaim = body.status === QODER.STATUS_CLAIMED || body.replayed === true;
      if (!okClaim) {
        fails.push('领取未成功: ' + JSON.stringify(r).slice(0, 120));
        continue;
      }
      const amt = qoderAmount(body);
      const amt2 = amt !== null ? amt : qoderAmount(item);
      if (amt2) total += amt2;
    }
    if (fails.length) {
      res.status = '部分活动领取失败（' + fails.length + '/' + claimable.length + '）: ' + fails[0];
    } else {
      res.status = '领取成功';
      if (total) res.credits = '本次获得: ' + total + ' Credits';
    }
    return res;
  }

  for (let i = 0; i < benefits.length; i++) {
    if (benefits[i].claimStatus === QODER.STATUS_CLAIMED && qoderInWindow(benefits[i])) {
      res.status = '今日已领取';
      return res;
    }
  }
  res.status = '本轮活动未下发（每日 10:00 后重跑）';
  return res;
}

// ---------------------------------------------------------------------------
// 配置解析：argument 形如 wb=..|..&trae=..|..&qoder=..
// ---------------------------------------------------------------------------
function parseArgument() {
  const raw = typeof $argument !== 'undefined' && $argument ? String($argument) : '';
  const out = { wb: [], trae: [], qoder: [] };
  if (!raw) return out;

  const items = [];
  raw.split('&').forEach((kv) => {
    const i = kv.indexOf('=');
    if (i < 0) return;
    const key = kv.slice(0, i).trim();
    const val = kv.slice(i + 1).trim();
    if (!key || !val) return;
    const m = key.match(/^([a-zA-Z]+)(\d*)$/);
    if (!m) return;
    items.push({ product: m[1].toLowerCase(), idx: m[2] ? parseInt(m[2], 10) : 1, val: val });
  });
  items.sort((a, b) => a.idx - b.idx);

  items.forEach((it) => {
    const p = it.val.split('|').map((x) => x.trim());
    if (it.product === 'wb') {
      out.wb.push({
        name: p[3] || 'workbuddy' + it.idx,
        accessToken: p[0] || '',
        refreshToken: p[1] || '',
        expiresAt: Number(p[2] || 0),
        sig: p[1] || p[0] || '',
      });
    } else if (it.product === 'trae') {
      out.trae.push({
        name: p[4] || 'trae' + it.idx,
        accessToken: p[0] || '',
        refreshToken: p[1] || '',
        userId: p[2] || '',
        deviceId: p[3] || '',
        expiresAt: 0,
        sig: p[1] || p[0] || '',
      });
    } else if (it.product === 'qoder') {
      out.qoder.push({
        name: p[1] || 'qoder' + it.idx,
        pat: p[0] || '',
        sig: p[0] || '',
      });
    }
  });
  return out;
}

// ---------------------------------------------------------------------------
// 凭证持久化：刷新后的 token 写回本地存储，下次运行沿用，
// 只有 argument 里换了 refreshToken / PAT（sig 变化）才覆盖。
// ---------------------------------------------------------------------------
function storeKey(product, name) {
  return 'loon_auto_checkin_' + product + '_' + name;
}

function readSaved(key) {
  try {
    const raw = $persistentStore.read(key);
    return raw ? JSON.parse(raw) : null;
  } catch (e) {
    return null;
  }
}

function pickCred(product, cfg) {
  // cfg 为空表示走自动抓取模式，读固定的 default 存储
  if (!cfg) {
    const saved = readSaved(storeKey(product, 'default'));
    return saved && saved.data ? { cred: saved.data, key: storeKey(product, 'default') } : null;
  }
  const key = storeKey(product, cfg.name);
  const saved = readSaved(key);
  if (saved && saved.data) {
    // argument 没填 token 时用抓取结果；填了则按 sig 判断是沿用还是覆盖
    if (!cfg.sig) return { cred: saved.data, key: key };
    if (saved._originSig === cfg.sig) return { cred: saved.data, key: key };
  }
  return { cred: cfg, key: key };
}

function saveCred(key, cred, sig) {
  try {
    $persistentStore.write(JSON.stringify({ _originSig: sig, data: cred }), key);
  } catch (e) {
    // 忽略存储失败，不影响签到
  }
}

// ---------------------------------------------------------------------------
// 凭证自动抓取（Loon Rewrite 模式）
// 文件被 http-request / http-response 调用时 $request 存在，走这里而不是签到流程。
// ---------------------------------------------------------------------------
function isCaptureMode() {
  return typeof $request !== 'undefined' && $request && typeof $request.url === 'string';
}

function headerValue(headers, name) {
  if (!headers) return '';
  const lower = name.toLowerCase();
  for (const k in headers) {
    if (Object.prototype.hasOwnProperty.call(headers, k) && String(k).toLowerCase() === lower) {
      return headers[k];
    }
  }
  return '';
}

function captureSave(product, data) {
  const key = storeKey(product, 'default');
  const old = readSaved(key);
  const prev = old && old.data ? old.data : {};
  const changed = prev.accessToken !== data.accessToken
    || prev.refreshToken !== data.refreshToken
    || prev.pat !== data.pat;
  const sig = data.refreshToken || data.pat || data.accessToken || '';
  $persistentStore.write(JSON.stringify({ _originSig: sig, _captured: true, data: data }), key);
  return changed;
}

function parseWBTokenBody(body) {
  let j;
  try {
    j = JSON.parse(body || '{}');
  } catch (e) {
    return null;
  }
  const p = j.data && typeof j.data === 'object' ? j.data : j;
  const access = p.accessToken || p.access_token;
  if (!access) return null;
  const exp = Number(p.expiresIn || p.expires_in || 0);
  return {
    accessToken: access,
    refreshToken: p.refreshToken || p.refresh_token || '',
    expiresAt: exp ? nowSec() + exp : 0,
    domain: p.domain || '',
  };
}

function parseTraeTokenBody(body) {
  let j;
  try {
    j = JSON.parse(body || '{}');
  } catch (e) {
    return null;
  }
  const r = j.Result || j.data || {};
  const token = r.Token || r.AccessToken || r.access_token;
  if (!token) return null;
  const exp = r.TokenExpireAt || r.expiresAt;
  let expiresAt = nowSec() + 3600;
  if (exp) {
    const n = Number(exp);
    expiresAt = n > 1e12 ? Math.floor(n / 1000) : n;
  }
  return {
    accessToken: token,
    refreshToken: r.RefreshToken || r.refresh_token || '',
    deviceId: r.BoundDeviceID ? String(r.BoundDeviceID) : '',
    expiresAt: expiresAt,
  };
}

function captureFlow() {
  const url = $request.url || '';
  const headers = $request.headers || {};
  const hasResp = typeof $response !== 'undefined' && $response;
  const updated = [];

  try {
    // WorkBuddy：登录 / 刷新接口的响应里有完整的一对 token
    if (hasResp && /copilot\.tencent\.com\/v2\/plugin\/auth\/token/i.test(url)) {
      const wb = parseWBTokenBody($response.body);
      if (wb) {
        const old = readSaved(storeKey('workbuddy', 'default'));
        const prev = old && old.data ? old.data : {};
        if (captureSave('workbuddy', {
          name: 'default',
          accessToken: wb.accessToken,
          refreshToken: wb.refreshToken || prev.refreshToken || '',
          expiresAt: wb.expiresAt || prev.expiresAt || 0,
          uid: prev.uid || '',
          domain: wb.domain || prev.domain || 'codebuddy.cn',
        })) updated.push('WorkBuddy');
      }
    // WorkBuddy：日常请求头里的 Bearer token 兜底
    } else if (!hasResp && /(codebuddy\.cn|copilot\.tencent\.com)\//i.test(url)) {
      const m = /^Bearer\s+(.+)$/i.exec(headerValue(headers, 'Authorization'));
      if (m) {
        const old = readSaved(storeKey('workbuddy', 'default'));
        const prev = old && old.data ? old.data : {};
        if (prev.accessToken !== m[1]) {
          captureSave('workbuddy', {
            name: 'default',
            accessToken: m[1],
            refreshToken: prev.refreshToken || '',
            expiresAt: prev.expiresAt || 0,
            uid: prev.uid || '',
            domain: prev.domain || 'codebuddy.cn',
          });
          updated.push('WorkBuddy');
        }
      }
    }

    // Trae：ExchangeToken 响应里能拿到可续期的 refreshToken
    if (hasResp && /api\.trae\.com\.cn\/cloudide\/api\/v3\/trae\/oauth\/ExchangeToken/i.test(url)) {
      const t = parseTraeTokenBody($response.body);
      if (t) {
        const old = readSaved(storeKey('trae', 'default'));
        const prev = old && old.data ? old.data : {};
        if (captureSave('trae', {
          name: 'default',
          accessToken: t.accessToken,
          refreshToken: t.refreshToken || prev.refreshToken || '',
          userId: prev.userId || '',
          deviceId: t.deviceId || prev.deviceId || '',
          expiresAt: t.expiresAt || prev.expiresAt || 0,
        })) updated.push('Trae');
      }
    // Trae：日常请求头里的 JWT + 设备号兜底
    } else if (!hasResp && /api\.trae\.cn\//i.test(url)) {
      const m = /^Cloud-IDE-JWT\s+(.+)$/i.exec(headerValue(headers, 'Authorization'));
      if (m) {
        const old = readSaved(storeKey('trae', 'default'));
        const prev = old && old.data ? old.data : {};
        const dev = s(headerValue(headers, 'x-device-id'));
        if (prev.accessToken !== m[1] || (dev && dev !== prev.deviceId)) {
          captureSave('trae', {
            name: 'default',
            accessToken: m[1],
            refreshToken: prev.refreshToken || '',
            userId: prev.userId || '',
            deviceId: dev || prev.deviceId || '',
            expiresAt: prev.expiresAt || 0,
          });
          updated.push('Trae');
        }
      }
    }
  } catch (e) {
    // 抓取异常不能影响原请求
  }

  if (updated.length) {
    $notification.post('凭证已更新', updated.join(' / '), '已保存到本地，签到将自动使用');
  }
  // 响应阶段原样放回 body，避免改坏原始响应
  if (hasResp && typeof $response.body === 'string') $done({ body: $response.body });
  else $done({});
}

// ---------------------------------------------------------------------------
// 主流程
// ---------------------------------------------------------------------------
const FAIL_KEYWORDS = [
  'token 失效', '认证失败', '服务端限流', '未配置', '未获取到凭证', '未找到凭证', 'PAT',
  '部分活动领取失败', '活动未下发', '查询活动失败', 'job token 无效',
  '查询状态失败', '签到请求失败', '领取请求失败', '异常',
];

function isFailed(r) {
  const st = s(r.status);
  for (let i = 0; i < FAIL_KEYWORDS.length; i++) {
    if (st.indexOf(FAIL_KEYWORDS[i]) >= 0) return true;
  }
  return false;
}

function buildAccounts(product, cfgList) {
  const list = [];
  if (cfgList.length) {
    for (let i = 0; i < cfgList.length; i++) {
      const item = cfgList[i];
      const picked = pickCred(product, item);
      if (picked) list.push({ cred: picked.cred, key: picked.key, sig: item.sig });
    }
    return list;
  }
  const picked = pickCred(product, null);
  if (picked) {
    const c = picked.cred;
    list.push({ cred: c, key: picked.key, sig: c.refreshToken || c.pat || c.accessToken || '' });
  }
  return list;
}

async function main() {
  const cfg = parseArgument();
  const results = [];
  const tasks = [
    { label: 'WorkBuddy', list: buildAccounts('workbuddy', cfg.wb), run: wbRun },
    { label: 'Trae', list: buildAccounts('trae', cfg.trae), run: traeRun },
    { label: 'Qoder', list: buildAccounts('qoder', cfg.qoder), run: qoderRun },
  ];

  for (let i = 0; i < tasks.length; i++) {
    const t = tasks[i];
    for (let j = 0; j < t.list.length; j++) {
      const a = t.list[j];
      if (!a.cred.name) a.cred.name = 'default';
      try {
        const r = await t.run(a.cred);
        saveCred(a.key, a.cred, a.sig);
        results.push(r);
      } catch (e) {
        results.push({ product: t.label, name: a.cred.name, status: '异常: ' + e });
      }
    }
  }

  if (!results.length) {
    $notification.post('每日签到', '未找到凭证',
      '请开启 MITM 后登录 WorkBuddy / Trae 客户端自动抓取，或在 argument 填写凭证');
    $done({});
    return;
  }

  const lines = results.map((r) => {
    let line = '[' + r.product + (r.name ? ':' + r.name : '') + '] ' + r.status;
    if (r.credits) line += ' | ' + r.credits;
    return line;
  });
  const fails = results.filter(isFailed);
  const okCount = results.length - fails.length;

  console.log('=== 自动签到 ===\n' + lines.join('\n'));
  $notification.post('每日签到', okCount + '/' + results.length + ' 成功', lines.join('\n'));
  $done({});
}

if (isCaptureMode()) {
  captureFlow();
} else {
  (async () => {
    await main();
  })();
}
