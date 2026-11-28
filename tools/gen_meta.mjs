// Generates meta/icon.png (48x48) and meta/banner.png (256x128) in a TETR.IO-like style:
// dark blue/violet backdrop. Icon: the official TETR.IO square icon. Banner: the TETR.3DS logo and
// "UNOFFICIAL CLIENT FOR" + the official wordmark. Official marks from https://txt.osk.sh/branding/,
// uniformly scaled, otherwise unmodified, and the wordmark is never combined with the square icon.
//
//   node tools/gen_meta.mjs [path/to/tetrio-logo.png]   (default: download it from the branding page)
import fs from 'node:fs';
import { PNG } from 'pngjs';

// ------------------------------------------------------------------ canvas (straight RGBA floats)
const canvas = (w, h) => ({ w, h, d: new Float32Array(w * h * 4) });
function put(cv, x, y, r, g, b, a) {
  x = Math.floor(x); y = Math.floor(y);
  if (x < 0 || y < 0 || x >= cv.w || y >= cv.h || a <= 0) return;
  const i = (y * cv.w + x) * 4, d = cv.d;
  a = Math.min(1, a);
  const ia = d[i + 3] * (1 - a);
  const oa = a + ia;
  d[i] = (r * a + d[i] * ia) / oa; d[i + 1] = (g * a + d[i + 1] * ia) / oa; d[i + 2] = (b * a + d[i + 2] * ia) / oa;
  d[i + 3] = oa;
}
const hex = (s) => [parseInt(s.slice(1, 3), 16), parseInt(s.slice(3, 5), 16), parseInt(s.slice(5, 7), 16)];
const lerp = (a, b, t) => a + (b - a) * t;
function save(path, cv) {
  const png = new PNG({ width: cv.w, height: cv.h });
  for (let i = 0; i < cv.w * cv.h * 4; i++) png.data[i] = Math.max(0, Math.min(255, Math.round(i % 4 === 3 ? cv.d[i] * 255 : cv.d[i])));
  fs.writeFileSync(path, PNG.sync.write(png));
}
function load(buf) {
  const p = PNG.sync.read(buf);
  const cv = canvas(p.width, p.height);
  for (let i = 0; i < p.width * p.height * 4; i++) cv.d[i] = i % 4 === 3 ? p.data[i] / 255 : p.data[i];
  return cv;
}
/** uniform downscale by area averaging (premultiplied) */
function scale(src, w) {
  const h = Math.max(1, Math.round((src.h * w) / src.w));
  const out = canvas(w, h);
  const sx = src.w / w, sy = src.h / h;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let r = 0, g = 0, b = 0, a = 0, n = 0;
    for (let yy = Math.floor(y * sy); yy < Math.min(src.h, Math.ceil((y + 1) * sy)); yy++)
      for (let xx = Math.floor(x * sx); xx < Math.min(src.w, Math.ceil((x + 1) * sx)); xx++) {
        const i = (yy * src.w + xx) * 4, al = src.d[i + 3];
        r += src.d[i] * al; g += src.d[i + 1] * al; b += src.d[i + 2] * al; a += al; n++;
      }
    const o = (y * w + x) * 4;
    if (a > 0) { out.d[o] = r / a; out.d[o + 1] = g / a; out.d[o + 2] = b / a; }
    out.d[o + 3] = n ? a / n : 0;
  }
  return out;
}
function blit(dst, src, ox, oy, alpha = 1) {
  for (let y = 0; y < src.h; y++) for (let x = 0; x < src.w; x++) {
    const i = (y * src.w + x) * 4;
    put(dst, ox + x, oy + y, src.d[i], src.d[i + 1], src.d[i + 2], src.d[i + 3] * alpha);
  }
}

// ------------------------------------------------------------------ TETR.IO-like backdrop
function backdrop(cv) {
  const top = hex('#2a1760'), mid = hex('#151a4a'), bot = hex('#070b22');
  for (let y = 0; y < cv.h; y++) for (let x = 0; x < cv.w; x++) {
    const t = y / (cv.h - 1);
    const c = t < 0.5 ? top.map((v, i) => lerp(v, mid[i], t * 2)) : mid.map((v, i) => lerp(v, bot[i], (t - 0.5) * 2));
    // soft violet glow from the upper middle + faint diagonal sheen
    const dx = (x - cv.w * 0.5) / cv.w, dy = (y - cv.h * 0.25) / cv.h;
    const glow = Math.max(0, 1 - Math.sqrt(dx * dx * 1.2 + dy * dy * 2.4) * 1.6) * 0.55;
    const sheen = Math.max(0, 1 - Math.abs(((x + y * 1.4) % 64) - 32) / 6) * 0.03;
    put(cv, x, y, c[0] + 110 * glow + 255 * sheen, c[1] + 60 * glow + 255 * sheen, c[2] + 170 * glow + 255 * sheen, 1);
  }
  // faint grid like the game board
  const step = Math.max(6, Math.round(cv.w / 24));
  for (let y = 0; y < cv.h; y++) for (let x = 0; x < cv.w; x++) if (x % step === 0 || y % step === 0) put(cv, x, y, 140, 150, 255, 0.06);
}

// TETR.IO-ish mino colours
const MINO = { z: '#ef4444', l: '#f59e0b', o: '#facc15', s: '#84cc16', i: '#22d3ee', j: '#4f6cf7', t: '#c026d3' };
function mino(cv, x0, y0, s, col, glow = true) {
  const [r, g, b] = hex(col);
  if (glow) for (let y = -3; y < s + 3; y++) for (let x = -3; x < s + 3; x++) {
    const d = Math.max(0, Math.max(-x, x - s + 1, -y, y - s + 1));
    if (d > 0) put(cv, x0 + x, y0 + y, r, g, b, 0.12 / d);
  }
  for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
    const edge = Math.min(x, y, s - 1 - x, s - 1 - y);
    const hi = edge === 0 ? (x === 0 || y === 0 ? 0.35 : -0.35) : y < s * 0.45 ? 0.12 : 0;
    const k = 1 + hi;
    put(cv, x0 + x, y0 + y, r * k + (hi > 0 ? 255 * hi * 0.4 : 0), g * k + (hi > 0 ? 255 * hi * 0.4 : 0), b * k + (hi > 0 ? 255 * hi * 0.4 : 0), 1);
  }
}

// tiny 5x7 pixel font for the "UNOFFICIAL CLIENT FOR" line
const FONT = {
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'], C: ['01111', '10000', '10000', '10000', '10000', '10000', '01111'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'], F: ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
  I: ['111', '010', '010', '010', '010', '010', '111'], L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001'], O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'], T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  U: ['10001', '10001', '10001', '10001', '10001', '10001', '01110'], ' ': ['000', '000', '000', '000', '000', '000', '000'],
};
function textWidth(s, px) { return [...s].reduce((w, ch) => w + (FONT[ch][0].length + 1) * px, -px); }
function text(cv, s, x, y, px, rgb, a = 1) {
  for (const ch of s) {
    const g = FONT[ch];
    for (let r = 0; r < g.length; r++) for (let c = 0; c < g[r].length; c++) if (g[r][c] === '1')
      for (let yy = 0; yy < px; yy++) for (let xx = 0; xx < px; xx++) put(cv, x + c * px + xx, y + r * px + yy, ...rgb, a);
    x += (g[0].length + 1) * px;
  }
}

// ------------------------------------------------------------------ build
const wordmarkSrc = process.argv[2]
  ? fs.readFileSync(process.argv[2])
  : Buffer.from(await (await fetch('https://txt.osk.sh/branding/tetrio-logo.png')).arrayBuffer());
const wordmark = load(wordmarkSrc);
// the square icon (https://txt.osk.sh/branding/tetrio-color.png); optional 2nd argument
const iconSrc = load(process.argv[3] ? fs.readFileSync(process.argv[3]) : Buffer.from(await (await fetch('https://txt.osk.sh/branding/tetrio-color.png')).arrayBuffer()));
const logo = load(fs.readFileSync('gfx/logo.png')); // the TETR.3DS pixel logo (original art)

// banner 256x128
{
  const bn = canvas(256, 128);
  backdrop(bn);
  // a few falling minos in the corners
  [[8, 10, 'i'], [8, 18, 'i'], [8, 26, 'i'], [8, 34, 'i'], [232, 84, 'o'], [240, 84, 'o'], [232, 92, 'o'], [240, 92, 'o'], [16, 100, 's'], [24, 100, 's'], [8, 108, 's'], [16, 108, 's'], [232, 14, 't'], [240, 14, 't'], [248, 14, 't'], [240, 6, 't']]
    .forEach(([x, y, k]) => mino(bn, x, y, 8, MINO[k]));
  const lg = scale(logo, 210);
  blit(bn, lg, Math.round((256 - lg.w) / 2), 22);
  const line = 'UNOFFICIAL CLIENT FOR';
  const tw = textWidth(line, 1);
  text(bn, line, Math.round((256 - tw) / 2), 72, 1, [190, 200, 255], 0.95);
  const wm = scale(wordmark, 112);
  blit(bn, wm, Math.round((256 - wm.w) / 2), 84);
  save('meta/banner.png', bn);
}

// icon 48x48: the official TETR.IO square icon (unmodified, uniformly scaled) on the dark backdrop
{
  const ic = canvas(48, 48);
  backdrop(ic);
  const icon = scale(iconSrc, 42);
  blit(ic, icon, Math.round((48 - icon.w) / 2), Math.round((48 - icon.h) / 2));
  save('meta/icon.png', ic);
}
console.log('meta/icon.png + meta/banner.png written');
