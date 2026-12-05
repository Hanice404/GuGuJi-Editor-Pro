/**
 * 咕咕机网页版编辑器 —— 前端交互
 */
import { SHEET_CSS, buildPrintPayload, drawPreview } from './render.js';

const DRAFT_KEY = 'memobird.draft.v1';
const $ = (sel) => document.querySelector(sel);

const els = {
  sheet: $('#sheet'),
  toolbar: $('#toolbar'),
  fontSize: $('#font-size'),
  mode: $('#mode'),
  urlRow: $('#url-row'),
  printUrl: $('#print-url'),
  threshold: $('#threshold'),
  thresholdOut: $('#threshold-out'),
  density: $('#density'),
  densityOut: $('#density-out'),
  dither: $('#dither'),
  invert: $('#invert'),
  preview: $('#preview'),
  previewEmpty: $('#preview-empty'),
  previewSize: $('#preview-size'),
  btnPrint: $('#btn-print'),
  btnRefresh: $('#btn-refresh'),
  btnDownload: $('#btn-download'),
  btnStatus: $('#btn-status'),
  dryRun: $('#dry-run'),
  log: $('#log'),
  deviceChip: $('#device-chip'),
  gbkChip: $('#gbk-chip'),
  btnSettings: $('#btn-settings'),
  dialog: $('#settings-dialog'),
  cfgAk: $('#cfg-ak'),
  cfgDevice: $('#cfg-device'),
  cfgUserident: $('#cfg-userident'),
  cfgUserid: $('#cfg-userid'),
  cfgWidth: $('#cfg-width'),
  btnBind: $('#btn-bind'),
  btnSaveCfg: $('#btn-save-cfg'),
  btnCloseDialog: $('#btn-close-dialog'),
  fileInput: $('#file-input'),
  btnImage: $('#btn-image'),
  btnTime: $('#btn-time'),
  btnSample: $('#btn-sample'),
  btnClear: $('#btn-clear'),
  paperInfo: $('#paper-info'),
  charCount: $('#char-count'),
  paperWrap: $('#paper-wrap'),
  stage: $('.stage'),
};

const state = {
  config: { ak: '', memobirdID: '', userID: '', useridentifying: '', paperWidth: 384 },
  payload: null,
  lastPrintId: '',
  pollTimer: null,
  renderToken: 0,
  busy: false,
};

/* ------------------------------------------------------------------ 基础 */

function log(message, kind = 'info') {
  if (els.log.dataset.ready !== '1') {
    els.log.textContent = '';
    els.log.dataset.ready = '1';
  }
  const line = document.createElement('div');
  line.className = `l-${kind}`;
  const time = new Date().toLocaleTimeString('zh-CN', { hour12: false });
  line.textContent = `[${time}] ${message}`;
  els.log.appendChild(line);
  els.log.scrollTop = els.log.scrollHeight;
}

async function api(path, body, method = 'POST') {
  const init = { method, headers: { Accept: 'application/json' } };
  if (body !== undefined) {
    init.headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  const res = await fetch(path, init);
  let data;
  try {
    data = await res.json();
  } catch (_) {
    data = { ok: false, code: 'BAD_JSON', message: `HTTP ${res.status}，返回非 JSON` };
  }
  if (!res.ok) data.ok = false;
  return data;
}

/* -------------------------------------------------------------- 纸张宽度 */

function applyPaperWidth(width, { persist = true } = {}) {
  const w = Math.max(64, Math.min(1024, Math.round(Number(width) || 384)));
  state.config.paperWidth = w;
  els.sheet.style.width = `${w}px`;
  els.paperInfo.textContent = `宽 ${w} 点 · 约 ${(w / 384 * 58).toFixed(0)}mm · 高度随内容自适应`;
  layoutPaper();
  if (persist) schedulePreview();
}

/**
 * 窄屏时把整张纸按比例缩放显示（zoom 会参与布局，不会撑出横向滚动条），
 * 排版仍然按真实点数进行 —— 出图的高度测量在隐藏宿主里做，不受缩放影响。
 */
function layoutPaper() {
  if (!els.paperWrap || !els.stage) return;
  const cs = getComputedStyle(els.stage);
  const avail = els.stage.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
  const width = state.config.paperWidth || 384;
  const zoom = Math.min(1, Math.max(0.35, (avail - 4) / width));
  els.paperWrap.style.zoom = zoom >= 0.995 ? '' : zoom.toFixed(3);
}

function refreshDeviceChip() {
  const { memobirdID, userID } = state.config;
  const bound = memobirdID && userID !== '' && userID !== undefined && userID !== null;
  // 窄屏只显示短标签，避免顶栏被撑宽
  const narrow = window.matchMedia('(max-width: 720px)').matches;
  if (bound) {
    els.deviceChip.textContent = narrow
      ? `已绑定 · ${userID}`
      : `已绑定 · ${memobirdID} · userID ${userID}`;
    els.deviceChip.title = `设备 ${memobirdID} · userID ${userID}`;
    els.deviceChip.className = 'chip chip-ok';
  } else if (memobirdID) {
    els.deviceChip.textContent = narrow ? '未关联账号' : '已填设备，未关联账号';
    els.deviceChip.title = `设备 ${memobirdID}`;
    els.deviceChip.className = 'chip chip-warn';
  } else {
    els.deviceChip.textContent = '未绑定设备';
    els.deviceChip.removeAttribute('title');
    els.deviceChip.className = 'chip chip-warn';
  }
}

/* ---------------------------------------------------------------- 草稿 */

let draftTimer = null;
function scheduleDraft() {
  clearTimeout(draftTimer);
  draftTimer = setTimeout(() => {
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify({ html: els.sheet.innerHTML, width: state.config.paperWidth }));
    } catch (_) { /* 忽略 quota 错误 */ }
  }, 600);
}

function restoreDraft() {
  try {
    const raw = localStorage.getItem(DRAFT_KEY);
    if (!raw) return false;
    const draft = JSON.parse(raw);
    if (!draft || typeof draft.html !== 'string') return false;
    els.sheet.innerHTML = draft.html;
    return true;
  } catch (_) {
    return false;
  }
}

/* ---------------------------------------------------------------- 编辑 */

function sampleHtml() {
  const now = new Date();
  const stamp = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  return [
    '<div style="text-align:center"><span style="font-size:30px;font-weight:700">咕咕机</span></div>',
    '<div style="text-align:center"><span style="font-size:22px">网页编辑器</span></div>',
    '<hr>',
    '<div>左边编辑，右边实时预览 1bit 位图。</div>',
    '<div>字号、对齐、列表、图片都随你。</div>',
    '<div>点「发送打印」，纸条就吐出来。</div>',
    '<hr>',
    `<div style="text-align:center"><span style="font-size:16px" class="muted">${stamp}</span></div>`,
  ].join('');
}

function insertNodeAtCaret(node) {
  els.sheet.focus();
  const sel = window.getSelection();
  let range = null;
  if (sel && sel.rangeCount && els.sheet.contains(sel.getRangeAt(0).commonAncestorContainer)) {
    range = sel.getRangeAt(0);
  } else {
    range = document.createRange();
    range.selectNodeContents(els.sheet);
    range.collapse(false);
  }
  range.deleteContents();
  range.insertNode(node);
  range.setStartAfter(node);
  range.collapse(true);
  sel.removeAllRanges();
  sel.addRange(range);
}

function sanitizeHtml(html) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  doc.querySelectorAll('script, style, iframe, object, embed, link, meta').forEach((n) => n.remove());
  doc.querySelectorAll('*').forEach((el) => {
    for (const attr of [...el.attributes]) {
      const name = attr.name.toLowerCase();
      if (name.startsWith('on') || name === 'class' || name === 'id' || name === 'contenteditable') {
        el.removeAttribute(attr.name);
      }
    }
  });
  return doc.body.innerHTML;
}

async function fileToDataUrl(file) {
  return await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

/** 图片按纸宽等比缩小，顺便压成适合热敏的点阵尺寸。 */
async function downscaleDataUrl(dataUrl, maxWidth) {
  const img = new Image();
  img.src = dataUrl;
  await img.decode();
  const scale = Math.min(1, maxWidth / img.naturalWidth);
  const w = Math.max(1, Math.round(img.naturalWidth * scale));
  const h = Math.max(1, Math.round(img.naturalHeight * scale));
  if (scale === 1) return { src: dataUrl, width: w, height: h };
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, w, h);
  return { src: canvas.toDataURL(img.naturalWidth > 400 ? 'image/jpeg' : 'image/png', 0.88), width: w, height: h };
}

async function insertImageFile(file) {
  if (!file.type.startsWith('image/')) return;
  const raw = await fileToDataUrl(file);
  const maxWidth = Math.max(32, state.config.paperWidth - 26);
  const { src, width } = await downscaleDataUrl(raw, maxWidth);
  const wrap = document.createElement('div');
  const img = document.createElement('img');
  img.src = src;
  img.style.width = `${width}px`;
  img.alt = '';
  wrap.appendChild(img);
  insertNodeAtCaret(wrap);
  schedulePreview();
  scheduleDraft();
  log(`已插入图片（${width} 点宽）`, 'ok');
}

function applyFontSize(px) {
  els.sheet.focus();
  document.execCommand('styleWithCSS', false, false);
  document.execCommand('fontSize', false, '7');
  els.sheet.querySelectorAll('font[size="7"]').forEach((f) => {
    const span = document.createElement('span');
    span.style.fontSize = `${px}px`;
    while (f.firstChild) span.appendChild(f.firstChild);
    f.replaceWith(span);
  });
  schedulePreview();
}

function syncToolbarState() {
  document.querySelectorAll('.tb[data-cmd]').forEach((btn) => {
    const cmd = btn.dataset.cmd;
    let on = false;
    try {
      on = document.queryCommandState(cmd);
    } catch (_) {
      on = false;
    }
    btn.classList.toggle('active', Boolean(on));
  });
}

/* ---------------------------------------------------------------- 预览 */

let previewTimer = null;
function schedulePreview(delay = 350) {
  clearTimeout(previewTimer);
  previewTimer = setTimeout(() => refreshPreview(), delay);
}

function densityGamma(value) {
  if (value <= 1) return 0.85;
  if (value >= 3) return 1.18;
  return 1;
}

async function refreshPreview() {
  const token = ++state.renderToken;
  try {
    const payload = await buildPrintPayload(els.sheet, {
      width: state.config.paperWidth,
      threshold: Number(els.threshold.value),
      dither: els.dither.checked,
      invert: els.invert.checked,
      gamma: densityGamma(Number(els.density.value)),
      scale: 2,
    });
    if (token !== state.renderToken) return; // 有更新的渲染在路上，丢弃这次结果
    state.payload = payload;

    // 每次用新的 canvas 元素替换旧的：原地重绘在某些浏览器合成器下会留下残影
    const fresh = document.createElement('canvas');
    fresh.id = 'preview';
    drawPreview(fresh, payload.mono);
    const old = document.getElementById('preview');
    if (old) old.replaceWith(fresh);
    else els.preview.parentElement.insertBefore(fresh, els.previewEmpty);
    els.preview = fresh;

    els.previewEmpty.hidden = true;
    els.previewSize.textContent = `${payload.width} × ${payload.height} 点 · ${(payload.bmp.length / 1024).toFixed(1)} KB`;
    if (payload.fallback) log(`SVG 快照失败，已回退到纯文本排版：${payload.fallbackReason || ''}`, 'err');
    els.btnPrint.disabled = false;
  } catch (err) {
    console.error(err);
    log(`预览生成失败：${err.message}`, 'err');
  }
}

function updateCharCount() {
  const text = els.sheet.innerText || '';
  const chars = text.replace(/\s/g, '').length;
  els.charCount.textContent = `${chars} 字 · ${text.split('\n').filter((s) => s.trim()).length} 行`;
}

/* ---------------------------------------------------------------- 打印 */

function setBusy(on, label) {
  state.busy = on;
  els.btnPrint.disabled = on;
  els.btnPrint.textContent = on ? (label || '发送中…') : '发送打印';
}

async function doPrint() {
  if (state.busy) return;
  const mode = els.mode.value;

  if (mode !== 'url' && !els.sheet.innerText.trim()) {
    log('编辑区是空的，没有可打印的内容', 'err');
    return;
  }

  if (mode === 'image') {
    setBusy(true, '生成位图…');
    await refreshPreview();
    if (!state.payload) {
      setBusy(false);
      log('没有可打印的内容', 'err');
      return;
    }
  }

  const body = {
    mode,
    ak: state.config.ak,
    memobirdID: state.config.memobirdID,
    userID: state.config.userID,
    dryRun: els.dryRun.checked,
  };
  if (mode === 'image') body.content = state.payload.base64;
  if (mode === 'text') body.text = els.sheet.innerText;
  if (mode === 'url') {
    body.url = els.printUrl.value.trim();
    if (!body.url) {
      setBusy(false);
      log('请先填写要打印的网页地址', 'err');
      return;
    }
  }

  setBusy(true, '发送中…');
  try {
    const res = await api('/api/print', body);
    if (res.ok) {
      if (res.dryRun) {
        log(`模拟发送成功（未真正下发）→ ${res.endpoint}，请求体 ${(res.payloadBytes / 1024).toFixed(1)} KB`, 'info');
        console.table(res.params);
      } else {
        state.lastPrintId = String(res.printcontentID ?? '');
        log(`发送成功 · printcontentID=${state.lastPrintId} · 设备=${res.smartGuid ?? '-'} · result=${res.result ?? '-'}`, 'ok');
        if (state.lastPrintId) pollStatus(state.lastPrintId);
      }
    } else {
      log(`打印失败：code=${res.code ?? '-'} ${res.message || ''}`.trim(), 'err');
      if (res.raw) console.warn('原始返回', res.raw);
    }
  } catch (err) {
    log(`请求异常：${err.message}`, 'err');
  } finally {
    setBusy(false);
  }
}

async function pollStatus(id, tries = 8) {
  clearInterval(state.pollTimer);
  let n = 0;
  state.pollTimer = setInterval(async () => {
    n += 1;
    try {
      const res = await api(`/api/status?printcontentid=${encodeURIComponent(id)}`, undefined, 'GET');
      if (res.ok && String(res.printflag) === '1') {
        log(`打印完成（printcontentID=${id}）`, 'ok');
        clearInterval(state.pollTimer);
      } else if (n >= tries) {
        log(`仍未确认打印状态（printcontentID=${id}），可稍后手动查询`, 'info');
        clearInterval(state.pollTimer);
      }
    } catch (_) { /* 忽略，下轮再试 */ }
    if (n >= tries) clearInterval(state.pollTimer);
  }, 2000);
}

async function queryStatus() {
  const id = state.lastPrintId || prompt('输入 printcontentID');
  if (!id) return;
  const res = await api(`/api/status?printcontentid=${encodeURIComponent(id)}`, undefined, 'GET');
  if (res.ok) {
    log(`状态查询：printflag=${res.printflag}（1=已打印）· printcontentID=${res.printcontentID ?? id}`, 'ok');
  } else {
    log(`状态查询失败：code=${res.code ?? '-'} ${res.message || ''}`, 'err');
  }
}

function downloadBmp() {
  if (!state.payload) {
    log('还没有生成位图，先点「刷新预览」', 'err');
    return;
  }
  const blob = new Blob([state.payload.bmp], { type: 'image/bmp' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  const ts = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
  a.download = `memobird-${ts}.bmp`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 3000);
  log(`已生成 BMP（${state.payload.width}×${state.payload.height}，${(blob.size / 1024).toFixed(1)} KB）`, 'ok');
}

/* ---------------------------------------------------------------- 设置 */

function fillSettingsForm() {
  els.cfgAk.value = state.config.ak || '';
  els.cfgDevice.value = state.config.memobirdID || '';
  els.cfgUserident.value = state.config.useridentifying || '';
  els.cfgUserid.value = state.config.userID ?? '';
  els.cfgWidth.value = state.config.paperWidth || 384;
}

async function saveSettings() {
  const patch = {
    ak: els.cfgAk.value.trim(),
    memobirdID: els.cfgDevice.value.trim(),
    useridentifying: els.cfgUserident.value.trim(),
    userID: els.cfgUserid.value.trim(),
    paperWidth: Number(els.cfgWidth.value) || 384,
  };
  const res = await api('/api/config', patch);
  if (res.ok) {
    state.config = { ...state.config, ...res.config };
    applyPaperWidth(state.config.paperWidth, { persist: false });
    refreshDeviceChip();
    schedulePreview();
    log('设置已保存到 config.json', 'ok');
    els.dialog.close();
  } else {
    log(`保存失败：${res.message || res.code}`, 'err');
  }
}

async function bindDevice() {
  const payload = {
    ak: els.cfgAk.value.trim(),
    memobirdID: els.cfgDevice.value.trim(),
    useridentifying: els.cfgUserident.value.trim(),
  };
  if (!payload.ak || !payload.memobirdID || !payload.useridentifying) {
    log('账号关联需要 ak、设备编号、用户标识都填好', 'err');
    return;
  }
  els.btnBind.disabled = true;
  els.btnBind.textContent = '关联中…';
  try {
    const res = await api('/api/bind', payload);
    if (res.ok) {
      els.cfgUserid.value = res.userID ?? '';
      state.config = {
        ...state.config,
        ...payload,
        userID: res.userID ?? '',
      };
      refreshDeviceChip();
      log(`账号关联成功 · userID=${res.userID}`, 'ok');
    } else {
      log(`账号关联失败：code=${res.code ?? '-'} ${res.message || ''}`, 'err');
    }
  } finally {
    els.btnBind.disabled = false;
    els.btnBind.textContent = '账号关联';
  }
}

/* ---------------------------------------------------------------- 绑定 */

function bindEvents() {
  // 工具栏：mousedown 阻止默认，避免抢走编辑区选区
  els.toolbar.querySelectorAll('.tb[data-cmd]').forEach((btn) => {
    btn.addEventListener('mousedown', (e) => e.preventDefault());
    btn.addEventListener('click', () => {
      els.sheet.focus();
      const cmd = btn.dataset.cmd;
      if (cmd === 'undo') document.execCommand('undo');
      else if (cmd === 'redo') document.execCommand('redo');
      else document.execCommand(cmd, false, null);
      syncToolbarState();
      schedulePreview();
      scheduleDraft();
    });
  });

  els.fontSize.addEventListener('mousedown', (e) => e.stopPropagation());
  els.fontSize.addEventListener('change', () => applyFontSize(Number(els.fontSize.value)));

  els.btnImage.addEventListener('click', () => els.fileInput.click());
  els.fileInput.addEventListener('change', async () => {
    for (const file of [...els.fileInput.files]) await insertImageFile(file);
    els.fileInput.value = '';
    updateCharCount();
  });

  els.btnTime.addEventListener('click', () => {
    const d = new Date();
    const stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    document.execCommand('insertHTML', false, stamp);
    schedulePreview();
  });

  els.btnSample.addEventListener('click', () => {
    els.sheet.innerHTML = sampleHtml();
    scheduleDraft();
    schedulePreview(60);
    updateCharCount();
  });

  els.btnClear.addEventListener('click', () => {
    if (!els.sheet.innerText.trim() || confirm('清空当前内容？')) {
      els.sheet.innerHTML = '';
      scheduleDraft();
      schedulePreview(60);
      updateCharCount();
      els.sheet.focus();
    }
  });

  els.sheet.addEventListener('input', () => {
    updateCharCount();
    scheduleDraft();
    schedulePreview();
  });
  els.sheet.addEventListener('keyup', syncToolbarState);
  els.sheet.addEventListener('mouseup', syncToolbarState);
  document.addEventListener('selectionchange', () => {
    if (document.activeElement === els.sheet) syncToolbarState();
  });

  // 粘贴：优先取剪贴板里图片，其次清洗 HTML
  els.sheet.addEventListener('paste', async (e) => {
    const items = [...(e.clipboardData?.items || [])];
    const img = items.find((i) => i.type.startsWith('image/'));
    if (img) {
      e.preventDefault();
      const file = img.getAsFile();
      if (file) await insertImageFile(file);
      updateCharCount();
      return;
    }
    const html = e.clipboardData?.getData('text/html');
    if (html) {
      e.preventDefault();
      document.execCommand('insertHTML', false, sanitizeHtml(html));
      schedulePreview();
      updateCharCount();
    }
  });

  // 拖图进来
  els.sheet.addEventListener('dragover', (e) => {
    if ([...(e.dataTransfer?.items || [])].some((i) => i.kind === 'file')) e.preventDefault();
  });
  els.sheet.addEventListener('drop', async (e) => {
    const files = [...(e.dataTransfer?.files || [])].filter((f) => f.type.startsWith('image/'));
    if (!files.length) return;
    e.preventDefault();
    for (const f of files) await insertImageFile(f);
    updateCharCount();
  });

  // 打印参数
  els.mode.addEventListener('change', () => {
    const mode = els.mode.value;
    els.urlRow.classList.toggle('hidden', mode !== 'url');
    $('#bitmap-options').classList.toggle('hidden', mode !== 'image');
    els.btnPrint.textContent = '发送打印';
    if (mode === 'image') schedulePreview(50);
  });

  els.threshold.addEventListener('input', () => {
    els.thresholdOut.textContent = els.threshold.value;
    schedulePreview(120);
  });

  const densityLabels = { 1: '浅', 2: '标准', 3: '深' };
  els.density.addEventListener('input', () => {
    els.densityOut.textContent = densityLabels[els.density.value] || '标准';
    schedulePreview(120);
  });
  els.dither.addEventListener('change', () => schedulePreview(60));
  els.invert.addEventListener('change', () => schedulePreview(60));

  els.btnRefresh.addEventListener('click', () => refreshPreview());
  els.btnPrint.addEventListener('click', doPrint);
  els.btnDownload.addEventListener('click', downloadBmp);
  els.btnStatus.addEventListener('click', queryStatus);

  // 设置
  els.btnSettings.addEventListener('click', () => {
    fillSettingsForm();
    els.dialog.showModal();
  });
  els.btnCloseDialog.addEventListener('click', () => els.dialog.close());
  els.btnSaveCfg.addEventListener('click', saveSettings);
  els.btnBind.addEventListener('click', bindDevice);

  // 窗口尺寸变化：重算纸张缩放
  let relayoutTimer = null;
  const relayout = () => {
    clearTimeout(relayoutTimer);
    relayoutTimer = setTimeout(() => {
      refreshDeviceChip();
      layoutPaper();
    }, 100);
  };
  window.addEventListener('resize', relayout);
  window.addEventListener('orientationchange', relayout);

  // 快捷键
  document.addEventListener('keydown', (e) => {
    const mod = e.ctrlKey || e.metaKey;
    if (!mod) return;
    if (e.key === 'p' || e.key === 'P') {
      e.preventDefault();
      doPrint();
    } else if (e.key === 's' || e.key === 'S') {
      e.preventDefault();
      scheduleDraft();
      log('草稿已保存在浏览器本地', 'info');
    }
  });
}

/* ---------------------------------------------------------------- 启动 */

async function boot() {
  const styleEl = document.createElement('style');
  styleEl.textContent = SHEET_CSS;
  document.head.appendChild(styleEl);

  const res = await api('/api/config', undefined, 'GET');
  if (res.ok) {
    state.config = { ...state.config, ...res.config };
    if (res.gbkReady === false) els.gbkChip.hidden = false;
    log(`已读取配置（ak ${state.config.ak ? '已填' : '未填'}，设备 ${state.config.memobirdID || '未填'}）`, 'info');
  } else {
    log('读取配置失败，检查服务是否在运行', 'err');
  }

  applyPaperWidth(state.config.paperWidth, { persist: false });
  refreshDeviceChip();
  fillSettingsForm();

  if (!restoreDraft()) els.sheet.innerHTML = sampleHtml();
  updateCharCount();

  bindEvents();
  schedulePreview(80);

  if (!state.config.ak || !state.config.memobirdID || state.config.userID === '') {
    log('还没配置好设备：点右上角「设置」填写 ak / 设备编号，再点「账号关联」', 'info');
  }
}

boot();
