/**
 * Tiny SVG rasterizer for TETR.IO's text CAPTCHA (svg-captcha output: filled <path>s for the
 * letters + stroked noise curves). Only filled paths are drawn (letters); noise lines are skipped.
 * Supports path commands M L H V C Q Z (absolute + relative).
 */
export interface Raster { w: number; h: number; px: Uint32Array /* 0 = transparent, else RGBA */ }

function parseColor(c: string): number {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(c.trim());
  if (!m) return 0x303030ff;
  let h = m[1];
  if (h.length === 3) h = h.split('').map((x) => x + x).join('');
  return ((parseInt(h, 16) << 8) | 0xff) >>> 0;
}

function flatten(d: string): [number, number][][] {
  const toks = d.match(/[a-zA-Z]|-?\d*\.?\d+(?:e-?\d+)?/g) ?? [];
  const polys: [number, number][][] = [];
  let cur: [number, number][] = [];
  let x = 0, y = 0, sx = 0, sy = 0, cmd = '';
  let i = 0;
  const num = () => parseFloat(toks[i++]);
  const isNum = () => i < toks.length && !/[a-zA-Z]/.test(toks[i]);
  while (i < toks.length) {
    if (/[a-zA-Z]/.test(toks[i])) cmd = toks[i++];
    const rel = cmd === cmd.toLowerCase();
    const C = cmd.toUpperCase();
    if (C === 'Z') { if (cur.length) { cur.push([sx, sy]); polys.push(cur); cur = []; } x = sx; y = sy; continue; }
    if (!isNum()) { i++; continue; }
    if (C === 'M') {
      if (cur.length) polys.push(cur);
      x = (rel ? x : 0) + num(); y = (rel ? y : 0) + num();
      sx = x; sy = y; cur = [[x, y]];
      cmd = rel ? 'l' : 'L';
    } else if (C === 'L') {
      x = (rel ? x : 0) + num(); y = (rel ? y : 0) + num(); cur.push([x, y]);
    } else if (C === 'H') {
      x = (rel ? x : 0) + num(); cur.push([x, y]);
    } else if (C === 'V') {
      y = (rel ? y : 0) + num(); cur.push([x, y]);
    } else if (C === 'C') {
      const ox = rel ? x : 0, oy = rel ? y : 0;
      const x1 = ox + num(), y1 = oy + num(), x2 = ox + num(), y2 = oy + num(), x3 = ox + num(), y3 = oy + num();
      for (let s = 1; s <= 10; s++) {
        const t = s / 10, u = 1 - t;
        cur.push([u * u * u * x + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x3, u * u * u * y + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y3]);
      }
      x = x3; y = y3;
    } else if (C === 'Q') {
      const ox = rel ? x : 0, oy = rel ? y : 0;
      const x1 = ox + num(), y1 = oy + num(), x2 = ox + num(), y2 = oy + num();
      for (let s = 1; s <= 8; s++) {
        const t = s / 8, u = 1 - t;
        cur.push([u * u * x + 2 * u * t * x1 + t * t * x2, u * u * y + 2 * u * t * y1 + t * t * y2]);
      }
      x = x2; y = y2;
    } else {
      i++; // unsupported command arg
    }
  }
  if (cur.length) polys.push(cur);
  return polys;
}

/** Even-odd scanline fill of all closed polygons into `r` with color `col`. */
function fill(r: Raster, polys: [number, number][][], col: number): void {
  for (let py = 0; py < r.h; py++) {
    const yc = py + 0.5;
    const xs: number[] = [];
    for (const poly of polys) {
      for (let k = 0; k < poly.length; k++) {
        const [x0, y0] = poly[k];
        const [x1, y1] = poly[(k + 1) % poly.length];
        if ((y0 <= yc && y1 > yc) || (y1 <= yc && y0 > yc)) xs.push(x0 + ((yc - y0) / (y1 - y0)) * (x1 - x0));
      }
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const a = Math.max(0, Math.ceil(xs[k] - 0.5)), b = Math.min(r.w - 1, Math.floor(xs[k + 1] - 0.5));
      for (let px = a; px <= b; px++) r.px[py * r.w + px] = col;
    }
  }
}

export function rasterizeSvg(svg: string): Raster {
  const wm = /width="(\d+)"/.exec(svg), hm = /height="(\d+)"/.exec(svg);
  const r: Raster = { w: wm ? +wm[1] : 150, h: hm ? +hm[1] : 50, px: new Uint32Array(0) };
  r.px = new Uint32Array(r.w * r.h);
  const re = /<path\b([^>]*)\/?>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(svg))) {
    const attrs = m[1];
    const d = /\bd="([^"]*)"/.exec(attrs)?.[1];
    const f = /\bfill="([^"]*)"/.exec(attrs)?.[1] ?? '#000';
    if (!d || f === 'none') continue; // skip noise strokes
    fill(r, flatten(d), parseColor(f));
  }
  return r;
}
