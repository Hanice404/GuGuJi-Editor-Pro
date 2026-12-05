'use strict';
/**
 * 咕咕机（MEMOBIRD）网页版编辑器 —— 本地服务端
 *
 * 职责：
 *   1. 托管 public/ 下的编辑器页面
 *   2. 代理 open.memobird.cn 的开放接口（浏览器直连会被 CORS / http 混合内容拦住）
 *   3. 用 GBK 编码生成 T: 文本内容的 Base64（浏览器只有 UTF-8 编码器）
 *   4. 保存 ak / memobirdID / userID 等本地配置
 *
 * 只监听 127.0.0.1，不对外网开放。
 */

const http = require('node:http');
const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');

const APP_DIR = __dirname;
const PUBLIC_DIR = path.join(APP_DIR, 'public');
const CONFIG_FILE = process.env.MEMOBIRD_CONFIG || path.join(APP_DIR, 'config.json');
const DEBUG_DIR = path.join(APP_DIR, 'debug');
const PORT = Number(process.env.PORT || 8787);
const HOST = process.env.HOST || '127.0.0.1';

const API_HOST = 'open.memobird.cn';
const API_PREFIX = '/home/';

let iconv = null;
try {
  iconv = require('iconv-lite');
} catch (_) {
  iconv = null;
}

const DEFAULT_CONFIG = {
  ak: '',
  memobirdID: '',
  userID: '',
  useridentifying: '',
  paperWidth: 384,
};

/* ------------------------------------------------------------------ 配置 */

function loadConfig() {
  try {
    const raw = fs.readFileSync(CONFIG_FILE, 'utf8');
    return { ...DEFAULT_CONFIG, ...JSON.parse(raw) };
  } catch (_) {
    return { ...DEFAULT_CONFIG };
  }
}

async function saveConfig(cfg) {
  const merged = { ...DEFAULT_CONFIG, ...cfg };
  await fsp.writeFile(CONFIG_FILE, JSON.stringify(merged, null, 2), 'utf8');
  return merged;
}

/* ------------------------------------------------------------- 小工具函数 */

/** 咕咕机要求 timestamp 形如 2014-11-14 14:22:39（上海时间）。 */
function formatTimestamp(d = new Date()) {
  const dtf = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
  return dtf.format(d).replace('T', ' ');
}

function gbkBase64(text) {
  if (!iconv) {
    throw new Error('缺少 iconv-lite，无法做 GBK 编码；请先执行 pnpm install，或改用图形模式打印');
  }
  return iconv.encode(String(text ?? ''), 'gbk').toString('base64');
}

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj, null, 2);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

function readBody(req, limit = 48 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        reject(Object.assign(new Error('请求体过大'), { code: 'BODY_TOO_LARGE' }));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function readJsonBody(req) {
  const buf = await readBody(req);
  if (!buf.length) return {};
  try {
    return JSON.parse(buf.toString('utf8'));
  } catch (_) {
    return {};
  }
}

/** 从 JSON 里按大小写无关的方式取字段（咕咕机返回的 printcontentID 大小写不统一）。 */
function pick(obj, names) {
  if (!obj || typeof obj !== 'object') return undefined;
  for (const n of names) {
    if (obj[n] !== undefined) return obj[n];
  }
  const lower = new Map(Object.keys(obj).map((k) => [k.toLowerCase(), k]));
  for (const n of names) {
    const k = lower.get(n.toLowerCase());
    if (k !== undefined) return obj[k];
  }
  return undefined;
}

/* ------------------------------------------------------- 调用咕咕机开放接口 */

function callApi(endpoint, params, method = 'POST') {
  const qs = new URLSearchParams(
    Object.entries(params).filter(([, v]) => v !== undefined && v !== null)
  ).toString();

  const isPost = method === 'POST';
  const options = {
    method,
    host: API_HOST,
    port: 80,
    path: isPost ? API_PREFIX + endpoint : `${API_PREFIX}${endpoint}?${qs}`,
    timeout: 25000,
    headers: {
      Accept: 'application/json, text/plain, */*',
      'User-Agent': 'memobird-editor/1.0 (local)',
    },
  };
  if (isPost) {
    options.headers['Content-Type'] = 'application/x-www-form-urlencoded; charset=UTF-8';
    options.headers['Content-Length'] = Buffer.byteLength(qs);
  }

  return new Promise((resolve, reject) => {
    const req = http.request(options, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8').replace(/^\uFEFF/, '').trim();
        resolve({ status: res.statusCode, text });
      });
    });
    req.on('timeout', () => {
      req.destroy(new Error('连接咕咕机服务器超时'));
    });
    req.on('error', reject);
    if (isPost) req.end(qs);
    else req.end();
  });
}

/** 把咕咕机返回统一成 { ok, code, message, raw, ... } */
function normalize(endpoint, resp) {
  const { status, text } = resp;
  let data = null;
  try {
    data = JSON.parse(text);
  } catch (_) {
    data = null;
  }
  if (!data) {
    return {
      ok: false,
      code: 'BAD_RESPONSE',
      message: `服务器返回了非 JSON 内容（HTTP ${status}）`,
      httpStatus: status,
      body: text.slice(0, 800),
      endpoint,
    };
  }
  const code = pick(data, ['showapi_res_code']);
  const ok = String(code) === '1';
  return {
    ok,
    code,
    message: pick(data, ['showapi_res_error']) ?? '',
    endpoint,
    raw: data,
    printcontentID: pick(data, ['printcontentID', 'printcontentid']),
    smartGuid: pick(data, ['smartGuid', 'smartguid']),
    result: pick(data, ['result']),
    printflag: pick(data, ['printflag']),
    userID: pick(data, ['showapi_userid']),
  };
}

/* ------------------------------------------------------------------ 路由 */

async function handleConfigGet(res) {
  const cfg = loadConfig();
  sendJson(res, 200, {
    ok: true,
    config: cfg,
    serverTime: formatTimestamp(),
    gbkReady: Boolean(iconv),
    endpoints: {
      bind: 'setuserbind',
      print: 'printpaper',
      status: 'getprintstatus',
      url: 'printpaperFromUrl',
      html: 'printpaperFromHtml',
      mono: 'getSignalBase64Pic',
    },
  });
}

async function handleConfigPost(req, res) {
  const body = await readJsonBody(req);
  const cfg = loadConfig();
  const next = { ...cfg };
  for (const key of ['ak', 'memobirdID', 'userID', 'useridentifying', 'paperWidth']) {
    if (body[key] !== undefined) next[key] = body[key];
  }
  if (next.paperWidth) next.paperWidth = Math.max(64, Math.min(1024, Number(next.paperWidth) || 384));
  const saved = await saveConfig(next);
  sendJson(res, 200, { ok: true, config: saved });
}

async function handleBind(req, res) {
  const body = await readJsonBody(req);
  const cfg = loadConfig();
  const ak = String(body.ak || cfg.ak || '').trim();
  const memobirdID = String(body.memobirdID || cfg.memobirdID || '').trim();
  const useridentifying = String(body.useridentifying || cfg.useridentifying || '').trim();

  if (!ak) return sendJson(res, 400, { ok: false, code: 'NO_AK', message: '请先填写 ak（开发者 Access Key）' });
  if (!memobirdID) return sendJson(res, 400, { ok: false, code: 'NO_DEVICE', message: '请填写咕咕机设备编号 memobirdID' });
  if (!useridentifying) return sendJson(res, 400, { ok: false, code: 'NO_USER', message: '请填写用户标识 useridentifying（自定义字符串）' });

  const params = { ak, timestamp: formatTimestamp(), memobirdID, useridentifying };
  const out = normalize('setuserbind', await callApi('setuserbind', params, 'POST'));

  if (out.ok && out.userID !== undefined) {
    // 绑定成功后顺手把设备信息落盘，之后打印不用再填
    await saveConfig({ ...cfg, ak, memobirdID, useridentifying, userID: out.userID });
    out.saved = true;
  }
  sendJson(res, out.ok ? 200 : 502, out);
}

async function handlePrint(req, res) {
  const body = await readJsonBody(req);
  const cfg = loadConfig();
  let ak = String(body.ak || cfg.ak || '').trim();
  let memobirdID = String(body.memobirdID || cfg.memobirdID || '').trim();
  let userID = body.userID ?? cfg.userID;
  const mode = body.mode || 'image';
  const dryRun = Boolean(body.dryRun);

  if (!dryRun) {
    if (!ak) return sendJson(res, 400, { ok: false, code: 'NO_AK', message: '请先填写 ak（开发者 Access Key）' });
    if (!memobirdID) return sendJson(res, 400, { ok: false, code: 'NO_DEVICE', message: '请填写咕咕机设备编号 memobirdID' });
    if (userID === '' || userID === undefined || userID === null) {
      return sendJson(res, 400, { ok: false, code: 'NO_USERID', message: '请先做一次账号关联，取得 showapi_userid' });
    }
  } else {
    ak = ak || '(未配置 ak)';
    memobirdID = memobirdID || '(未配置设备)';
    userID = userID === '' || userID === undefined || userID === null ? '(未关联)' : userID;
  }

  let endpoint;
  let params;
  try {
    if (mode === 'text') {
      endpoint = 'printpaper';
      const content = gbkBase64(body.text || '');
      params = { ak, timestamp: formatTimestamp(), printcontent: 'T:' + content, memobirdID, userID };
    } else if (mode === 'html') {
      endpoint = 'printpaperFromHtml';
      const content = gbkBase64(body.html || ''); // Base64 → 交给 URLSearchParams 做 URL 编码
      params = { ak, timestamp: formatTimestamp(), printHtml: content, memobirdID, userID };
    } else if (mode === 'url') {
      endpoint = 'printpaperFromUrl';
      const printUrl = String(body.url || '').trim();
      if (!printUrl) return sendJson(res, 400, { ok: false, code: 'NO_URL', message: '请填写要打印的网页地址' });
      params = { ak, timestamp: formatTimestamp(), printUrl, memobirdID, userID };
    } else {
      endpoint = 'printpaper';
      const b64 = String(body.content || '').trim();
      if (!b64) return sendJson(res, 400, { ok: false, code: 'NO_CONTENT', message: '位图内容为空' });
      params = { ak, timestamp: formatTimestamp(), printcontent: 'P:' + b64, memobirdID, userID };
    }
  } catch (err) {
    return sendJson(res, 500, { ok: false, code: 'ENCODE_FAILED', message: err.message });
  }

  if (dryRun) {
    const preview = {};
    for (const [k, v] of Object.entries(params)) {
      const s = String(v);
      preview[k] = s.length > 80 ? `${s.slice(0, 40)}…(${s.length} 字符)` : s;
    }
    return sendJson(res, 200, {
      ok: true,
      dryRun: true,
      endpoint,
      params: preview,
      payloadBytes: Buffer.byteLength(new URLSearchParams(params).toString()),
    });
  }

  const out = normalize(endpoint, await callApi(endpoint, params, 'POST'));
  out.mode = mode;
  sendJson(res, out.ok ? 200 : 502, out);
}

async function handleStatus(req, res, url) {
  const cfg = loadConfig();
  const ak = String(url.searchParams.get('ak') || cfg.ak || '').trim();
  const printcontentid = String(url.searchParams.get('printcontentid') || '').trim();
  if (!ak) return sendJson(res, 400, { ok: false, code: 'NO_AK', message: '请先填写 ak' });
  if (!printcontentid) return sendJson(res, 400, { ok: false, code: 'NO_CONTENT', message: '缺少 printcontentid' });

  const params = { ak, timestamp: formatTimestamp(), printcontentid };
  const out = normalize('getprintstatus', await callApi('getprintstatus', params, 'GET'));
  sendJson(res, out.ok ? 200 : 502, out);
}

/** 把远程图片转成 data URL，供编辑器插入（避免 canvas 被跨域污染）。 */
async function handleImageProxy(req, res, url) {
  const target = url.searchParams.get('src');
  if (!target || !/^https?:\/\//i.test(target)) {
    return sendJson(res, 400, { ok: false, code: 'BAD_URL', message: '需要 http(s) 图片地址' });
  }
  try {
    const resp = await fetch(target, { redirect: 'follow' });
    if (!resp.ok) return sendJson(res, 502, { ok: false, code: 'FETCH_FAILED', message: `HTTP ${resp.status}` });
    const type = (resp.headers.get('content-type') || 'image/png').split(';')[0];
    if (!/^image\//.test(type)) {
      return sendJson(res, 415, { ok: false, code: 'NOT_IMAGE', message: `不是图片：${type}` });
    }
    const buf = Buffer.from(await resp.arrayBuffer());
    if (buf.length > 12 * 1024 * 1024) {
      return sendJson(res, 413, { ok: false, code: 'TOO_LARGE', message: '图片太大' });
    }
    sendJson(res, 200, { ok: true, dataUrl: `data:${type};base64,${buf.toString('base64')}`, bytes: buf.length });
  } catch (err) {
    sendJson(res, 502, { ok: false, code: 'FETCH_FAILED', message: err.message });
  }
}

/** 调试用：把前端渲染出的 PNG 落盘，方便肉眼核对版面。 */
async function handleDebugSave(req, res) {
  const body = await readJsonBody(req);
  const name = String(body.name || 'shot').replace(/[^\w.-]/g, '_').slice(0, 60) || 'shot';
  const dataUrl = String(body.dataUrl || '');
  const m = /^data:([\w.+-]+\/[\w.+-]+);base64,([A-Za-z0-9+/=\s]+)$/.exec(dataUrl);
  if (!m) return sendJson(res, 400, { ok: false, code: 'BAD_DATA', message: '需要 dataUrl' });
  await fsp.mkdir(DEBUG_DIR, { recursive: true });
  const extMap = {
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/bmp': 'bmp',
    'image/webp': 'webp',
    'application/octet-stream': 'bin',
  };
  const ext = extMap[m[1]] || 'bin';
  const file = path.join(DEBUG_DIR, `${name}.${ext}`);
  await fsp.writeFile(file, Buffer.from(m[2], 'base64'));
  sendJson(res, 200, { ok: true, file });
}

/* ------------------------------------------------------------- 静态文件 */

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2',
};

async function serveStatic(res, pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel === '/' || rel === '') rel = '/index.html';
  const filePath = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('403 Forbidden');
  }
  try {
    const stat = await fsp.stat(filePath);
    if (stat.isDirectory()) return serveStatic(res, path.posix.join(rel, 'index.html'));
    const ext = path.extname(filePath).toLowerCase();
    const type = MIME[ext] || 'application/octet-stream';
    res.writeHead(200, {
      'Content-Type': type,
      'Content-Length': stat.size,
      'Cache-Control': 'no-cache',
    });
    fs.createReadStream(filePath).pipe(res);
  } catch (_) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('404 Not Found');
  }
}

/* --------------------------------------------------------------- 服务入口 */

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || `${HOST}:${PORT}`}`);
  const pathname = url.pathname;
  const method = req.method || 'GET';

  try {
    if (pathname.startsWith('/api/')) {
      if (method === 'GET' && pathname === '/api/config') return await handleConfigGet(res);
      if (method === 'POST' && pathname === '/api/config') return await handleConfigPost(req, res);
      if (method === 'POST' && pathname === '/api/bind') return await handleBind(req, res);
      if (method === 'POST' && pathname === '/api/print') return await handlePrint(req, res);
      if (method === 'GET' && pathname === '/api/status') return await handleStatus(req, res, url);
      if (method === 'GET' && pathname === '/api/image') return await handleImageProxy(req, res, url);
      if (method === 'POST' && pathname === '/api/debug/save') return await handleDebugSave(req, res);
      if (method === 'GET' && pathname === '/api/health') {
        return sendJson(res, 200, { ok: true, pid: process.pid, time: formatTimestamp() });
      }
      return sendJson(res, 404, { ok: false, code: 'NO_ROUTE', message: `未知接口 ${method} ${pathname}` });
    }
    if (method !== 'GET' && method !== 'HEAD') {
      res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('405 Method Not Allowed');
    }
    await serveStatic(res, pathname);
  } catch (err) {
    if (!res.headersSent) sendJson(res, 500, { ok: false, code: 'INTERNAL', message: err.message });
    else res.end();
  }
});

server.listen(PORT, HOST, () => {
  const cfg = loadConfig();
  console.log(`[memobird-editor] 监听 http://${HOST}:${PORT}  (ak ${cfg.ak ? '已配置' : '未配置'})`);
  console.log(`[memobird-editor] 配置文件: ${CONFIG_FILE}`);
  console.log(`[memobird-editor] GBK 编码: ${iconv ? '可用' : '不可用（文本模式将不可用）'}`);
});

// SIGTERM 是 docker stop / systemd stop 发的信号，收到后优雅关闭
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    console.log(`[memobird-editor] 收到 ${signal}，正在关闭…`);
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 3000).unref();
  });
}
