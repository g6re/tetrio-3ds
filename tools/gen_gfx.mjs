// Generates the Frutiger-Aero / Wii style textures into gfx/ (converted to romfs/gfx/sprites.t3x by tex3ds):
//   bg_top.png (400x240), bg_bottom.png (320x240), logo.png (pixel-art wordmark), bubble.png, sparkle.png
// All artwork is original. The CIA icon and banner come from tools/gen_meta.mjs.
import fs from 'node:fs';
import zlib from 'node:zlib';

// ---------------------------------------------------------------- png
function crc32(buf) {
  let crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    let c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function savePng(path, cv) {
  const { w, h, d } = cv;
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0;
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4, o = y * (w * 4 + 1) + 1 + x * 4;
      const a = d[i + 3];
      // un-premultiply
      raw[o] = a ? Math.min(255, Math.round(d[i] / a)) : 0;
      raw[o + 1] = a ? Math.min(255, Math.round(d[i + 1] / a)) : 0;
      raw[o + 2] = a ? Math.min(255, Math.round(d[i + 2] / a)) : 0;
      raw[o + 3] = Math.round(a * 255);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  fs.writeFileSync(path, Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
}

// ---------------------------------------------------------------- canvas (premultiplied float RGBA 0..1 alpha, rgb 0..255*a)
const hex = (s) => [parseInt(s.slice(1, 3), 16), parseInt(s.slice(3, 5), 16), parseInt(s.slice(5, 7), 16)];
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const clamp01 = (v) => Math.max(0, Math.min(1, v));
function canvas(w, h) { return { w, h, d: new Float32Array(w * h * 4) }; }
function blend(cv, x, y, rgb, a) {
  if (x < 0 || y < 0 || x >= cv.w || y >= cv.h || a <= 0) return;
  const i = (y * cv.w + x) * 4, d = cv.d;
  a = Math.min(1, a);
  d[i] = rgb[0] * a + d[i] * (1 - a);
  d[i + 1] = rgb[1] * a + d[i + 1] * (1 - a);
  d[i + 2] = rgb[2] * a + d[i + 2] * (1 - a);
  d[i + 3] = a + d[i + 3] * (1 - a);
}
function each(cv, fn) { for (let y = 0; y < cv.h; y++) for (let x = 0; x < cv.w; x++) fn(x, y); }
function vgrad(cv, stops) { // stops: [[t, '#rrggbb'], ...]
  each(cv, (x, y) => {
    const t = y / (cv.h - 1);
    let k = 0; while (k < stops.length - 2 && t > stops[k + 1][0]) k++;
    const [t0, c0] = stops[k], [t1, c1] = stops[k + 1];
    blend(cv, x, y, mix(hex(c0), hex(c1), clamp01((t - t0) / (t1 - t0))), 1);
  });
}
/** soft disc */
function disc(cv, cx, cy, r, rgb, a, soft = 1.2) {
  for (let y = Math.floor(cy - r - 2); y <= cy + r + 2; y++) for (let x = Math.floor(cx - r - 2); x <= cx + r + 2; x++) {
    const dd = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
    blend(cv, x, y, rgb, a * clamp01((r - dd) / soft + 0.5));
  }
}
/** radial glow */
function glow(cv, cx, cy, r, rgb, a) {
  for (let y = Math.floor(cy - r); y <= cy + r; y++) for (let x = Math.floor(cx - r); x <= cx + r; x++) {
    const t = Math.hypot(x - cx, y - cy) / r;
    if (t < 1) blend(cv, x, y, rgb, a * (1 - t) * (1 - t));
  }
}
/** glossy bubble: rim + faint fill + two highlights */
function bubble(cv, cx, cy, r, a = 1) {
  for (let y = Math.floor(cy - r - 2); y <= cy + r + 2; y++) for (let x = Math.floor(cx - r - 2); x <= cx + r + 2; x++) {
    const dd = Math.hypot(x + 0.5 - cx, y + 0.5 - cy) / r;
    if (dd > 1.04) continue;
    const edge = clamp01((1.0 - dd) * r / 1.2 + 0.5);
    const rim = Math.pow(dd, 6) * 0.75 + 0.06;
    blend(cv, x, y, [255, 255, 255], rim * edge * a);
  }
  // main highlight (top-left crescent)
  disc(cv, cx - r * 0.38, cy - r * 0.42, r * 0.28, [255, 255, 255], 0.75 * a, 1.5);
  disc(cv, cx + r * 0.42, cy + r * 0.45, r * 0.1, [255, 255, 255], 0.45 * a, 1.2);
}
/** fill area under y=f(x) with vertical gradient + glossy top highlight */
function hill(cv, f, top, bot, shine = 0.5) {
  for (let x = 0; x < cv.w; x++) {
    const y0 = f(x);
    for (let y = Math.max(0, Math.floor(y0)); y < cv.h; y++) {
      const t = clamp01((y - y0) / Math.max(1, cv.h - y0));
      const cov = clamp01(y + 1 - y0);
      blend(cv, x, y, mix(hex(top), hex(bot), t), cov);
      if (y - y0 < 6) blend(cv, x, y, [255, 255, 255], shine * (1 - (y - y0) / 6) * cov);
    }
  }
}
function rays(cv, ox, oy, n, a) {
  each(cv, (x, y) => {
    const ang = Math.atan2(y - oy, x - ox);
    const v = Math.pow(Math.max(0, Math.sin(ang * n)), 8);
    const fall = clamp01(1 - Math.hypot(x - ox, y - oy) / (cv.w * 1.1));
    blend(cv, x, y, [255, 255, 255], v * a * fall);
  });
}

// ---------------------------------------------------------------- backgrounds
function aeroSky(w, h, groundAt) {
  const cv = canvas(w, h);
  vgrad(cv, [[0, '#1478d4'], [0.45, '#4fb4f2'], [0.8, '#a9e2ff'], [1, '#e9f9ff']]);
  rays(cv, w * 0.12, -20, 9, 0.10);
  glow(cv, w * 0.12, 6, 130, [255, 255, 255], 0.55);
  // soft clouds
  for (const [cx, cy, s] of [[w * 0.72, h * 0.22, 1], [w * 0.88, h * 0.3, 0.7], [w * 0.35, h * 0.35, 0.8]]) {
    for (let k = 0; k < 7; k++) disc(cv, cx + (k - 3) * 16 * s, cy + Math.sin(k * 1.7) * 6 * s, (20 - Math.abs(k - 3) * 3) * s, [255, 255, 255], 0.16, 6);
  }
  // glossy green hills
  if (groundAt !== null) {
    hill(cv, (x) => groundAt - 26 + Math.sin(x / 55) * 10 + Math.sin(x / 23) * 3, '#8fe36a', '#2f9a35', 0.35);
    hill(cv, (x) => groundAt + Math.sin(x / 70 + 2) * 8, '#6fd34c', '#1d7a2a', 0.55);
    // water reflection strip
    each(cv, (x, y) => { if (y > h - 10) blend(cv, x, y, [140, 220, 255], 0.35 * ((y - (h - 10)) / 10)); });
  }
  // bokeh / bubbles
  const rnd = mulberry(7 + w);
  for (let i = 0; i < 14; i++) bubble(cv, rnd() * w, rnd() * h * 0.85, 4 + rnd() * 14, 0.55);
  for (let i = 0; i < 20; i++) glow(cv, rnd() * w, rnd() * h, 6 + rnd() * 10, [255, 255, 255], 0.12);
  return cv;
}
function mulberry(a) { return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

// ---------------------------------------------------------------- pixel-art logo (glossy minos as pixels)
const FONT = { // 5x7
  T: ['#####', '..#..', '..#..', '..#..', '..#..', '..#..', '..#..'],
  E: ['#####', '#....', '#....', '####.', '#....', '#....', '#####'],
  R: ['####.', '#...#', '#...#', '####.', '#.#..', '#..#.', '#...#'],
  '.': ['.....', '.....', '.....', '.....', '.....', '.##..', '.##..'],
  3: ['####.', '....#', '....#', '.###.', '....#', '....#', '####.'],
  D: ['####.', '#...#', '#...#', '#...#', '#...#', '#...#', '####.'],
  S: ['.####', '#....', '#....', '.###.', '....#', '....#', '####.'],
};
const MINO = { z: '#ff4d5e', l: '#ff9a2e', o: '#ffd93b', s: '#7ee04a', i: '#33d6ff', j: '#4f7dff', t: '#c35cff' };
function candyMino(cv, x, y, s, col, a = 1) {
  const base = hex(col);
  for (let yy = 0; yy < s; yy++) for (let xx = 0; xx < s; xx++) {
    const t = yy / (s - 1);
    let c = mix(mix(base, [255, 255, 255], 0.35), mix(base, [0, 0, 0], 0.25), t);
    const edge = xx === 0 || yy === 0 || xx === s - 1 || yy === s - 1;
    if (edge) c = mix(base, [0, 0, 0], 0.35);
    blend(cv, x + xx, y + yy, c, a);
    if (!edge && yy < s * 0.42) blend(cv, x + xx, y + yy, [255, 255, 255], 0.45 * (1 - yy / (s * 0.42)) * a);
  }
  blend(cv, x + 1, y + 1, [255, 255, 255], 0.9 * a);
}
function logo() {
  const text = 'TETR.3DS';
  const cols = ['z', 'l', 'o', 's', 'o', 'i', 'j', 't'];
  const px = 6, gap = 1, cell = px + gap;
  const letterW = (ch) => (ch === '.' ? 3 : 5);
  let width = 0;
  for (const ch of text) width += (letterW(ch) + 1) * cell;
  const W = width + 16, H = 7 * cell + 16;
  const cv = canvas(W, H);
  // glass plate behind
  let x0 = 8;
  for (let pass = 0; pass < 3; pass++) {
    let x = x0;
    [...text].forEach((ch, k) => {
      const g = FONT[ch];
      const off = ch === '.' ? 1 : 0;
      for (let r = 0; r < 7; r++) for (let c = 0; c < 5; c++) {
        if (g[r][c] !== '#') continue;
        const X = x + (c - off) * cell, Y = 6 + r * cell;
        if (pass === 0) { for (let yy = -3; yy < px + 3; yy++) for (let xx = -3; xx < px + 3; xx++) blend(cv, X + xx + 2, Y + yy + 3, [10, 40, 90], 0.10); }
        else if (pass === 1) { for (let yy = -2; yy < px + 3; yy++) for (let xx = -2; xx < px + 3; xx++) blend(cv, X + xx, Y + yy, [255, 255, 255], 0.55); }
        else candyMino(cv, X, Y, cell, MINO[cols[k]]);
      }
      x += (letterW(ch) + 1) * cell;
    });
  }
  // glossy reflection band
  each(cv, (x, y) => { if (y > 6 && y < 6 + 3 * cell && cv.d[(y * W + x) * 4 + 3] > 0.5) blend(cv, x, y, [255, 255, 255], 0.12); });
  return cv;
}

// ---------------------------------------------------------------- small sprites
function bubbleSprite() { const cv = canvas(32, 32); bubble(cv, 16, 16, 14, 1); return cv; }
function sparkle() {
  const cv = canvas(16, 16);
  for (let i = 0; i < 16; i++) { blend(cv, i, 7, [255, 255, 255], 0.9 * (1 - Math.abs(i - 7.5) / 8)); blend(cv, 7, i, [255, 255, 255], 0.9 * (1 - Math.abs(i - 7.5) / 8)); }
  glow(cv, 7.5, 7.5, 6, [255, 255, 255], 0.8);
  return cv;
}

// ---------------------------------------------------------------- write
fs.mkdirSync('gfx', { recursive: true });
savePng('gfx/bg_top.png', aeroSky(400, 240, 205));
savePng('gfx/bg_bottom.png', aeroSky(320, 240, null));
const lg = logo();
savePng('gfx/logo.png', lg);
savePng('gfx/bubble.png', bubbleSprite());
savePng('gfx/sparkle.png', sparkle());
fs.writeFileSync('gfx/sprites.t3s', '--atlas -f rgba8888 -z auto\nbg_top.png\nbg_bottom.png\nlogo.png\nbubble.png\nsparkle.png\n' +
  // official TETR.IO assets (https://txt.osk.sh/branding/), uniformly scaled, otherwise unmodified
  'tetrio_wordmark.png\ntetrio_wordmark_dark.png\ntetrio_league.png\n');

// meta/icon.png + meta/banner.png: tools/gen_meta.mjs (npm run meta)
console.log(`gfx written (logo ${lg.w}x${lg.h})`);
