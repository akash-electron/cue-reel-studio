// tiny PNG writer (no deps) for tray + app icon
const zlib = require('zlib');
const T = (() => { const t = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc = b => { let c = 0xffffffff; for (const x of b) c = T[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function chunk(type, data) { const l = Buffer.alloc(4); l.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); }
function png(w, h, px) { // px: RGBA buffer
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 4 + 1)] = 0; px.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4); }
  const ih = Buffer.alloc(13); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih[8] = 8; ih[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ih), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
// rounded square with play triangle. mode 'tray' = black alpha template; 'app' = blue gradient + white triangle
function icon(size, mode) {
  const px = Buffer.alloc(size * size * 4); const r = size * (mode === 'app' ? 0.225 : 0.22), m = mode === 'app' ? size * 0.09 : size * 0.06;
  const inRR = (x, y) => { const x0 = m, y0 = m, x1 = size - m, y1 = size - m; if (x < x0 || x > x1 || y < y0 || y > y1) return false;
    const cx = Math.min(Math.max(x, x0 + r), x1 - r), cy = Math.min(Math.max(y, y0 + r), y1 - r); return (x - cx) ** 2 + (y - cy) ** 2 <= r * r; };
  const tri = (x, y) => { const a = [size * 0.40, size * 0.30], b = [size * 0.40, size * 0.70], c = [size * 0.72, size * 0.5];
    const s = (p, q, t) => (p[0] - t[0]) * (q[1] - t[1]) - (q[0] - t[0]) * (p[1] - t[1]); const p = [x, y];
    const d1 = s(p, a, b), d2 = s(p, b, c), d3 = s(p, c, a); return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0)); };
  const SS = 3;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let a = 0, t = 0; for (let i = 0; i < SS; i++) for (let j = 0; j < SS; j++) { const fx = x + (i + .5) / SS, fy = y + (j + .5) / SS; if (inRR(fx, fy)) { a++; if (tri(fx, fy)) t++; } }
    a /= SS * SS; t /= SS * SS; const o = (y * size + x) * 4;
    if (mode === 'tray') { px[o + 3] = Math.round(255 * Math.max(0, a - t)); }
    else { const g = y / size; const R = Math.round(79 + (37 - 79) * g), G = Math.round(140 + (99 - 140) * g), B = 255;
      px[o] = Math.round(R * (1 - t) + 255 * t); px[o + 1] = Math.round(G * (1 - t) + 255 * t); px[o + 2] = Math.round(B * (1 - t) + 255 * t); px[o + 3] = Math.round(255 * a); }
  }
  return png(size, size, px);
}
module.exports = { icon };
