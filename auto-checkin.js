1
+
/**
2
+
 * Loon 自动签到：WorkBuddy / Trae / Qoder
3
+
 *
4
+
 * 改写自 https://github.com/iicookies/auto-checkin （Python 版），
5
+
 * 接口地址、请求头、返回解析均与 Python 版保持一致。
6
+
 *
7
+
 * 使用方式：
8
+
 *   1. 导入 auto-checkin.plugin，开启 MITM 并安装/信任 Loon 证书；
9
+
 *   2. 用 Safari 打开并登录对应网站，Loon 会自动抓取凭证并弹通知：
10
+
 *        - WorkBuddy：https://www.codebuddy.cn
11
+
 *        - Trae：     https://www.trae.cn
12
+
 *        - Qoder：网页登录态无法直接签到，需在下方 QODER_PAT 填 pt- 开头的令牌
13
+
 *   3. 插件内置每天 10:05 自动签到（Qoder 每日额度 10:00 刷新）。
14
+
 */
15
+
 
16
+
'use strict';
17
+
 
18
+
// ============ 需要手动配置的项 ============
19
+
 
20
+
// Qoder 只有 PAT 鉴权，无法从网页 Cookie 抓到。
21
+
// 打开 https://qoder.cn/account/integrations 创建 pt- 开头的令牌后填到这里。
22
+
const QODER_PAT = '';
23
+
 
24
+
// 可选：Trae 桌面端 Aha 设备号（16 位数字），用于规避 9074「当前参与用户太多」。
25
+
// 一般留空即可，Loon 会优先使用从 Safari 请求里抓到的 x-device-id。
26
+
const TRAE_DEVICE_OVERRIDE = '';
27
+
 
28
+
// ==========================================
29
+
 
30
+
const WB_BASE = 'https://www.codebuddy.cn';
31
+
const WB_AUTH = 'https://copilot.tencent.com';
32
+
const WB_UA = 'CLI/2.63.2 CodeBuddy/2.63.2';
33
+
 
34
+
const TRAE_BASE = 'https://api.trae.cn';
35
+
const TRAE_AUTH = 'https://api.trae.com.cn';
36
+
const TRAE_UA = 'Trae/0.1.43';
37
+
const TRAE_CLIENT_ID = 'en1oxy7wnw8j9n';
38
+
 
39
+
const QODER_BASE = 'https://openapi.qoder.com.cn';
40
+
const QODER_UA = 'Qoder';
41
+
 
42
+
const K = {
43
+
  WB_AUTHZ: 'ac_wb_authz',
44
+
  WB_REFRESH: 'ac_wb_refresh',
45
+
  WB_EXPIRES: 'ac_wb_expires',
46
+
  WB_COOKIE: 'ac_wb_cookie',
47
+
  TRAE_AUTHZ: 'ac_trae_authz',
48
+
  TRAE_REFRESH: 'ac_trae_refresh',
49
+
  TRAE_DEVICE: 'ac_trae_device',
50
+
  TRAE_EXPIRES: 'ac_trae_expires',
51
+
  TRAE_USER: 'ac_trae_user',
52
+
  QODER_PAT: 'ac_qoder_pat',
53
+
};
54
+
 
55
+
// ============ 基础工具 ============
56
+
 
57
+
function storeGet(key) {
58
+
  try {
59
+
    return $persistentStore.read(key) || '';
60
+
  } catch (e) {
61
+
    return '';
62
+
  }
63
+
}
64
+
 
65
+
function storeSet(key, value) {
66
+
  try {
67
+
    $persistentStore.write(String(value), key);
68
+
  } catch (e) {}
69
+
}
70
+
 
71
+
function getHeader(headers, name) {
72
+
  if (!headers) return '';
73
+
  const target = String(name).toLowerCase();
74
+
  for (const key in headers) {
75
+
    if (String(key).toLowerCase() === target) {
76
+
      const v = headers[key];
77
+
      return Array.isArray(v) ? v.join('; ') : String(v == null ? '' : v);
78
+
    }
79
+
  }
80
+
  return '';
81
+
}
82
+
 
83
+
function notify(title, subtitle, content) {
84
+
  try {
85
+
    $notification.post(title || '自动签到', subtitle || '', content || '');
86
+
  } catch (e) {}
87
+
}
88
+
 
89
+
function saveCred(key, value, label) {
90
+
  if (!value) return false;
91
+
  const old = storeGet(key);
92
+
  if (old === value) return false;
93
+
  storeSet(key, value);
94
+
  if (!old && label) {
95
+
    notify('自动签到', label + ' 凭证已抓取', '之后将按计划自动签到');
96
+
    console.log('[capture] ' + label + ' -> ' + String(value).slice(0, 12) + '***');
97
+
  }
98
+
  return true;
99
+
}
100
+
 
101
+
// 统一 HTTP 封装：返回解析后的 JSON，并附加 _status；网络错误返回 {error}
102
+
function request(method, url, headers, body) {
103
+
  return new Promise(function (resolve) {
104
+
    const opts = { url: url, headers: headers || {}, timeout: 10000 };
105
+
    if (body !== undefined && body !== null) opts.body = body;
106
+
    const cb = function (err, resp, data) {
107
+
      if (err) return resolve({ error: String(err) });
108
+
      let json;
109
+
      try {
110
+
        json = data ? JSON.parse(data) : {};
111
+
      } catch (e) {
112
+
        json = { _raw: data || '' };
113
+
      }
114
+
      if (!json || typeof json !== 'object') json = { _raw: String(json) };
115
+
      json._status = resp && resp.status ? resp.status : 0;
116
+
      resolve(json);
117
+
    };
118
+
    if (String(method).toUpperCase() === 'GET') $httpClient.get(opts, cb);
119
+
    else $httpClient.post(opts, cb);
120
+
  });
121
+
}
122
+
 
123
+
function isAuthFail(r) {
124
+
  if (!r || typeof r !== 'object') return false;
125
+
  if (r.code === 1001) return true;
126
+
  return r._status === 401 || r._status === 403;
127
+
}
128
+
 
129
+
function toEpoch(v) {
130
+
  const n = Number(v);
131
+
  if (!n || n <= 0) return null;
132
+
  return n > 1e12 ? Math.floor(n / 1000) : n;
133
+
}
134
+
 
135
+
function pad2(n) {
136
+
  return n < 10 ? '0' + n : String(n);
137
+
}
138
+
 
139
+
function fmtNum(n) {
140
+
  const v = Number(n);
141
+
  return v % 1 === 0 ? String(v) : String(Math.round(v * 100) / 100);
142
+
}
143
+
 
144
+
function bodyOf(obj) {
145
+
  return typeof obj === 'string' ? obj : String(obj == null ? '' : obj);
146
+
}
147
+
 
148
+
// ============ 抓取：Safari 登录时保存凭证 ============
149
+
 
150
+
function handleRequest() {
151
+
  const url = $request.url || '';
152
+
  const headers = $request.headers || {};
153
+
  const body = bodyOf($request.body || '');
154
+
  const authz = getHeader(headers, 'authorization');
155
+
  const cookie = getHeader(headers, 'cookie');
156
+
 
157
+
  // WorkBuddy：网页/接口请求里的 Bearer token 与 Cookie
158
+
  if (/^https?:\/\/(www\.)?codebuddy\.cn\//.test(url)) {
159
+
    if (/^Bearer\s+/i.test(authz)) saveCred(K.WB_AUTHZ, authz, 'WorkBuddy');
160
+
    if (cookie) saveCred(K.WB_COOKIE, cookie, storeGet(K.WB_AUTHZ) ? '' : 'WorkBuddy');
161
+
  }
162
+
 
163
+
  // WorkBuddy：刷新 token 时抓 refreshToken
164
+
  if (/^https?:\/\/copilot\.tencent\.com\/v2\/plugin\/auth\//.test(url)) {
165
+
    const rt = getHeader(headers, 'x-refresh-token');
166
+
    if (rt) saveCred(K.WB_REFRESH, rt, '');
167
+
  }
168
+
 
169
+
  // Trae：接口请求里的 Cloud-IDE-JWT 与 x-device-id
170
+
  if (/^https?:\/\/[^\/]*trae\.(cn|com\.cn)\//i.test(url)) {
171
+
    if (/^Cloud-IDE-JWT\s+/i.test(authz)) saveCred(K.TRAE_AUTHZ, authz, 'Trae');
172
+
    const did = getHeader(headers, 'x-device-id');
173
+
    if (did) saveCred(K.TRAE_DEVICE, did, '');
174
+
  }
175
+
 
176
+
  // Trae：ExchangeToken 请求体里的 refreshToken / userId
177
+
  if (/\/cloudide\/api\/v3\/trae\/oauth\/ExchangeToken/.test(url) && body) {
178
+
    try {
179
+
      const b = JSON.parse(body) || {};
180
+
      if (b.RefreshToken) saveCred(K.TRAE_REFRESH, b.RefreshToken, '');
181
+
      if (b.UserID) saveCred(K.TRAE_USER, b.UserID, '');
182
+
    } catch (e) {}
183
+
  }
184
+
 
185
+
  // Qoder：只接受 pt- 开头的 PAT，避免把网页短期 token 存进来
186
+
  if (/^https?:\/\/openapi\.qoder\.com\.cn\//.test(url)) {
187
+
    const m = /^Bearer\s+(pt-[A-Za-z0-9_-]+)$/i.exec(authz);
188
+
    if (m) saveCred(K.QODER_PAT, m[1], 'Qoder');
189
+
    const pt = getHeader(headers, 'personal-token') || getHeader(headers, 'x-personal-token');
190
+
    if (/^pt-/.test(pt)) saveCred(K.QODER_PAT, pt, 'Qoder');
191
+
  }
192
+
 
193
+
  $done({});
194
+
}
195
+
 
196
+
function handleResponse() {
197
+
  const url = ($request && $request.url) || '';
198
+
  const body = $response && $response.body ? bodyOf($response.body) : '';
199
+
  let json = {};
200
+
  try {
201
+
    json = JSON.parse(body || '{}') || {};
202
+
  } catch (e) {
203
+
    json = {};
204
+
  }
205
+
 
206
+
  // WorkBuddy：登录/刷新接口返回 accessToken、refreshToken
207
+
  if (/^https?:\/\/copilot\.tencent\.com\/v2\/plugin\/auth\/token/.test(url)) {
208
+
    const d = json.data || json || {};
209
+
    if (d.accessToken || d.access_token) {
210
+
      saveCred(K.WB_AUTHZ, 'Bearer ' + (d.accessToken || d.access_token), 'WorkBuddy');
211
+
    }
212
+
    const rt = d.refreshToken || d.refresh_token;
213
+
    if (rt) saveCred(K.WB_REFRESH, rt, '');
214
+
    const expiresIn = Number(d.expiresIn || d.expires_in || 0);
215
+
    if (expiresIn > 0) {
216
+
      storeSet(K.WB_EXPIRES, String(Math.floor(Date.now() / 1000) + expiresIn));
217
+
    }
218
+
  }
219
+
 
220
+
  // Trae：ExchangeToken 返回 Token、RefreshToken、BoundDeviceID
221
+
  if (/\/cloudide\/api\/v3\/trae\/oauth\/ExchangeToken/.test(url)) {
222
+
    const r = json.Result || json.data || {};
223
+
    if (r.Token) saveCred(K.TRAE_AUTHZ, 'Cloud-IDE-JWT ' + r.Token, 'Trae');
224
+
    if (r.RefreshToken) saveCred(K.TRAE_REFRESH, r.RefreshToken, '');
225
+
    if (r.BoundDeviceID) saveCred(K.TRAE_DEVICE, r.BoundDeviceID, '');
226
+
    const exp = toEpoch(r.TokenExpireAt || r.expiresAt);
227
+
    if (exp) storeSet(K.TRAE_EXPIRES, String(exp));
228
+
  }
229
+
 
230
+
  $done({});
231
+
}
232
+
 
233
+
// ============ WorkBuddy（腾讯 CodeBuddy 国内版） ============
234
+
 
235
+
function wbHeaders() {
236
+
  const h = {
237
+
    'User-Agent': WB_UA,
238
+
    'Content-Type': 'application/json',
239
+
    'X-Requested-With': 'XMLHttpRequest',
240
+
    Referer: WB_BASE + '/',
241
+
    Origin: WB_BASE,
242
+
  };
243
+
  const authz = storeGet(K.WB_AUTHZ);
244
+
  const cookie = storeGet(K.WB_COOKIE);
245
+
  if (authz) h.Authorization = authz;
246
+
  if (cookie) h.Cookie = cookie;
247
+
  return h;
248
+
}
249
+
 
250
+
function wbDead(r) {
251
+
  const raw = JSON.stringify(r || {});
252
+
  return raw.indexOf('Offline user session not found') !== -1 || raw.indexOf('12153') !== -1;
253
+
}
254
+
 
255
+
async function wbRefresh() {
256
+
  const rt = storeGet(K.WB_REFRESH);
257
+
  if (!rt) return false;
258
+
  const r = await request(
259
+
    'POST',
260
+
    WB_AUTH + '/v2/plugin/auth/token/refresh',
261
+
    {
262
+
      'User-Agent': WB_UA,
263
+
      'Content-Type': 'application/json',
264
+
      'X-Refresh-Token': rt,
265
+
      'X-Auth-Refresh-Source': 'workbuddy',
266
+
    },
267
+
    '{}'
268
+
  );
269
+
  const d = (r && (r.data || r)) || {};
270
+
  const access = d.accessToken || d.access_token;
271
+
  if (!access) return false;
272
+
  saveCred(K.WB_AUTHZ, 'Bearer ' + access, 'WorkBuddy');
273
+
  const newRt = d.refreshToken || d.refresh_token;
274
+
  if (newRt) storeSet(K.WB_REFRESH, newRt);
275
+
  storeSet(K.WB_EXPIRES, String(Math.floor(Date.now() / 1000) + Number(d.expiresIn || d.expires_in || 7 * 24 * 3600)));
276
+
  return true;
277
+
}
278
+
 
279
+
function wbParseCheckin(r) {
280
+
  if (r._status === 401 || r._status === 403) return '认证失败 (HTTP ' + r._status + ')';
281
+
  const code = r.code;
282
+
  const msg = r.message || r.msg || '';
283
+
  const data = r.data || {};
284
+
  if (code === 0 || code === 200 || r.success) {
285
+
    let text = '签到成功';
286
+
    if (data.credit !== undefined && data.credit !== null) text += ' +' + data.credit + '积分';
287
+
    if (data.streak_days) text += '，连续' + data.streak_days + '天';
288
+
    return text;
289
+
  }
290
+
  const raw = JSON.stringify(r || {});
291
+
  const kws = ['已签到', '已领取', '明日', 'already', 'claimed', 'checked', 'today_checked_in'];
292
+
  for (let i = 0; i < kws.length; i++) {
293
+
    if (String(msg).indexOf(kws[i]) !== -1 || raw.indexOf(kws[i]) !== -1) {
294
+
      return '今日已签到' + (msg ? ' (' + msg + ')' : '');
295
+
    }
296
+
  }
297
+
  return '签到结果: code=' + code + ' msg=' + msg;
298
+
}
299
+
 
300
+
function wbParseCredits(r) {
301
+
  const d = r.data || {};
302
+
  const resp = d.Response || {};
303
+
  const rd = resp.Data || {};
304
+
  let total = rd.TotalDosage;
305
+
  if (total === undefined || total === null) {
306
+
    const cands = [d.credits, d.totalCredits, d.balance, d.TotalCount];
307
+
    for (let i = 0; i < cands.length; i++) {
308
+
      if (cands[i] !== undefined && cands[i] !== null) {
309
+
        total = cands[i];
310
+
        break;
311
+
      }
312
+
    }
313
+
  }
314
+
  return total === undefined || total === null ? '' : '当前积分: ' + total;
315
+
}
316
+
 
317
+
async function checkinWorkBuddy() {
318
+
  const out = { name: 'WorkBuddy', status: '', credits: '' };
319
+
  if (!storeGet(K.WB_AUTHZ) && !storeGet(K.WB_COOKIE)) {
320
+
    out.status = '未抓取凭证，请用 Safari 登录 codebuddy.cn';
321
+
    return out;
322
+
  }
323
+
 
324
+
  const exp = Number(storeGet(K.WB_EXPIRES) || 0);
325
+
  if (storeGet(K.WB_REFRESH) && (!storeGet(K.WB_AUTHZ) || (exp && exp - Date.now() / 1000 < 86400))) {
326
+
    await wbRefresh();
327
+
  }
328
+
 
329
+
  let st = await request('POST', WB_BASE + '/v2/billing/meter/checkin-activity-status', wbHeaders(), '{}');
330
+
  if (st.error) {
331
+
    out.status = '网络错误: ' + st.error;
332
+
    return out;
333
+
  }
334
+
 
335
+
  if ((wbDead(st) || isAuthFail(st)) && storeGet(K.WB_REFRESH)) {
336
+
    if (await wbRefresh()) {
337
+
      st = await request('POST', WB_BASE + '/v2/billing/meter/checkin-activity-status', wbHeaders(), '{}');
338
+
      if (st.error) {
339
+
        out.status = '网络错误: ' + st.error;
340
+
        return out;
341
+
      }
342
+
    }
343
+
  }
344
+
 
345
+
  if (wbDead(st) || isAuthFail(st)) {
346
+
    out.status = '凭证已失效，请用 Safari 重新登录 codebuddy.cn';
347
+
    return out;
348
+
  }
349
+
 
350
+
  const r = await request('POST', WB_BASE + '/v2/billing/meter/daily-checkin', wbHeaders(), '{}');
351
+
  if (r.error) {
352
+
    out.status = '签到请求失败: ' + r.error;
353
+
    return out;
354
+
  }
355
+
  out.status = wbParseCheckin(r);
356
+
 
357
+
  const cr = await request('POST', WB_BASE + '/v2/billing/meter/get-user-resource', wbHeaders(), '{}');
358
+
  if (!cr.error) out.credits = wbParseCredits(cr);
359
+
  return out;
360
+
}
361
+
 
362
+
// ============ Trae（字节 Trae 国内版） ============
363
+
 
364
+
function traeHeaders() {
365
+
  const h = {
366
+
    'Content-Type': 'application/json',
367
+
    'X-User-Region': 'CN',
368
+
    'User-Agent': TRAE_UA,
369
+
  };
370
+
  const authz = storeGet(K.TRAE_AUTHZ);
371
+
  const device = TRAE_DEVICE_OVERRIDE || storeGet(K.TRAE_DEVICE);
372
+
  if (authz) h.Authorization = authz;
373
+
  if (device) h['x-device-id'] = device;
374
+
  return h;
375
+
}
376
+
 
377
+
async function traeRefresh() {
378
+
  const rt = storeGet(K.TRAE_REFRESH);
379
+
  if (!rt) return false;
380
+
  const r = await request(
381
+
    'POST',
382
+
    TRAE_AUTH + '/cloudide/api/v3/trae/oauth/ExchangeToken',
383
+
    { 'Content-Type': 'application/json' },
384
+
    JSON.stringify({
385
+
      ClientID: TRAE_CLIENT_ID,
386
+
      RefreshToken: rt,
387
+
      ClientSecret: '-',
388
+
      UserID: storeGet(K.TRAE_USER) || '',
389
+
    })
390
+
  );
391
+
  const res = (r && (r.Result || r.data)) || {};
392
+
  if (!res.Token) return false;
393
+
  saveCred(K.TRAE_AUTHZ, 'Cloud-IDE-JWT ' + res.Token, 'Trae');
394
+
  if (res.RefreshToken) storeSet(K.TRAE_REFRESH, res.RefreshToken);
395
+
  if (res.BoundDeviceID) storeSet(K.TRAE_DEVICE, res.BoundDeviceID);
396
+
  const exp = toEpoch(res.TokenExpireAt || res.expiresAt);
397
+
  if (exp) storeSet(K.TRAE_EXPIRES, String(exp));
398
+
  return true;
399
+
}
400
+
 
401
+
function traeParseClaim(r) {
402
+
  if (!r) return '领取请求无响应';
403
+
  if (r.error) return '领取请求失败: ' + r.error;
404
+
  const code = r.code;
405
+
  const msg = r.message || r.Message || '';
406
+
  const data = r.data || r.Result || {};
407
+
  if (code === 0 || code === 200 || r.success || (data && data.success)) return '领取成功';
408
+
  if (code === 9074) return '服务端限流，领取失败 (' + msg + ')';
409
+
  const raw = JSON.stringify(r || {});
410
+
  const kws = ['已签到', '已领取', '明日再来', 'already', 'checked', 'claimed'];
411
+
  for (let i = 0; i < kws.length; i++) {
412
+
    if (String(msg).indexOf(kws[i]) !== -1 || raw.indexOf(kws[i]) !== -1) {
413
+
      return '今日已领取 (' + msg + ')';
414
+
    }
415
+
  }
416
+
  if (code === 1001) return '认证失败，无法确认领取状态 (' + msg + ')';
417
+
  if (r._status === 401 || r._status === 403) return '认证失败，无法确认领取状态 (HTTP ' + r._status + ')';
418
+
  return '领取结果: code=' + code + ' msg=' + msg;
419
+
}
420
+
 
421
+
function traeParseCredits(r) {
422
+
  const packs = r.user_entitlement_pack_list || [];
423
+
  let total = 0;
424
+
  const parts = [];
425
+
  if (Array.isArray(packs)) {
426
+
    packs.forEach(function (pk) {
427
+
      const quota = (pk.entitlement_base_info || {}).quota || pk.quota || {};
428
+
      const limit = Number(quota.credits_limit || 0);
429
+
      if (limit) {
430
+
        parts.push((pk.group_name || pk.display_desc || '') + '=' + limit);
431
+
        total += limit;
432
+
      }
433
+
    });
434
+
  }
435
+
  if (parts.length) return '当前积分: ' + total + ' (' + parts.slice(0, 3).join(', ') + ')';
436
+
  const data = r.data || r.Result || {};
437
+
  const credits = data.credits || data.balance || data.totalCredits || data.workCredits;
438
+
  return credits === undefined || credits === null ? '' : '当前积分: ' + credits;
439
+
}
440
+
 
441
+
async function checkinTrae() {
442
+
  const out = { name: 'Trae', status: '', credits: '' };
443
+
  if (!storeGet(K.TRAE_AUTHZ)) {
444
+
    out.status = '未抓取凭证，请用 Safari 登录 trae.cn';
445
+
    return out;
446
+
  }
447
+
 
448
+
  const exp = Number(storeGet(K.TRAE_EXPIRES) || 0);
449
+
  if (storeGet(K.TRAE_REFRESH) && (exp && exp - Date.now() / 1000 < 86400)) {
450
+
    await traeRefresh();
451
+
  }
452
+
 
453
+
  let st = await request('POST', TRAE_BASE + '/trae/api/v2/ug/checkin_credits/status', traeHeaders(), '{}');
454
+
  if (st.error) {
455
+
    out.status = '网络错误: ' + st.error;
456
+
    return out;
457
+
  }
458
+
  if (isAuthFail(st) && storeGet(K.TRAE_REFRESH) && (await traeRefresh())) {
459
+
    st = await request('POST', TRAE_BASE + '/trae/api/v2/ug/checkin_credits/status', traeHeaders(), '{}');
460
+
    if (st.error) {
461
+
      out.status = '网络错误: ' + st.error;
462
+
      return out;
463
+
    }
464
+
  }
465
+
  if (isAuthFail(st)) {
466
+
    out.status = '认证失败，请用 Safari 重新登录 trae.cn';
467
+
    return out;
468
+
  }
469
+
 
470
+
  if (st.checked_in) {
471
+
    out.status = '今日已领取';
472
+
    if (st.credits) out.status += ' +' + st.credits;
473
+
    const cr0 = await request('POST', TRAE_BASE + '/trae/api/v2/pay/ide_user_ent_usage', traeHeaders(), '{}');
474
+
    if (!cr0.error) out.credits = traeParseCredits(cr0);
475
+
    return out;
476
+
  }
477
+
 
478
+
  let r = await request('POST', TRAE_BASE + '/trae/api/v2/ug/checkin_credits/claim', traeHeaders(), '{}');
479
+
  if (isAuthFail(r) && storeGet(K.TRAE_REFRESH) && (await traeRefresh())) {
480
+
    r = await request('POST', TRAE_BASE + '/trae/api/v2/ug/checkin_credits/claim', traeHeaders(), '{}');
481
+
  }
482
+
  out.status = traeParseClaim(r);
483
+
 
484
+
  const cr = await request('POST', TRAE_BASE + '/trae/api/v2/pay/ide_user_ent_usage', traeHeaders(), '{}');
485
+
  if (!cr.error) out.credits = traeParseCredits(cr);
486
+
  return out;
487
+
}
488
+
 
489
+
// ============ Qoder（阿里 Qoder 国内版，PAT 鉴权） ============
490
+
 
491
+
function qoderHeaders(token) {
492
+
  const h = {
493
+
    'Content-Type': 'application/json',
494
+
    Accept: 'application/json',
495
+
    'User-Agent': QODER_UA,
496
+
  };
497
+
  if (token) {
498
+
    h.Authorization = 'Bearer ' + token;
499
+
    h['Cosy-ClientType'] = '10';
500
+
  }
501
+
  return h;
502
+
}
503
+
 
504
+
async function qoderExchange(pat) {
505
+
  const fields = ['personal_token', 'personal_access_token'];
506
+
  for (let i = 0; i < fields.length; i++) {
507
+
    const payload = {};
508
+
    payload[fields[i]] = pat;
509
+
    const r = await request('POST', QODER_BASE + '/api/v1/jobToken/exchange', qoderHeaders(''), JSON.stringify(payload));
510
+
    if (r.error) continue;
511
+
    const token = r.token || r.job_token || r.jobToken;
512
+
    if (token) return token;
513
+
  }
514
+
  return '';
515
+
}
516
+
 
517
+
function qoderInWindow(c) {
518
+
  if (!c || typeof c !== 'object') return true;
519
+
  const now = Date.now() / 1000;
520
+
  const start = toEpoch(c.startAt);
521
+
  const end = toEpoch(c.endAt);
522
+
  if (start !== null && now < start) return false;
523
+
  if (end !== null && now > end) return false;
524
+
  return true;
525
+
}
526
+
 
527
+
function qoderAmount(node) {
528
+
  if (!node || typeof node !== 'object') return 0;
529
+
  const benefit = node.benefit;
530
+
  if (benefit && typeof benefit === 'object') {
531
+
    const keys = ['amount', 'value', 'credits'];
532
+
    for (let i = 0; i < keys.length; i++) {
533
+
      const v = benefit[keys[i]];
534
+
      if (v !== undefined && v !== null && !isNaN(Number(v))) return Number(v);
535
+
    }
536
+
  }
537
+
  const direct = ['amount', 'credits'];
538
+
  for (let i = 0; i < direct.length; i++) {
539
+
    const v = node[direct[i]];
540
+
    if (v !== undefined && v !== null && !isNaN(Number(v))) return Number(v);
541
+
  }
542
+
  return 0;
543
+
}
544
+
 
545
+
async function checkinQoder() {
546
+
  const out = { name: 'Qoder', status: '', credits: '' };
547
+
  const pat = String(QODER_PAT || storeGet(K.QODER_PAT) || '').trim();
548
+
  if (!pat) {
549
+
    out.status = '未配置 PAT，请在脚本顶部填写或在 qoder.cn 创建';
550
+
    return out;
551
+
  }
552
+
 
553
+
  const token = await qoderExchange(pat);
554
+
  if (!token) {
555
+
    out.status = 'PAT 无效或已过期，请重新创建';
556
+
    return out;
557
+
  }
558
+
 
559
+
  const resp = await request('GET', QODER_BASE + '/sash/api/v1/me/campaigns', qoderHeaders(token));
560
+
  if (resp.error) {
561
+
    out.status = '查询活动失败: ' + resp.error;
562
+
    return out;
563
+
  }
564
+
  if (isAuthFail(resp)) {
565
+
    out.status = 'job token 无效，PAT 可能已失效';
566
+
    return out;
567
+
  }
568
+
 
569
+
  const campaigns = Array.isArray(resp.campaigns) ? resp.campaigns : [];
570
+
  const benefits = campaigns.filter(function (c) {
571
+
    return c && c.actionType === 'CLAIM_BENEFIT';
572
+
  });
573
+
  const claimable = benefits.filter(function (c) {
574
+
    return c.claimStatus === 'CLAIMABLE';
575
+
  });
576
+
 
577
+
  if (claimable.length) {
578
+
    let total = 0;
579
+
    const fails = [];
580
+
    for (let i = 0; i < claimable.length; i++) {
581
+
      const c = claimable[i];
582
+
      const cid = String(c.campaignId || c.id || '');
583
+
      if (!cid) {
584
+
        fails.push('活动缺少 id');
585
+
        continue;
586
+
      }
587
+
      const r = await request(
588
+
        'POST',
589
+
        QODER_BASE + '/sash/api/v1/me/campaigns/' + encodeURIComponent(cid) + '/claim',
590
+
        qoderHeaders(token),
591
+
        '{}'
592
+
      );
593
+
      const body = (r && (r.data || r)) || {};
594
+
      const ok = body.status === 'CLAIMED' || body.replayed === true;
595
+
      if (!ok) {
596
+
        fails.push('领取未成功');
597
+
        continue;
598
+
      }
599
+
      total += qoderAmount(body) || qoderAmount(c);
600
+
    }
601
+
    if (fails.length) {
602
+
      out.status = '部分活动领取失败（' + fails.length + '/' + claimable.length + '）: ' + fails[0];
603
+
    } else {
604
+
      out.status = '领取成功';
605
+
      if (total) out.credits = '本次获得: ' + fmtNum(total) + ' Credits';
606
+
    }
607
+
    return out;
608
+
  }
609
+
 
610
+
  const claimed = benefits.some(function (c) {
611
+
    return c.claimStatus === 'CLAIMED' && qoderInWindow(c);
612
+
  });
613
+
  if (claimed) {
614
+
    out.status = '今日已领取';
615
+
    return out;
616
+
  }
617
+
  out.status = '本轮活动未下发（10:00 后刷新，稍后重试）';
618
+
  return out;
619
+
}
620
+
 
621
+
// ============ 定时任务入口 ============
622
+
 
623
+
function hasWorkBuddy() {
624
+
  return !!(storeGet(K.WB_AUTHZ) || storeGet(K.WB_COOKIE));
625
+
}
626
+
 
627
+
function hasTrae() {
628
+
  return !!storeGet(K.TRAE_AUTHZ);
629
+
}
630
+
 
631
+
function hasQoder() {
632
+
  return !!(String(QODER_PAT || '').trim() || storeGet(K.QODER_PAT));
633
+
}
634
+
 
635
+
async function runAll() {
636
+
  const jobs = [];
637
+
  if (hasWorkBuddy()) jobs.push(checkinWorkBuddy());
638
+
  if (hasTrae()) jobs.push(checkinTrae());
639
+
  if (hasQoder()) jobs.push(checkinQoder());
640
+
 
641
+
  if (!jobs.length) {
642
+
    notify('自动签到', '未抓取到任何凭证', '请用 Safari 登录 codebuddy.cn / trae.cn；Qoder 需填写 PAT');
643
+
    $done();
644
+
    return;
645
+
  }
646
+
 
647
+
  const results = await Promise.all(
648
+
    jobs.map(function (p) {
649
+
      return p.catch(function (e) {
650
+
        return { name: '签到', status: '异常: ' + e, credits: '' };
651
+
      });
652
+
    })
653
+
  );
654
+
 
655
+
  const lines = results.map(function (r) {
656
+
    let line = r.name + ': ' + (r.status || '未知');
657
+
    if (r.credits) line += '\n  ' + r.credits;
658
+
    return line;
659
+
  });
660
+
  const now = new Date();
661
+
  const dateText = now.getFullYear() + '-' + pad2(now.getMonth() + 1) + '-' + pad2(now.getDate());
662
+
 
663
+
  console.log('[checkin] ' + lines.join(' | '));
664
+
  notify('自动签到 ' + dateText, '', lines.join('\n'));
665
+
  $done();
666
+
}
667
+
 
668
+
// ============ 分发 ============
669
+
 
670
+
if (typeof $response !== 'undefined' && $response) {
671
+
  handleResponse();
672
+
} else if (typeof $request !== 'undefined' && $request) {
673
+
  handleRequest();
674
+
} else {
675
+
  runAll();
676
+
}
