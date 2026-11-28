/** Screen stack, menus (D-pad + touch), toasts and the shared header/footer chrome. */
import { COL, BOT_W, TOP_W, SCR_H, screen, rect, text, textS, fit, textWidth, glass, frost, gloss, drawSky, roundRect, withAlpha, T, onGloss, acc, textRaw } from './gfx';
import { config } from './config';
import { Input } from './input';

declare const N3DS: any;

export interface Screen {
  name: string;
  /** called when the screen becomes top-most (also after a pop back to it) */
  onShow?(): void;
  onHide?(): void;
  /** called when removed from the stack */
  onDestroy?(): void;
  update(inp: Input, dtMs: number): void;
  drawTop(): void;
  drawBottom(): void;
  /**
   * Redraw the bottom screen only every N frames (it keeps showing the last image in between).
   * For screens whose bottom changes slowly, e.g. the stats panel during a game.
   */
  bottomEvery?(): number;
}

interface Toast { msg: string; color: number; until: number }

export class App {
  stack: Screen[] = [];
  private toasts: Toast[] = [];
  /** text shown in the top-right of the header (connection status) */
  status = '';
  statusColor = COL.dim;

  get top(): Screen | undefined { return this.stack[this.stack.length - 1]; }

  push(s: Screen): void {
    console.log(`push ${s.name}`);
    this.top?.onHide?.();
    this.stack.push(s);
    s.onShow?.();
  }
  pop(): void {
    const s = this.stack.pop();
    console.log(`pop ${s?.name}`);
    s?.onHide?.();
    s?.onDestroy?.();
    this.top?.onShow?.();
  }
  /** pop screens until `s` is on top */
  popTo(s: Screen): void {
    while (this.stack.length && this.top !== s) this.pop();
  }
  replace(s: Screen): void {
    const old = this.stack.pop();
    old?.onHide?.();
    old?.onDestroy?.();
    this.stack.push(s);
    s.onShow?.();
  }
  reset(s: Screen): void {
    while (this.stack.length) this.pop();
    this.push(s);
  }

  toast(msg: string, color = COL.text, ms = 2600): void {
    this.toasts.push({ msg, color, until: N3DS.now() + ms });
    if (this.toasts.length > 4) this.toasts.shift();
  }

  /** per-frame timing (ms), logged every 2 s when profiling is on */
  prof = { n: 0, upd: 0, top: 0, bot: 0, gap: 0, last: 0, net: 0 };
  private fps = 0;
  private fpsN = 0;
  private fpsT = 0;
  profiling = false;
  private botSkip = 0;
  private lastBotScreen: Screen | null = null;

  frame(inp: Input, dt: number): void {
    const t0 = N3DS.now();
    const s = this.top;
    if (s) s.update(inp, dt);
    const cur = this.top;
    const t1 = N3DS.now();
    screen(0);
    if (cur) cur.drawTop();
    const t2 = N3DS.now();
    // the bottom screen is skipped on some frames when the screen allows it (touches, toasts,
    // screen changes and the FPS counter always redraw)
    const every = cur?.bottomEvery?.() ?? 1;
    this.botSkip++;
    const drawBot = every <= 1 || this.botSkip >= every || (cur ?? null) !== this.lastBotScreen || this.toasts.length > 0 || inp.touching || inp.released;
    if (drawBot) {
      this.botSkip = 0;
      this.lastBotScreen = cur ?? null;
      screen(1);
      if (cur) cur.drawBottom();
      this.drawToasts();
    }
    this.fpsN++;
    if (t0 - this.fpsT >= 1000) { this.fps = Math.round((this.fpsN * 1000) / (t0 - this.fpsT)); this.fpsN = 0; this.fpsT = t0; }
    if (drawBot && config.cfg.video.showFps) {
      rect(BOT_W - 34, SCR_H - 13, 34, 13, 0x000000b0);
      textRaw(`${this.fps} fps`, BOT_W - 2, SCR_H - 13, 0.36, this.fps >= 55 ? COL.good : this.fps >= 40 ? COL.warn : COL.bad, 2);
    }
    const t3 = N3DS.now();
    if (this.profiling) {
      const p = this.prof;
      p.n++; p.upd += t1 - t0; p.top += t2 - t1; p.bot += t3 - t2; p.gap += p.last ? t0 - p.last : 0;
      p.last = t0;
      if (p.n >= 120) {
        const f = (v: number) => (v / p.n).toFixed(2);
        console.log(`prof ${cur?.name}: net ${f(p.net)}ms update ${f(p.upd)}ms top ${f(p.top)}ms bottom ${f(p.bot)}ms frame-interval ${f(p.gap)}ms`);
        Object.assign(p, { n: 0, upd: 0, top: 0, bot: 0, gap: 0, net: 0 });
      }
    }
  }

  private drawToasts(): void {
    const now = N3DS.now();
    this.toasts = this.toasts.filter((t) => t.until > now);
    let y = SCR_H - 26;
    for (const t of [...this.toasts].reverse()) {
      const w = Math.min(BOT_W - 16, textWidth(t.msg, 0.45) + 16);
      const x = (BOT_W - w) / 2;
      glass(x, y, w, 22, 11);
      roundRect(x + 6, y + 9, 5, 5, 2.5, t.color);
      text(fit(t.msg, w - 22, 0.45), BOT_W / 2 + 4, y + 3, 0.45, COL.text, 1);
      y -= 26;
    }
  }
}

export const app = new App();

// ---------------------------------------------------------------------------
// chrome
// ---------------------------------------------------------------------------

/** sky + (by default) a big glass card for content screens */
export function drawTopBg(panel = true): void {
  drawSky(0);
  if (panel) glass(8, 38, TOP_W - 16, SCR_H - 62, 12);
}
export function drawBotBg(): void { drawSky(1); }

/** Glass title bar on the top screen: title + status. */
export function drawHeader(title: string, color = COL.accent, sub = ''): void {
  roundRect(-10, -10, TOP_W + 20, 42, 12, T.headerTop, T.headerBot);
  rect(0, 31, TOP_W, 1, T.headerLine);
  roundRect(8, 9, 6, 14, 3, acc(color));
  textS(title, 20, 5, 0.62, T.text);
  const right = sub || app.status;
  if (right) {
    const w = Math.min(200, textWidth(right, 0.42) + 18);
    roundRect(TOP_W - w - 6, 6, w, 20, 10, T.glassTop, T.glassBot);
    text(fit(right, w - 12, 0.42), TOP_W - 6 - w / 2, 8, 0.42, sub ? COL.dim : app.statusColor, 1);
  }
}

export function drawHint(s: string, scr: 0 | 1 = 1): void {
  const w = scr === 0 ? TOP_W : BOT_W;
  roundRect(4, SCR_H - 20, w - 8, 17, 8, T.glassTop, T.glassBot);
  text(fit(s, w - 20, 0.4), w / 2, SCR_H - 19, 0.4, COL.dim, 1);
}

export function button(x: number, y: number, w: number, h: number, label: string, inp: Input | null, opts: { color?: number; active?: boolean; disabled?: boolean; size?: number } = {}): boolean {
  const pressed = !!inp && !opts.disabled && inp.touchIn(x, y, w, h);
  const col = opts.disabled ? 0x9fb4c8ff : opts.color ?? COL.accent;
  gloss(x, y + (pressed ? 1 : 0), w, h, col, pressed);
  const sz = opts.size ?? 0.5;
  textS(fit(label, w - 12, sz), x + w / 2, y + (h - 30 * sz) / 2 + (pressed ? 1 : 0), sz, opts.disabled ? 0xe8eef4ff : onGloss(), 1);
  return !!inp && !opts.disabled && inp.tapIn(x, y, w, h);
}

// ---------------------------------------------------------------------------
// menu
// ---------------------------------------------------------------------------

export interface MenuItem {
  label: string | (() => string);
  sub?: string | (() => string);
  /** right-aligned value text */
  value?: () => string;
  color?: number;
  disabled?: () => boolean;
  action?: () => void;
  /** left/right adjust: dir -1/+1, big = L/R shoulder */
  adjust?: (dir: -1 | 1, big: boolean) => void;
  /** a non-selectable section header */
  header?: boolean;
}

export interface MenuOpts {
  title: string;
  color?: number;
  items: MenuItem[] | (() => MenuItem[]);
  onBack?: () => void;
  /** extra top-screen content below the header (receives selected item) */
  drawTopExtra?: (sel: MenuItem | undefined) => void;
  hint?: string;
  /** called every frame (e.g. to handle extra buttons) */
  onUpdate?: (inp: Input, sel: MenuItem | undefined) => void;
  rowH?: number;
}

const resolve = <T>(v: T | (() => T)): T => (typeof v === 'function' ? (v as () => T)() : v);

export class Menu implements Screen {
  name: string;
  sel = 0;
  scroll = 0;
  constructor(public opts: MenuOpts) {
    this.name = opts.title;
    this.fixSel(1);
  }

  get items(): MenuItem[] { return resolve(this.opts.items); }
  get rowH(): number { return this.opts.rowH ?? 34; }

  private selectable(i: number): boolean {
    const it = this.items[i];
    return !!it && !it.header;
  }

  private fixSel(dir: 1 | -1): void {
    const n = this.items.length;
    if (!n) return;
    this.sel = Math.max(0, Math.min(n - 1, this.sel));
    for (let k = 0; k < n && !this.selectable(this.sel); k++) this.sel = (this.sel + dir + n) % n;
  }

  update(inp: Input): void {
    const items = this.items;
    const n = items.length;
    if (inp.nav('up')) { this.sel = (this.sel - 1 + n) % n; this.fixSel(-1); }
    if (inp.nav('down')) { this.sel = (this.sel + 1) % n; this.fixSel(1); }
    const cur = items[this.sel];
    const disabled = cur?.disabled?.() ?? false;
    if (cur?.adjust && !disabled) {
      if (inp.nav('left')) cur.adjust(-1, false);
      if (inp.nav('right')) cur.adjust(1, false);
      if (inp.navL()) cur.adjust(-1, true);
      if (inp.navR()) cur.adjust(1, true);
    }
    if (inp.pressed('A') && cur && !disabled) cur.action?.();
    if (inp.pressed('B')) this.opts.onBack?.();

    // touch rows
    const visible = this.visibleRows();
    const listY = 8;
    if (inp.released) {
      for (let r = 0; r < visible; r++) {
        const i = this.scroll + r;
        if (i >= n) break;
        const y = listY + r * this.rowH;
        if (inp.tapIn(6, y, BOT_W - 12, this.rowH - 4) && this.selectable(i)) {
          const it = items[i];
          if (it.disabled?.()) break;
          if (this.sel === i || !it.adjust) {
            this.sel = i;
            if (it.adjust && !it.action) {
              // tap left/right half to adjust
              it.adjust(inp.tx < BOT_W / 2 ? -1 : 1, false);
            } else it.action?.();
          } else this.sel = i;
          break;
        }
      }
    }
    // keep selection visible
    if (this.sel < this.scroll) this.scroll = this.sel;
    if (this.sel >= this.scroll + visible) this.scroll = this.sel - visible + 1;
    if (this.scroll > 0 && this.sel === this.firstSelectable()) this.scroll = 0;
    this.opts.onUpdate?.(inp, items[this.sel]);
  }

  private firstSelectable(): number {
    const items = this.items;
    for (let i = 0; i < items.length; i++) if (!items[i].header) return i;
    return 0;
  }

  private visibleRows(): number { return Math.floor((SCR_H - 26) / this.rowH); }

  drawTop(): void {
    drawTopBg(false);
    const color = this.opts.color ?? COL.accent;
    drawHeader(this.opts.title, color);
    const cur = this.items[this.sel];
    if (this.opts.drawTopExtra) this.opts.drawTopExtra(cur);
    else if (cur) {
      glass(16, 46, TOP_W - 32, 112, 14);
      roundRect(28, 60, 8, 26, 4, acc(cur.color ?? color), withAlpha(acc(cur.color ?? color), 0x90));
      textS(resolve(cur.label), 44, 58, 0.9, COL.text);
      const sub = cur.sub ? resolve(cur.sub) : '';
      if (sub) text(sub, 30, 98, 0.48, COL.dim, 0, TOP_W - 64);
    }
    drawHint(this.opts.hint ?? 'A select   B back   D-Pad move', 0);
  }

  drawBottom(): void {
    drawBotBg();
    const items = this.items;
    const visible = this.visibleRows();
    const rh = this.rowH;
    for (let r = 0; r < visible; r++) {
      const i = this.scroll + r;
      if (i >= items.length) break;
      const it = items[i];
      const y = 8 + r * rh;
      if (it.header) {
        textS(resolve(it.label), 12, y + rh - 22, 0.45, COL.text);
        rect(12, y + rh - 6, BOT_W - 24, 1, T.glassRim);
        continue;
      }
      const sel = i === this.sel;
      const dis = it.disabled?.() ?? false;
      const col = it.color ?? this.opts.color ?? COL.accent;
      const bx = 8, bw = BOT_W - 16, bh = rh - 5;
      const pressed = !!curInput && curInput.touchIn(bx, y, bw, bh) && !dis;
      if (sel && !dis) gloss(bx, y + (pressed ? 1 : 0), bw, bh, col, pressed, bh / 2);
      else frost(bx, y, bw, bh, bh / 2);
      // colored orb on the left (Wii channel dot)
      roundRect(bx + 8, y + bh / 2 - 5, 10, 10, 5, dis ? COL.faint : sel ? onGloss() : acc(col), dis ? COL.faint : sel ? onGloss() : withAlpha(acc(col), 0xc0));
      roundRect(bx + 10, y + bh / 2 - 4, 5, 3, 1.5, 0xffffffc0);
      const ty = y + (bh - 15) / 2 - 1 + (pressed ? 1 : 0);
      const val = it.value ? it.value() : '';
      const vw = val ? textWidth(val, 0.5) + 14 : 0;
      if (T.rowStripe) rect(bx, y, sel ? 8 : 5, bh, dis ? COL.faint : acc(col));
      const fg = dis ? COL.faint : sel ? onGloss() : COL.ink;
      const label = fit(resolve(it.label), bw - 44 - vw, 0.5);
      if (sel && !dis) textS(label, bx + 26, ty, 0.5, fg); else text(label, bx + 26, ty, 0.5, fg);
      if (val) {
        const vc = dis ? COL.faint : sel ? onGloss() : COL.inkDim;
        text(val, bx + bw - 14, ty, 0.5, vc, 2);
        if (sel && it.adjust) text('<', bx + bw - 22 - textWidth(val, 0.5), ty, 0.42, 0xffffffc0, 2);
      }
    }
    if (this.scroll > 0) textS('^', BOT_W - 10, 0, 0.4, COL.text, 1);
    if (this.scroll + visible < items.length) textS('v', BOT_W - 10, SCR_H - 16, 0.4, COL.text, 1);
  }
}

// ---------------------------------------------------------------------------
// simple message / confirm screen
// ---------------------------------------------------------------------------

export class MessageScreen implements Screen {
  name = 'message';
  constructor(private title: string, private body: string, private buttons: { label: string; color?: number; action: () => void }[], private color = COL.accent) {}
  update(inp: Input): void {
    if (inp.pressed('A') && this.buttons[0]) this.buttons[0].action();
    else if (inp.pressed('B') && this.buttons.length > 1) this.buttons[this.buttons.length - 1].action();
  }
  private tapped = -1;
  drawTop(): void {
    drawTopBg();
    drawHeader(this.title, this.color);
    glass(16, 44, TOP_W - 32, 150, 14);
    text(this.body, 30, 56, 0.5, COL.text, 0, TOP_W - 60);
  }
  drawBottom(): void {
    drawBotBg();
    const n = this.buttons.length;
    const bw = 140;
    this.buttons.forEach((b, i) => {
      const y = 60 + i * 50;
      const hint = i === 0 ? ' (A)' : i === n - 1 && n > 1 ? ' (B)' : '';
      if (button((BOT_W - bw) / 2 - 20, y, bw + 40, 40, b.label + hint, curInput, { color: b.color })) b.action();
    });
  }
}

/** The input of the current frame (for buttons drawn in draw*() calls). */
export let curInput: Input | null = null;
export function setCurInput(i: Input): void { curInput = i; }
