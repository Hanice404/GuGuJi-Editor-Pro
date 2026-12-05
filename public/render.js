/**
 * 渲染管线：编辑器 HTML → 位图 → 1bit BMP → Base64
 *
 * 思路：
 *   1. 把编辑区的 HTML 克隆进 <svg><foreignObject>，交给浏览器按同一份 CSS 排版
 *   2. 以 scale 倍分辨率栅格化（文字仍是矢量，放大后更清晰），再降采样得到平滑灰度
 *   3. 灰度 → 阀值/Floyd–Steinberg 抖动 → 1bpp 位图
 *   4. 打包成咕咕机接受的单色 BMP（1bpp、top-down、62 字节偏移，跟官方示例一致）
 */

const XHTML_NS = 'http://www.w3.org/1999/xhtml';

/** 编辑区与快照共用的唯一一份 CSS，保证「所见 = 所印」。 */
export const SHEET_CSS = `
.sheet {
  box-sizing: border-box;
  background: #fff;
  color: #111;
  font-family: "Microsoft YaHei", "微软雅黑", "PingFang SC", "Hiragino Sans GB",
               "Noto Sans CJK SC", "Source Han Sans SC", sans-serif;
  font-size: 22px;
  line-height: 1.5;
  padding: 10px 12px;
  word-wrap: break-word;
  overflow-wrap: break-word;
}
.sheet * { box-sizing: border-box; }
.sheet div, .sheet p { margin: 0; }
.sheet h1, .sheet h2, .sheet h3, .sheet h4 { margin: 2px 0; line-height: 1.25; font-weight: 700; }
.sheet h1 { font-size: 32px; }
.sheet h2 { font-size: 28px; }
.sheet h3 { font-size: 24px; }
.sheet ul, .sheet ol { margin: 2px 0; padding-left: 30px; }
.sheet li { margin: 0; }
.sheet img { max-width: 100%; vertical-align: bottom; }
.sheet hr { border: 0; border-top: 1px dashed #111; margin: 8px 0; }
.sheet table { border-collapse: collapse; width: 100%; }
.sheet th, .sheet td { border: 1px solid #111; padding: 2px 4px; text-align: left; }
.sheet blockquote { margin: 4px 0 4px 2px; padding-left: 10px; border-left: 2px solid #111; }
.sheet a { color: #111; text-decoration: underline; }
.sheet .muted { color: #555; }
`;

/** 隐藏的排版宿主：脱离可见编辑区的缩放 / 滚动，永远按真实点数排版与测量。 */
function layoutHost() {
  let host = document.getElementById('__mb_layout_host');
  if (!host) {
    host = document.createElement('div');
    host.id = '__mb_layout_host';
    host.setAttribute('aria-hidden', 'true');
    host.style.cssText =
      'position:fixed;left:-10000px;top:0;width:0;height:0;overflow:visible;' +
      'visibility:hidden;pointer-events:none;contain:layout style size;';
    document.body.appendChild(host);
  }
  return host;
}

/** 测量编辑区里「内容」的真实高度（忽略 min-height 撑出来的空白）。 */
export function measureContentHeight(sheet) {
  const cs = getComputedStyle(sheet);
  const padTop = parseFloat(cs.paddingTop) || 0;
  const padBottom = parseFloat(cs.paddingBottom) || 0;
  const box = sheet.getBoundingClientRect();

  let bottom = box.top + padTop;
  const range = document.createRange();
  range.selectNodeContents(sheet);
  const rects = range.getClientRects();
  for (const r of rects) {
    if (r.height > 0) bottom = Math.max(bottom, r.bottom);
  }
  if (!rects.length) {
    const lh = parseFloat(cs.lineHeight) || 21;
    bottom = box.top + padTop + lh;
  }
  const h = bottom - box.top + padBottom + 8;
  return Math.max(28, Math.ceil(h));
}

/**
 * 把编辑区内容栅格化成灰度 canvas。
 * @param {HTMLElement} sheet 编辑区元素（class="sheet"）
 * @param {number} width 纸张宽度（点 / CSS px）
 * @param {{scale?: number, height?: number}} opts
 * @returns {Promise<HTMLCanvasElement>}
 */
export async function snapshotToCanvas(sheet, width, opts = {}) {
  const scale = opts.scale ?? 2;

  // 关键：SVG 以 XML 解析，HTML 里的 <hr>、<br>、<img> 这类空元素必须写成自闭合，
  // 所以用 XMLSerializer 序列化 XHTML 节点，而不是直接拼 innerHTML。
  const wrapper = document.createElementNS(XHTML_NS, 'div');
  wrapper.setAttribute('class', 'sheet');
  wrapper.setAttribute('style', `width:${width}px;min-height:0`);
  const styleNode = document.createElementNS(XHTML_NS, 'style');
  styleNode.textContent = SHEET_CSS;
  wrapper.appendChild(styleNode);
  for (const child of sheet.childNodes) wrapper.appendChild(child.cloneNode(true));
  wrapper.querySelectorAll('[data-editor-only]').forEach((n) => n.remove());

  // 高度在隐藏宿主里量：手机端编辑区是缩放显示的，直接量可视元素会算错
  const host = layoutHost();
  host.appendChild(wrapper);
  let height;
  try {
    height = opts.height ?? measureContentHeight(wrapper);
  } finally {
    host.removeChild(wrapper);
  }

  const inner = new XMLSerializer().serializeToString(wrapper);
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width * scale}" height="${height * scale}" ` +
    `viewBox="0 0 ${width} ${height}">` +
    `<rect x="0" y="0" width="${width}" height="${height}" fill="#ffffff"/>` +
    `<foreignObject x="0" y="0" width="${width}" height="${height}">` +
    inner +
    `</foreignObject></svg>`;

  const img = new Image();
  img.decoding = 'sync';
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  if (img.decode) {
    await img.decode();
  } else {
    await new Promise((resolve, reject) => {
      img.onload = resolve;
      img.onerror = reject;
    });
  }

  const big = document.createElement('canvas');
  big.width = width * scale;
  big.height = height * scale;
  const bctx = big.getContext('2d');
  bctx.fillStyle = '#fff';
  bctx.fillRect(0, 0, big.width, big.height);
  bctx.drawImage(img, 0, 0, big.width, big.height);

  const out = document.createElement('canvas');
  out.width = width;
  out.height = height;
  const octx = out.getContext('2d', { willReadFrequently: true });
  octx.fillStyle = '#fff';
  octx.fillRect(0, 0, width, height);
  octx.imageSmoothingEnabled = true;
  octx.imageSmoothingQuality = 'high';
  octx.drawImage(big, 0, 0, width, height);
  return out;
}

/** 快照失败时的兜底：直接把纯文本逐行画上去（不保留排版，但至少能打）。 */
export function fallbackCanvas(sheet, width, height) {
  const text = (sheet.innerText || '').replace(/\u00a0/g, ' ');
  const lines = [];
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  const fontSize = 22;
  const lineHeight = Math.round(fontSize * 1.5);
  const padding = 12;
  ctx.font = `${fontSize}px "Microsoft YaHei", sans-serif`;

  for (const raw of text.split('\n')) {
    if (raw === '') {
      lines.push('');
      continue;
    }
    let line = '';
    for (const ch of raw) {
      const test = line + ch;
      if (ctx.measureText(test).width > width - padding * 2) {
        lines.push(line);
        line = ch;
      } else {
        line = test;
      }
    }
    lines.push(line);
  }

  const h = height || Math.max(28, lines.length * lineHeight + padding * 2 + 2);
  canvas.width = width;
  canvas.height = h;
  const c = canvas.getContext('2d');
  c.fillStyle = '#fff';
  c.fillRect(0, 0, width, h);
  c.fillStyle = '#111';
  c.font = `${fontSize}px "Microsoft YaHei", sans-serif`;
  c.textBaseline = 'top';
  lines.forEach((line, i) => c.fillText(line, padding, padding + i * lineHeight));
  return canvas;
}

/**
 * 灰度 → 1bpp 位图。bit = 1 表示「不喷墨」（白），bit = 0 表示黑点。
 * @returns {{bits: Uint8Array, rowBytes: number, width: number, height: number}}
 */
export function toMonoBits(canvas, opts = {}) {
  const threshold = Number(opts.threshold ?? 160);
  const dither = opts.dither !== false;
  const invert = Boolean(opts.invert);
  const gamma = Number(opts.gamma ?? 1) || 1;

  const width = canvas.width;
  const height = canvas.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const data = ctx.getImageData(0, 0, width, height).data;

  // 灰度：先按 alpha 合成到白底，再转亮度
  const gray = new Float32Array(width * height);
  for (let i = 0, p = 0; i < width * height; i++, p += 4) {
    const a = data[p + 3] / 255;
    const r = data[p] * a + 255 * (1 - a);
    const g = data[p + 1] * a + 255 * (1 - a);
    const b = data[p + 2] * a + 255 * (1 - a);
    let v = 0.299 * r + 0.587 * g + 0.114 * b;
    if (gamma !== 1) v = 255 * Math.pow(Math.max(0, v) / 255, gamma);
    gray[i] = v;
  }

  const rowBytes = (((width + 31) >> 5) << 2); // 4 字节对齐
  const bits = new Uint8Array(rowBytes * height);

  const setBit = (x, y, white) => {
    if (!white) return;
    bits[y * rowBytes + (x >> 3)] |= 0x80 >> (x & 7);
  };

  if (dither) {
    // Floyd–Steinberg 误差扩散
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = y * width + x;
        const v = gray[i];
        const white = invert ? v < threshold : v >= threshold;
        setBit(x, y, white);
        const err = v - (white ? 255 : 0);
        if (x + 1 < width) gray[i + 1] += (err * 7) / 16;
        if (y + 1 < height) {
          const row = i + width;
          if (x > 0) gray[row - 1] += (err * 3) / 16;
          gray[row] += (err * 5) / 16;
          if (x + 1 < width) gray[row + 1] += (err * 1) / 16;
        }
      }
    }
  } else {
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const v = gray[y * width + x];
        setBit(x, y, invert ? v < threshold : v >= threshold);
      }
    }
  }

  return { bits, rowBytes, width, height };
}

/**
 * 打包单色 BMP（与官方示例同构：1bpp、top-down、bfOffBits = 62、8 字节调色板）。
 */
export function encodeBmp1bpp(mono) {
  const { bits, rowBytes, width, height } = mono;
  const paletteBytes = 8;
  const offBits = 14 + 40 + paletteBytes; // 62
  const imageSize = rowBytes * height;
  const total = offBits + imageSize;

  const buf = new ArrayBuffer(total);
  const dv = new DataView(buf);
  const u8 = new Uint8Array(buf);

  // BITMAPFILEHEADER
  u8[0] = 0x42; // 'B'
  u8[1] = 0x4d; // 'M'
  dv.setUint32(2, total, true); // bfSize
  dv.setUint32(6, 0, true); // bfReserved
  dv.setUint32(10, offBits, true); // bfOffBits

  // BITMAPINFOHEADER
  dv.setUint32(14, 40, true); // biSize
  dv.setInt32(18, width, true); // biWidth
  dv.setInt32(22, -height, true); // biHeight（负值 = top-down，与官方示例一致）
  dv.setUint16(26, 1, true); // biPlanes
  dv.setUint16(28, 1, true); // biBitCount
  dv.setUint32(30, 0, true); // biCompression = BI_RGB
  dv.setUint32(34, 0, true); // biSizeImage（官方示例为 0）
  dv.setInt32(38, 3780, true); // biXPelsPerMeter ≈ 96dpi
  dv.setInt32(42, 3780, true); // biYPelsPerMeter
  dv.setUint32(46, 0, true); // biClrUsed
  dv.setUint32(50, 0, true); // biClrImportant

  // 调色板：0 = 黑，1 = 白（BGRA）
  u8[54] = 0; u8[55] = 0; u8[56] = 0; u8[57] = 0;
  u8[58] = 255; u8[59] = 255; u8[60] = 255; u8[61] = 0;

  u8.set(bits, offBits);
  return u8;
}

export function bytesToBase64(bytes) {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

/** 一步到位：编辑区 → { canvas, mono, bmp, base64 } */
export async function buildPrintPayload(sheet, options = {}) {
  const width = Math.max(64, Math.min(1024, Number(options.width) || 384));

  // 图片没解码完就测量高度会把图文裁掉，先等所有 <img> 就绪
  await Promise.all(
    [...sheet.querySelectorAll('img')].map((img) =>
      img.decode ? img.decode().catch(() => {}) : Promise.resolve()
    )
  );

  let canvas;
  let fallback = false;
  let fallbackReason = '';
  try {
    canvas = await snapshotToCanvas(sheet, width, { scale: options.scale ?? 2 });
  } catch (err) {
    console.warn('SVG 快照失败，回退到纯文本渲染：', err);
    canvas = fallbackCanvas(sheet, width, options.height);
    fallback = true;
    fallbackReason = (err && err.message) || String(err);
  }
  const mono = toMonoBits(canvas, {
    threshold: options.threshold,
    dither: options.dither,
    invert: options.invert,
    gamma: options.gamma,
  });
  const bmp = encodeBmp1bpp(mono);
  return {
    canvas, mono, bmp,
    base64: bytesToBase64(bmp),
    fallback, fallbackReason,
    width, height: canvas.height,
  };
}

/** 把 canvas 画进一个用于界面预览的元素，按容器宽度等比缩放。 */
export function drawPreview(targetCanvas, mono) {
  const { width, height, bits, rowBytes } = mono;
  targetCanvas.width = width;
  targetCanvas.height = height;
  const ctx = targetCanvas.getContext('2d');
  const img = ctx.createImageData(width, height);
  const d = img.data;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const white = bits[y * rowBytes + (x >> 3)] & (0x80 >> (x & 7));
      const v = white ? 255 : 0;
      const p = (y * width + x) * 4;
      d[p] = v; d[p + 1] = v; d[p + 2] = v; d[p + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
}
