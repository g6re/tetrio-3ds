/**
 * Drawing helpers over the native citro2d bindings, with switchable UI THEMES (menu skins),
 * BLOCK SKINS (how a mino is drawn) and PALETTES (piece colors) — same split as Hobbu Stack.
 * Colors are 0xRRGGBBAA numbers.
 */
declare const N3DS: any;
import { tr } from './i18n';

export const TOP_W = 400;
export const BOT_W = 320;
export const SCR_H = 240;

/** sprite indices in romfs:/gfx/sprites.t3x (order of gfx/sprites.t3s) */
/** 5-7: official TETR.IO assets from https://txt.osk.sh/branding/ (unmodified, uniformly scaled) */
export const IMG = { bgTop: 0, bgBottom: 1, logo: 2, bubble: 3, sparkle: 4, wordmark: 5, wordmarkDark: 6, league: 7 } as const;

// ---------------------------------------------------------------------------
// color utils
// ---------------------------------------------------------------------------

export function withAlpha(c: number, a: number): number {
  return ((c & 0xffffff00) | (a & 0xff)) >>> 0;
}
// shade/tint are called for every mino every frame with a handful of colors and factors:
// memoize them (QuickJS on the ARM11 is slow at the per-channel math).
const shadeMemo = new Map<number, Map<number, number>>();
const tintMemo = new Map<number, Map<number, number>>();
function slot(store: Map<number, Map<number, number>>, f: number): Map<number, number> {
  let m = store.get(f);
  if (!m) { m = new Map(); store.set(f, m); }
  else if (m.size > 512) m.clear();
  return m;
}
export function shade(c: number, f: number): number {
  const m = slot(shadeMemo, f);
  const hit = m.get(c);
  if (hit !== undefined) return hit;
  const r = Math.min(255, Math.round(((c >>> 24) & 0xff) * f));
  const g = Math.min(255, Math.round(((c >>> 16) & 0xff) * f));
  const b = Math.min(255, Math.round(((c >>> 8) & 0xff) * f));
  const v = ((r << 24) | (g << 16) | (b << 8) | (c & 0xff)) >>> 0;
  m.set(c, v);
  return v;
}
/** mix toward white */
export function tint(c: number, t: number): number {
  const m = slot(tintMemo, t);
  const hit = m.get(c);
  if (hit !== undefined) return hit;
  const r = Math.round(((c >>> 24) & 0xff) + (255 - ((c >>> 24) & 0xff)) * t);
  const g = Math.round(((c >>> 16) & 0xff) + (255 - ((c >>> 16) & 0xff)) * t);
  const b = Math.round(((c >>> 8) & 0xff) + (255 - ((c >>> 8) & 0xff)) * t);
  const v = ((r << 24) | (g << 16) | (b << 8) | (c & 0xff)) >>> 0;
  m.set(c, v);
  return v;
}

// ---------------------------------------------------------------------------
// UI themes
// ---------------------------------------------------------------------------

export type Particles = 'bubbles' | 'stars' | 'snow' | 'petals' | 'none';

export interface Theme {
  id: string;
  name: string;
  desc: string;
  /** background: 'image' uses the generated aero textures */
  sky: 'image' | 'grad' | 'solid';
  skyTop: number;
  skyBot: number;
  /** faint horizontal stripes (Wii) */
  stripes: boolean;
  particles: Particles;
  /** pixel-art logo sprite on the title screen */
  logo: boolean;
  radius: number;
  /** glossy highlights on panels/buttons */
  glossy: boolean;
  shadow: boolean;
  glassTop: number; glassBot: number; glassRim: number;
  frostTop: number; frostBot: number; frostRim: number;
  headerTop: number; headerBot: number; headerLine: number;
  /** text on glass panels / on frosted (light) buttons */
  text: number; dim: number; faint: number; ink: number; inkDim: number;
  boardRim: number; boardBg: number; grid: number;
  /** replace every accent color with this (single-hue themes) */
  mono?: number;
  /** colored stripe on the left of menu rows */
  rowStripe?: boolean;
  /** faint geometric grid on the background */
  bgGrid?: boolean;
  accent: number;
}

const AERO: Theme = {
  id: 'aero', name: 'Aero', desc: 'Frutiger Aero: sky, bubbles, glass and gloss',
  sky: 'image', skyTop: 0x1478d4ff, skyBot: 0xa9e2ffff, stripes: false, particles: 'bubbles', logo: true,
  radius: 1, glossy: true, shadow: true,
  glassTop: 0x2a86d6b8, glassBot: 0x0a3c78d8, glassRim: 0xffffffb0,
  frostTop: 0xffffffe6, frostBot: 0xdcefffd8, frostRim: 0xffffffd0,
  headerTop: 0xffffff70, headerBot: 0xffffff28, headerLine: 0xffffffc0,
  text: 0xffffffff, dim: 0xd4ecffff, faint: 0x8fb5dcff, ink: 0x0b3360ff, inkDim: 0x4a6f96ff,
  boardRim: 0xffffffe0, boardBg: 0x08224ae8, grid: 0xffffff14, accent: 0x2bb8ffff,
};

/** Default theme: dark, flat, geometric with bold colored section cards (original design). */
const DARK: Theme = {
  ...AERO, id: 'dark', name: 'Dark', desc: 'dark, flat and geometric, with colored section cards',
  sky: 'grad', skyTop: 0x0b0a16ff, skyBot: 0x17132cff, stripes: false, particles: 'none', logo: true,
  radius: 1, glossy: false, shadow: false, rowStripe: true, bgGrid: true,
  glassTop: 0x1c1834f0, glassBot: 0x15122af0, glassRim: 0x3a3360ff,
  frostTop: 0x221d3dff, frostBot: 0x1b1733ff, frostRim: 0x342d58ff,
  headerTop: 0x0a0914f8, headerBot: 0x0a0914f8, headerLine: 0xffffff30,
  text: 0xffffffff, dim: 0xb4acd8ff, faint: 0x6a6390ff, ink: 0xffffffff, inkDim: 0xb4acd8ff,
  boardRim: 0x4a4180ff, boardBg: 0x07060fe8, grid: 0xffffff0e, accent: 0xf0a030ff,
};

export const THEMES: Theme[] = [
  DARK,
  AERO,
  {
    ...AERO, id: 'basic', name: 'Basic', desc: 'The simplest: black, flat, no effects (fastest)',
    sky: 'solid', skyTop: 0x000000ff, skyBot: 0x000000ff, particles: 'none', logo: false,
    radius: 0, glossy: false, shadow: false,
    glassTop: 0x1a1a1aff, glassBot: 0x1a1a1aff, glassRim: 0x5a5a5aff,
    frostTop: 0x2a2a2aff, frostBot: 0x2a2a2aff, frostRim: 0x5a5a5aff,
    headerTop: 0x1a1a1aff, headerBot: 0x1a1a1aff, headerLine: 0xffffffff,
    text: 0xffffffff, dim: 0xbbbbbbff, faint: 0x777777ff, ink: 0xffffffff, inkDim: 0xbbbbbbff,
    boardRim: 0x8a8a8aff, boardBg: 0x000000ff, grid: 0xffffff10, accent: 0xffffffff, mono: 0x4a4a4aff,
  },
  {
    ...AERO, id: 'speed', name: 'Speed', desc: 'TETR.IO-dark and completely flat: no images, gradients or effects (least lag)',
    sky: 'solid', skyTop: 0x0d0b1cff, skyBot: 0x0d0b1cff, stripes: false, particles: 'none', logo: false, bgGrid: false, rowStripe: false,
    radius: 0, glossy: false, shadow: false,
    glassTop: 0x1b1733ff, glassBot: 0x1b1733ff, glassRim: 0x2f2852ff,
    frostTop: 0x221d3dff, frostBot: 0x221d3dff, frostRim: 0x2f2852ff,
    headerTop: 0x0a0914ff, headerBot: 0x0a0914ff, headerLine: 0x6b5cffff,
    text: 0xffffffff, dim: 0xb4acd8ff, faint: 0x6a6390ff, ink: 0xffffffff, inkDim: 0xb4acd8ff,
    boardRim: 0x3a3360ff, boardBg: 0x05040cff, grid: 0xffffff0c, accent: 0x8f7dffff, mono: 0x3a3360ff,
  },
  {
    ...AERO, id: 'wii', name: 'Wii', desc: 'White channel with soft stripes and pearl-grey buttons',
    sky: 'grad', skyTop: 0xffffffff, skyBot: 0xe3eaf0ff, stripes: true, particles: 'none', logo: true,
    glassTop: 0xf4f7faf0, glassBot: 0xdfe6edf0, glassRim: 0xb5c3d0ff,
    frostTop: 0xffffffff, frostBot: 0xeef2f6ff, frostRim: 0xc4ced8ff,
    headerTop: 0xffffffff, headerBot: 0xe9eef3ff, headerLine: 0x34b9ecff,
    text: 0x3c4650ff, dim: 0x7a8794ff, faint: 0xa9b4bfff, ink: 0x3c4650ff, inkDim: 0x8a96a2ff,
    boardRim: 0x34b9ecff, boardBg: 0x26303cf0, grid: 0xffffff12, accent: 0x34b9ecff, shadow: false,
  },
  {
    ...AERO, id: 'night', name: 'Night', desc: 'Night Aero: deep blue sky and stars',
    sky: 'grad', skyTop: 0x050a24ff, skyBot: 0x23367aff, particles: 'stars', logo: true,
    glassTop: 0x3b3f9ab0, glassBot: 0x161a52d8, glassRim: 0xb9c2ffa0,
    frostTop: 0x2c3170e8, frostBot: 0x1a1d4ce8, frostRim: 0x8f9cffb0,
    headerTop: 0xffffff30, headerBot: 0xffffff08, headerLine: 0xb9c2ffc0,
    text: 0xffffffff, dim: 0xc9d0ffff, faint: 0x7d86c4ff, ink: 0xffffffff, inkDim: 0xb9c0f0ff,
    boardRim: 0xb9c2ffc0, boardBg: 0x05081ef0, accent: 0x8f7dffff,
  },
  {
    ...AERO, id: 'handheld', name: 'Handheld', desc: 'Four shades of green, pocket-console style',
    sky: 'solid', skyTop: 0x9bbc0fff, skyBot: 0x9bbc0fff, particles: 'none', logo: false,
    radius: 0, glossy: false, shadow: false,
    glassTop: 0x8bac0fff, glassBot: 0x8bac0fff, glassRim: 0x0f380fff,
    frostTop: 0x8bac0fff, frostBot: 0x8bac0fff, frostRim: 0x306230ff,
    headerTop: 0x306230ff, headerBot: 0x306230ff, headerLine: 0x0f380fff,
    text: 0x0f380fff, dim: 0x306230ff, faint: 0x306230ff, ink: 0x0f380fff, inkDim: 0x306230ff,
    boardRim: 0x0f380fff, boardBg: 0xc4d97aff, grid: 0x0f380f18, accent: 0x306230ff, mono: 0x306230ff,
  },
  {
    ...AERO, id: 'sunset', name: 'Sunset', desc: 'Pink and orange gradient with falling petals',
    sky: 'grad', skyTop: 0xff8a5cff, skyBot: 0xffd0e0ff, particles: 'petals', logo: true,
    glassTop: 0xc2427ab0, glassBot: 0x7a1f52d8, glassRim: 0xffe0ecc0,
    frostTop: 0xfff4f7ee, frostBot: 0xffdde8e6, frostRim: 0xffffffd0,
    headerTop: 0xffffff60, headerBot: 0xffffff20, headerLine: 0xffffffc0,
    text: 0xffffffff, dim: 0xffe0ecff, faint: 0xe8a6c0ff, ink: 0x6a1d45ff, inkDim: 0xa65a80ff,
    boardRim: 0xffe0ecf0, boardBg: 0x2a0a22e8, accent: 0xff5f9eff,
  },
];

export let T: Theme = AERO;

/** Shared color names used by screens; refreshed by applyTheme(). */
export const COL = {
  bg: 0, bg2: 0, panel: 0, panelHi: 0, border: 0,
  text: 0, ink: 0, inkDim: 0, dim: 0, faint: 0,
  accent: 0x2bb8ffff, accent2: 0x8ee85aff, good: 0x7be35aff, bad: 0xff5a6aff, warn: 0xffcf3bff,
  league: 0xc77dffff, solo: 0x3fdcffff, config: 0xb9d4eeff,
  grid: 0, boardBg: 0, ghost: 0xffffff40, black: 0x000000ff, white: 0xffffffff,
};

export function applyTheme(id: string): void {
  T = THEMES.find((t) => t.id === id) ?? DARK;
  Object.assign(COL, {
    bg: T.skyTop, bg2: T.skyBot, panel: T.glassBot, panelHi: T.glassTop, border: T.glassRim,
    text: T.text, ink: T.ink, inkDim: T.inkDim, dim: T.dim, faint: T.faint,
    grid: T.grid, boardBg: T.boardBg,
  });
}
applyTheme('dark');

/** accent color for the active theme (single-hue themes override every accent) */
export function acc(c: number): number { return T.mono ?? c; }

// ---------------------------------------------------------------------------
// piece palettes + block skins
// ---------------------------------------------------------------------------

export interface Palette { id: string; name: string; c: Record<string, number> }
const pal = (id: string, name: string, i: number, o: number, t: number, s: number, z: number, l: number, j: number, g: number): Palette =>
  ({ id, name, c: { i, o, t, s, z, l, j, g, gb: g } });

export const PALETTES: Palette[] = [
  pal('guideline', 'Guideline', 0x33d6ffff, 0xffd93bff, 0xc35cffff, 0x7ee04aff, 0xff4d5eff, 0xff9a2eff, 0x4f7dffff, 0x9aa8b8ff),
  pal('pastel', 'Pastel', 0x8fdceaff, 0xf4e391ff, 0xd2a6eeff, 0xa9e39aff, 0xf39ca6ff, 0xf6bf8eff, 0x9fb2f2ff, 0xa3a8b3ff),
  pal('neon', 'Neon', 0x00e5ffff, 0xffe600ff, 0xd000ffff, 0x39ff14ff, 0xff1f4bff, 0xff8a00ff, 0x2f6bffff, 0x68707eff),
  pal('ocean', 'Ocean', 0x5fe1e8ff, 0x9fe7f5ff, 0x5a62e8ff, 0x2fc4a3ff, 0x1b4f9cff, 0x3aa0c8ff, 0x2a6fdbff, 0x6f8199ff),
  pal('sunset', 'Sunset', 0xffb36bff, 0xffd36bff, 0x8f3fb5ff, 0xff9a8aff, 0xe63950ff, 0xff7a3dff, 0xc2427aff, 0x8a7380ff),
  pal('handheld', 'Handheld', 0x9bbc0fff, 0xc4d97aff, 0x4c7a2aff, 0x6f9a1cff, 0x0f380fff, 0x8bac0fff, 0x306230ff, 0x56703aff),
  pal('mono', 'Monochrome', 0xf2f2f2ff, 0xe2e2e2ff, 0xd6d6d6ff, 0xb0b0b0ff, 0x808080ff, 0xc4c4c4ff, 0x9a9a9aff, 0x5a5a5aff),
];

export const PIECE_COL: Record<string, number> = { ...PALETTES[0].c };
/** bumps whenever block colours or skin change (lets screens drop cached drawings) */
export let PALETTE_GEN = 0;

export function applyPalette(id: string): void {
  PALETTE_GEN++;
  Object.assign(PIECE_COL, (PALETTES.find((p) => p.id === id) ?? PALETTES[0]).c);
}

export type BlockSkin = 'candy' | 'flat' | 'classic' | 'bevel' | 'glass' | 'neon' | 'retro' | 'minimal' | 'outline';
export const BLOCK_SKINS: { id: BlockSkin; name: string; desc: string }[] = [
  { id: 'candy', name: 'Candy', desc: 'shiny and rounded, Aero style' },
  { id: 'flat', name: 'Flat', desc: 'solid color: pieces look like one block (jstris style)' },
  { id: 'classic', name: 'Classic', desc: 'solid with a thin light and shadow edge' },
  { id: 'bevel', name: 'Bevel', desc: 'thick 3D bevel, guideline style' },
  { id: 'glass', name: 'Glass', desc: 'translucent with a reflection' },
  { id: 'neon', name: 'Neon', desc: 'dark center and a glowing edge' },
  { id: 'retro', name: 'Retro 8-bit', desc: 'classic console block with an inner square' },
  { id: 'minimal', name: 'Minimal', desc: 'spaced squares, no details' },
  { id: 'outline', name: 'Outline', desc: 'only the edge, hollow inside' },
];
let SKIN: BlockSkin = 'candy';
export function applyBlockSkin(id: string): void {
  PALETTE_GEN++;
  SKIN = (BLOCK_SKINS.find((s) => s.id === id)?.id ?? 'candy') as BlockSkin;
}

// ---------------------------------------------------------------------------
// primitives
// ---------------------------------------------------------------------------

export function screen(n: 0 | 1): void { N3DS.screen(n); }
export function clear(n: 0 | 1, c: number): void { N3DS.clear(n, c); }
export function rect(x: number, y: number, w: number, h: number, c: number): void { N3DS.rect(x, y, w, h, c); }
export function rectv(x: number, y: number, w: number, h: number, top: number, bot: number): void { N3DS.rectv(x, y, w, h, top, bot); }
export function circle(x: number, y: number, r: number, c: number): void { N3DS.circle(x, y, r, c); }
/** low detail: flat panels, no text shadows (set from the video settings; on by default on old 3DS/2DS) */
export let LITE = false;
export function setLite(v: boolean): void { LITE = v; }
/** apply the 'Low detail' setting: auto = on for the original 3DS/2DS (slower CPU) */
export function applyLowDetail(mode: string): void {
  setLite(mode === 'on' || (mode !== 'off' && !N3DS.isNew3DS));
}

export function roundRect(x: number, y: number, w: number, h: number, r: number, top: number, bot = top): void {
  if (LITE) { rect(x, y, w, h, top); return; }
  N3DS.roundRect(x, y, w, h, T.radius ? r : 0, top, bot);
}
export function image(id: number, x: number, y: number, sx = 1, sy = sx, alpha = 1): void { N3DS.image(id, x, y, sx, sy, alpha); }
export function imageSize(id: number): [number, number] { return N3DS.imageSize(id); }

/** align: 0 left, 1 center, 2 right. size: 0.5 ~ 15px line. */
export function text(s: string, x: number, y: number, size = 0.5, c = COL.text, align = 0, maxw = 0): void {
  N3DS.text(tr(s), x, y, size, c, align, maxw);
}
/** draw user content (chat, usernames, room names) without translation */
export function textRaw(s: string, x: number, y: number, size = 0.5, c = COL.text, align = 0, maxw = 0): void {
  N3DS.text(s, x, y, size, c, align, maxw);
}
/** text with a soft drop shadow (only on themes that use it) */
export function textS(s: string, x: number, y: number, size = 0.5, c = COL.text, align = 0, maxw = 0): void {
  if (LITE) { text(s, x, y, size, c, align, maxw); return; }
  s = tr(s);
  if (T.shadow) N3DS.text(s, x + 1, y + 1, size, 0x00204a70, align, maxw);
  N3DS.text(s, x, y, size, c, align, maxw);
}
export function textWidth(s: string, size = 0.5): number { return N3DS.textWidth(tr(s), size); }
export function lineH(size: number): number { return Math.round(30 * size); }

/** Themed glass panel (translucent, rim, top sheen). Custom top/bot keep the theme alpha style. */
export function glass(x: number, y: number, w: number, h: number, r = 8, top = T.glassTop, bot = T.glassBot): void {
  if (LITE) { rect(x, y, w, h, top); return; }
  if (T.id !== 'aero' && top !== T.glassTop) { top = T.glassTop; bot = T.glassBot; }
  roundRect(x - 1, y - 1, w + 2, h + 2, r + 1, T.glassRim, T.glossy ? withAlpha(T.glassRim, 0x50) : T.glassRim);
  roundRect(x, y, w, h, r, top, bot);
  if (T.glossy) roundRect(x + 2, y + 2, w - 4, Math.max(4, Math.min(h * 0.45, 26)), Math.max(2, r - 2), 0xffffff48, 0xffffff06);
}

/** Frosted light panel (Wii style menu rows) */
export function frost(x: number, y: number, w: number, h: number, r = 8): void {
  roundRect(x - 1, y - 1, w + 2, h + 2, r + 1, T.frostRim, T.glossy ? 0x9fd4ffb0 : T.frostRim);
  roundRect(x, y, w, h, r, T.frostTop, T.frostBot);
  if (T.glossy) roundRect(x + 2, y + 2, w - 4, Math.max(4, h * 0.42), Math.max(2, r - 2), 0xffffff90, 0xffffff10);
}

/** Highlighted button / selected row. Glossy pill on Aero-like themes, flat block otherwise. */
export function gloss(x: number, y: number, w: number, h: number, col = COL.accent, pressed = false, r = Math.min(14, h / 2)): void {
  col = acc(col);
  const base = pressed ? shade(col, 0.8) : col;
  if (!T.glossy) {
    rect(x - 1, y - 1, w + 2, h + 2, T.id === 'basic' ? 0xffffffff : T.glassRim);
    rect(x, y, w, h, base);
    return;
  }
  roundRect(x - 1, y - 1, w + 2, h + 2, r + 1, 0xffffffd0, shade(col, 0.55));
  roundRect(x, y, w, h, r, tint(base, 0.25), shade(base, 0.72));
  roundRect(x + 3, y + 2, w - 6, Math.max(3, h * 0.46), Math.max(2, r - 3), 0xffffffb0, 0xffffff18);
  roundRect(x + 6, y + h - Math.max(3, h * 0.28), w - 12, Math.max(2, h * 0.22), Math.max(1, r - 5), withAlpha(tint(col, 0.6), 0x00), withAlpha(tint(col, 0.6), 0x80));
}

/** text color to use on top of gloss(col) */
export function onGloss(): number {
  if (T.id === 'handheld') return 0xc4d97aff;
  return 0xffffffff;
}

/** compat: generic panel */
export function frame(x: number, y: number, w: number, h: number, fill?: number, border?: number): void {
  void fill; void border;
  glass(x, y, w, h, 7);
}

/** Shrink text with an ellipsis to fit maxw. */
/** fit() for user content (no translation) */
export function fitRaw(s: string, maxw: number, size = 0.5): string {
  if (N3DS.textWidth(s, size) <= maxw) return s;
  let lo = 0, hi = s.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (N3DS.textWidth(s.slice(0, mid) + "…", size) <= maxw) lo = mid; else hi = mid - 1;
  }
  return s.slice(0, lo) + "…";
}

export function fit(s: string, maxw: number, size = 0.5): string {
  s = tr(s);
  if (textWidth(s, size) <= maxw) return s;
  let lo = 0, hi = s.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (textWidth(s.slice(0, mid) + '…', size) <= maxw) lo = mid; else hi = mid - 1;
  }
  return s.slice(0, lo) + '…';
}

// ---------------------------------------------------------------------------
// animated backgrounds
// ---------------------------------------------------------------------------

interface Particle { x: number; y: number; s: number; v: number; ph: number }
function makeParticles(w: number, n: number): Particle[] {
  return Array.from({ length: n }, () => ({ x: Math.random() * w, y: Math.random() * SCR_H, s: 0.25 + Math.random() * 0.6, v: 6 + Math.random() * 14, ph: Math.random() * 6 }));
}
const parts: [Particle[], Particle[]] = [makeParticles(TOP_W, 14), makeParticles(BOT_W, 10)];
let lastT = 0;

export function drawSky(scr: 0 | 1, calm = false): void {
  const w = scr === 0 ? TOP_W : BOT_W;
  clear(scr, T.skyTop);
  if (T.sky === 'image') image(scr === 0 ? IMG.bgTop : IMG.bgBottom, 0, 0);
  else if (T.sky === 'grad') rectv(0, 0, w, SCR_H, T.skyTop, T.skyBot);
  if (T.stripes) for (let y = 0; y < SCR_H; y += 4) rect(0, y, w, 2, 0x00000008);
  if (T.bgGrid) {
    for (let x = 0; x < w; x += 24) rect(x, 0, 1, SCR_H, 0xffffff07);
    for (let y = 0; y < SCR_H; y += 24) rect(0, y, w, 1, 0xffffff07);
  }
  if (T.particles === 'none') return;

  const now = N3DS.now();
  const dt = lastT ? Math.min(0.1, (now - lastT) / 1000) : 0;
  if (scr === 0) lastT = now;
  const ps = parts[scr];
  const k = calm ? 0.4 : 1;
  switch (T.particles) {
    case 'bubbles':
      for (let i = 0; i < 9 && i < ps.length; i++) {
        const b = ps[i];
        b.y -= b.v * dt * k;
        if (b.y < -30) { b.y = SCR_H + 10; b.x = Math.random() * w; }
        image(IMG.bubble, b.x + Math.sin(now / 900 + b.ph) * 6, b.y, b.s, b.s, calm ? 0.35 : 0.7);
      }
      {
        const s = Math.floor(now / 1500) % 7;
        image(IMG.sparkle, ((s * 97) % (w - 20)) + 4, ((s * 53) % 120) + 10, 1, 1, Math.sin(((now % 1500) / 1500) * Math.PI) * 0.9);
      }
      break;
    case 'stars':
      for (const p of ps) {
        const a = Math.round(120 + 135 * Math.abs(Math.sin(now / 700 + p.ph * 3)));
        const sz = p.s > 0.6 ? 2 : 1;
        rect(Math.floor(p.x), Math.floor(p.y * 0.8), sz, sz, withAlpha(0xffffffff, a));
      }
      break;
    case 'snow':
    case 'petals':
      for (const p of ps) {
        p.y += p.v * dt * 0.8 * k;
        if (p.y > SCR_H + 6) { p.y = -6; p.x = Math.random() * w; }
        const x = p.x + Math.sin(now / 800 + p.ph) * 10;
        if (T.particles === 'snow') roundRect(x, p.y, 3, 3, 1.5, 0xffffffd0);
        else roundRect(x, p.y, 5, 3, 1.5, 0xffffffb0, 0xffb6cfb0);
      }
      break;
  }
}

// ---------------------------------------------------------------------------
// batched rects (boards) + block skins
// ---------------------------------------------------------------------------

export class RectBatch {
  private buf = new Int32Array(5 * 2048);
  private n = 0;
  /** recording target while building a cell template */
  private rec: number[] | null = null;
  /** templates: "skin:size" -> color -> [dx,dy,w,h,rgba]* */
  private tpl = new Map<string, Map<number, Int32Array>>();
  private lastKey = '';
  private lastMap: Map<number, Int32Array> | null = null;

  push(x: number, y: number, w: number, h: number, c: number): void {
    if (this.rec) { this.rec.push(x, y, w, h, c | 0); return; }
    if (this.n >= 2048) this.flush();
    const o = this.n * 5;
    this.buf[o] = x; this.buf[o + 1] = y; this.buf[o + 2] = w; this.buf[o + 3] = h; this.buf[o + 4] = c | 0;
    this.n++;
  }
  /**
   * One mino in the active block skin. The rects for each (skin, size, color) are built once by
   * drawCell() and cached; drawing is then a copy with an offset (the board draws ~200 per frame).
   */
  cell(x: number, y: number, s: number, c: number, skin: BlockSkin = SKIN): void {
    const key = skin + ':' + s;
    let m = this.lastMap;
    if (key !== this.lastKey || !m) {
      m = this.tpl.get(key) ?? null;
      if (!m) { m = new Map(); this.tpl.set(key, m); }
      this.lastKey = key; this.lastMap = m;
    }
    let t = m.get(c);
    if (!t) {
      this.rec = [];
      this.drawCell(0, 0, s, c, skin);
      t = Int32Array.from(this.rec);
      this.rec = null;
      if (m.size > 256) m.clear();
      m.set(c, t);
    }
    if (this.recCells) { for (let i = 0; i < t.length; i += 5) this.recCells.push(t[i] + x, t[i + 1] + y, t[i + 2], t[i + 3], t[i + 4]); return; }
    const k = t.length / 5;
    if (this.n + k > 2048) this.flush();
    const buf = this.buf;
    let o = this.n * 5;
    for (let i = 0; i < t.length; i += 5, o += 5) {
      buf[o] = t[i] + x; buf[o + 1] = t[i + 1] + y; buf[o + 2] = t[i + 2]; buf[o + 3] = t[i + 3]; buf[o + 4] = t[i + 4];
    }
    this.n += k;
  }

  private drawCell(x: number, y: number, s: number, c: number, skin: BlockSkin): void {
    const a = c & 0xff;
    const A = (col: number, f = 1) => withAlpha(col, Math.round(a * f));
    if (s <= 4) { this.push(x, y, s, s, c); return; }
    const b = Math.max(1, Math.round(s / 6));
    switch (skin) {
      case 'flat':
        this.push(x, y, s, s, c);
        break;
      case 'classic':
        this.push(x, y, s, s, A(shade(c, 0.7)));
        this.push(x, y, s - 1, s - 1, A(tint(c, 0.35)));
        this.push(x + 1, y + 1, s - 2, s - 2, c);
        break;
      case 'bevel':
        this.push(x, y, s, s, A(shade(c, 0.55)));                 // bottom/right
        this.push(x, y, s - b, s - b, A(tint(c, 0.45)));          // top/left light
        this.push(x + b, y + b, s - 2 * b, s - 2 * b, c);         // face
        break;
      case 'glass':
        this.push(x, y, s, s, A(shade(c, 0.6), 0.9));
        this.push(x + 1, y + 1, s - 2, s - 2, A(c, 0.55));
        this.push(x + 1, y + 1, s - 2, Math.max(1, Math.floor(s * 0.3)), A(0xffffffff, 0.35));
        this.push(x + 1, y + s - 3, s - 2, 2, A(tint(c, 0.4), 0.6));
        break;
      case 'neon':
        this.push(x, y, s, s, c);
        this.push(x + b, y + b, s - 2 * b, s - 2 * b, A(shade(c, 0.22)));
        this.push(x + b, y + b, s - 2 * b, 1, A(tint(c, 0.5), 0.7));
        break;
      case 'retro': {
        this.push(x, y, s, s, A(shade(c, 0.35)));
        this.push(x + 1, y + 1, s - 2, s - 2, c);
        const q = Math.round(s / 3.2);
        this.push(x + q, y + q, s - 2 * q, s - 2 * q, A(tint(c, 0.45)));
        this.push(x + 2, y + 2, Math.max(1, b), Math.max(1, b), A(0xffffffff));
        break;
      }
      case 'minimal': {
        const g = Math.max(1, Math.round(s / 10));
        this.push(x + g, y + g, s - 2 * g, s - 2 * g, c);
        break;
      }
      case 'outline':
        this.push(x, y, s, 1, c); this.push(x, y + s - 1, s, 1, c);
        this.push(x, y + 1, 1, s - 2, c); this.push(x + s - 1, y + 1, 1, s - 2, c);
        this.push(x + 1, y + 1, s - 2, s - 2, A(c, 0.12));
        break;
      case 'candy':
      default:
        this.push(x, y, s, s, A(shade(c, 0.6)));
        this.push(x + 1, y + 1, s - 2, s - 2, A(tint(c, 0.12)));
        this.push(x + 1, y + Math.ceil(s * 0.55), s - 2, Math.floor(s * 0.45) - 1, A(shade(c, 0.82)));
        this.push(x + 1, y + 1, s - 2, Math.max(1, Math.floor(s * 0.38)), withAlpha(0xffffff00, Math.round(a * 0.42)));
        this.push(x + 2, y + 2, Math.max(1, Math.floor(s / 4)), 1, A(0xffffffff));
    }
  }
  flush(): void {
    if (this.n) N3DS.rects(this.buf, this.n);
    this.n = 0;
  }

  /** while recording, cell() output goes to this list instead of the batch */
  private recCells: number[] | null = null;
  /** capture the rects that fn() draws with cell()/push() (to redraw them later with drawRecorded) */
  record(fn: () => void): Int32Array {
    this.recCells = [];
    const prev = this.rec;
    this.rec = this.recCells;
    try { fn(); } finally { this.rec = prev; }
    const out = Int32Array.from(this.recCells);
    this.recCells = null;
    return out;
  }
  /** draw a recorded rect list (keeps order with what was batched before) */
  drawRecorded(r: Int32Array): void {
    this.flush();
    if (r.length) N3DS.rects(r, r.length / 5);
  }
}
export const batch = new RectBatch();
