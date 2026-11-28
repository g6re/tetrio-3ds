/** Gameplay screen (solo + online). Top: my board. Bottom: stats (solo) or opponents (online). */
import { OfficialController, pieceDef, type ClearEvent, type BoardView } from '../../tetrio/game/officialgame';
import { arcadeMode } from '../modes';
import type { OpponentTracker, OpponentView } from '../../tetrio/game/state';
type TickEvents = { harddrop: boolean; lines: ClearEvent | null };
import { COL, PIECE_COL, TOP_W, BOT_W, SCR_H, batch, rect, text, textS, frame, fit, withAlpha, glass, roundRect, T } from '../gfx';
import { textRaw, fitRaw, PALETTE_GEN, LITE } from '../gfx';
import { Input, has, KEY } from '../input';
import { config, GAME_ACTIONS, type GameAction } from '../config';
import { app, drawTopBg, drawBotBg, button, curInput, drawHint, type Screen } from '../ui';

declare const N3DS: any;

const TICK_MS = 1000 / 60;

export interface GameScreenOpts {
  ctrl: OfficialController;
  label: string;
  online: boolean;
  opponents?: OpponentTracker;
  /** solo mode key ('40l' | 'blitz' | 'zen') for personal bests */
  soloMode?: string;
  /** leave the game (forfeit online) */
  onExit: () => void;
  /** restart (solo) */
  onRetry?: () => void;
  /** status line shown while waiting between online rounds */
  waitingText?: () => string;
  /** Quick Play: server stats for the HUD (altitude, rank, kills, place) */
  qpStats?: () => any;
  /** online: true when spectating (no local board) */
  spectating?: boolean;
}

interface Popup { text: string; color: number; until: number; y: number }

const WIRE: Record<Exclude<GameAction, 'retry'>, string> = {
  moveLeft: 'moveLeft', moveRight: 'moveRight', softDrop: 'softDrop', hardDrop: 'hardDrop',
  rotateCW: 'rotateCW', rotateCCW: 'rotateCCW', rotate180: 'rotate180', hold: 'hold',
};

export function fmtTime(frames: number): string {
  const ms = Math.max(0, Math.floor((frames / 60) * 1000));
  const m = Math.floor(ms / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  const r = ms % 1000;
  return `${m}:${String(s).padStart(2, '0')}.${String(r).padStart(3, '0')}`;
}

export class GameScreen implements Screen {
  name = 'game';
  private acc = 0;
  private actionHeld: Record<string, boolean> = {};
  private paused = false;
  private countdown = 0; // ms remaining in READY/GO
  private armedStart = -1;
  private popups: Popup[] = [];
  private shakeY = 0;
  private garbageFlash = 0;
  private lastGameover = false;
  private ended = false;
  private newPb = false;
  private confirmExit = false;
  private lastTick: TickEvents | null = null;
  private boardSig = 0;
  private boardRef: unknown = null;
  private sideKey = '';
  private sideRects: Int32Array | null = null;
  private boardRects: Int32Array | null = null;

  constructor(public o: GameScreenOpts) {
    if (!o.online) this.countdown = 1500;
    o.ctrl.on('garbage', (amt: number) => { this.garbageFlash = 30; this.popup(`+${amt} garbage`, COL.bad); });
  }

  get ctrl(): OfficialController { return this.o.ctrl; }

  /** while a game runs the bottom screen (stats / opponents) is redrawn 15 times a second */
  bottomEvery(): number {
    if (!this.ctrl.playing || this.paused || this.confirmExit || this.countdown > 0) return 1;
    // opponent boards move with every piece: keep them at 30 fps
    return this.o.online && this.o.opponents?.views.size ? 2 : 4;
  }

  onShow(): void {
    // release everything when (re)entering
    this.actionHeld = {};
    this.acc = 0;
  }

  /** restart a solo run */
  retry(): void {
    if (!this.o.onRetry) return;
    this.o.onRetry();
    this.countdown = 1500;
    this.paused = false;
    this.ended = false;
    this.newPb = false;
    this.popups = [];
    this.actionHeld = {};
    this.acc = 0;
  }

  private popup(t: string, color: number): void {
    this.popups.push({ text: t, color, until: N3DS.now() + 1400, y: 0 });
    if (this.popups.length > 4) this.popups.shift();
  }

  private readActions(inp: Input): Record<string, boolean> {
    const binds = config.cfg.binds;
    const out: Record<string, boolean> = {};
    for (const a of GAME_ACTIONS) out[a] = binds[a].some((k) => has(inp.held, k));
    return out;
  }

  update(inp: Input, dt: number): void {
    const ctrl = this.ctrl;

    // pause / exit
    if (this.confirmExit) {
      if (inp.pressed('A')) { this.confirmExit = false; this.o.onExit(); return; }
      if (inp.pressed('B') || inp.pressed('START')) this.confirmExit = false;
      return;
    }
    if (inp.pressed('START')) {
      if (this.o.online) {
        if (ctrl.playing) this.confirmExit = true;
        else this.o.onExit();
        return;
      }
      if (this.ended) { this.o.onExit(); return; }
      this.paused = !this.paused;
      this.actionHeld = {};
      return;
    }
    if (this.paused) {
      if (inp.pressed('A')) this.paused = false;
      else if (inp.pressed('B')) this.o.onExit();
      else if (inp.pressed('SELECT') || inp.pressed('Y')) this.retry();
      return;
    }

    // solo end screen
    if (this.ended && !this.o.online) {
      if (inp.pressed('A') || this.retryPressed(inp)) this.retry();
      else if (inp.pressed('B')) this.o.onExit();
      return;
    }

    const actions = this.readActions(inp);
    if (!this.o.online && actions.retry && !this.actionHeld.retry) { this.retry(); return; }
    this.actionHeld.retry = actions.retry;

    // online: a new game was assigned -> wait out its countdown before frame 0
    if (this.o.online && ctrl.playing && ctrl.frame === 0 && this.armedStart !== ctrl.startCount) {
      this.armedStart = ctrl.startCount;
      this.countdown = ctrl.startDelayMs;
      this.acc = 0;
    }
    if (this.countdown > 0) {
      this.countdown -= dt;
      // let DAS-relevant keys be considered "held" from the start like TETR.IO does
      return;
    }

    if (!ctrl.playing || !ctrl.engine) {
      this.acc = 0;
      this.checkEnd();
      return;
    }

    // feed edges to the controller (records keydown/keyup frames for online play)
    for (const a of GAME_ACTIONS) {
      if (a === 'retry') continue;
      const now = actions[a];
      if (now !== !!this.actionHeld[a]) {
        ctrl.setKey(WIRE[a], now);
        this.actionHeld[a] = now;
      }
    }

    // fixed 60Hz simulation driven by real time (3DS refresh is ~59.83Hz)
    this.acc += dt;
    let guard = 0;
    while (this.acc >= TICK_MS && guard++ < 4) {
      this.acc -= TICK_MS;
      const ev = ctrl.tick();
      if (ev) this.onEvents(ev);
      if (this.o.opponents?.views.size) this.o.opponents.tickAll();
      if (!ctrl.playing) break;
    }
    if (this.acc > TICK_MS * 4) this.acc = 0;
    this.checkEnd();
  }

  private retryPressed(inp: Input): boolean {
    return config.cfg.binds.retry.some((k) => has(inp.down, k));
  }

  private checkEnd(): void {
    const ctrl = this.ctrl;
    if (!ctrl.playing && ctrl.engine && !this.ended && ctrl.result !== 'playing') {
      this.ended = true;
      if (!this.o.online && arcadeMode(this.o.soloMode)) this.recordArcadePb();
      else if (!this.o.online && this.o.soloMode && ctrl.result === 'win') this.recordPb();
    }
    if (ctrl.playing) this.ended = false;
  }

  private recordPb(): void {
    const mode = this.o.soloMode;
    const pb = config.cfg.pb;
    const st = this.ctrl.stats;
    if (mode === '40l') {
      if (pb['40l'] === undefined || this.ctrl.finalTime < pb['40l']) { pb['40l'] = this.ctrl.finalTime; this.newPb = true; }
    } else if (mode === 'blitz') {
      if (pb.blitz === undefined || st.score > pb.blitz) { pb.blitz = st.score; this.newPb = true; }
    }
    if (this.newPb) config.save();
  }

  /** ARCADE records: fastest finish, or the most lines / score / survival time */
  private recordArcadePb(): void {
    const m = arcadeMode(this.o.soloMode)!;
    const st = this.ctrl.stats;
    const pb = (config.cfg.pb.arcade ??= {});
    const old = pb[m.id];
    let v: number | null = null, better = false;
    if (m.best === 'time') { if (this.ctrl.result === 'win') { v = st.currentTime; better = old === undefined || v < old; } }
    else { v = m.best === 'score' ? st.score : m.best === 'lines' ? st.lines : st.currentTime; better = v > 0 && (old === undefined || v > old); }
    if (v !== null && better) { pb[m.id] = v; this.newPb = true; config.save(); }
  }

  /**
   * The invisible mod, as in the web client: the stack flashes every 5 s (in over 0.15 s, out over
   * 1 s), a piece stays visible for 10 frames after it lands, garbage stays mostly visible.
   */
  private drawInvisibleStack(v: BoardView, board: (string | null)[][], start: number, rows: number, W: number, bx: number, by: number, cs: number): void {
    const frame = this.ctrl.frame;
    // remember when each cell got filled
    const n = rows * W;
    if (!this.invAt || this.invAt.length !== n) { this.invAt = new Int32Array(n).fill(-9999); this.invPrev = new Array(n).fill(null); }
    const s = (frame / 60) % 5;
    let pulse = s < 0.15 ? s / 0.15 : 1 - Math.min(1, Math.max(0, s - 0.35));
    if (LITE) pulse = s < 1 ? 1 : 0;
    for (let r = 0; r < rows; r++) {
      const row = board[start + r];
      for (let x = 0; x < W; x++) {
        const i = r * W + x, c = row ? row[x] : null;
        if (c !== this.invPrev![i]) { if (c) this.invAt![i] = frame; this.invPrev![i] = c; }
        if (!c) continue;
        let a = Math.min(1, pulse + Math.max(0, 1 - (frame - this.invAt![i]) / 10));
        if (!v.playing) a = 1;
        if (c === 'gb' || c === 'gbd') a = 0.7 + 0.3 * a;
        const q = Math.round(a * 15) / 15; // a few alpha steps (cell templates are cached per color)
        if (q > 0) batch.cell(bx + x * cs, by + r * cs, cs, withAlpha(PIECE_COL[c] ?? COL.faint, Math.round(q * 255)));
      }
    }
  }
  private invAt: Int32Array | null = null;
  private invPrev: (string | null)[] | null = null;

  /** an ARCADE record as text */
  private arcadeValue(id: string, v: number | undefined): string {
    const m = arcadeMode(id)!;
    if (v === undefined) return '-';
    return m.best === 'time' || m.best === 'survival' ? fmtTime(v) : m.best === 'score' ? `${v} pts` : `${v} lines`;
  }

  private onEvents(ev: TickEvents): void {
    this.lastTick = ev;
    if (ev.harddrop && config.cfg.video.shake) this.shakeY = 2;
    const l = ev.lines;
    if (!l || !config.cfg.video.actionText) return;
    const names = ['', 'SINGLE', 'DOUBLE', 'TRIPLE', 'QUAD'];
    if (l.tspin !== 'none') {
      this.popup(`${l.tspin === 'mini' ? 'T-SPIN MINI' : 'T-SPIN'} ${names[l.lines] ?? ''}`.trim(), PIECE_COL.t);
    } else if (l.lines === 4) this.popup('QUAD', PIECE_COL.i);
    else if (l.lines >= 2 && l.lines <= 3) this.popup(names[l.lines], COL.dim);
    if (l.b2b > 1 && (l.lines === 4 || l.tspin === 'full')) this.popup(`B2B x${l.b2b - 1}`, COL.warn);
    if (l.combo > 1) this.popup(`${l.combo - 1} COMBO`, COL.accent2);
    if (l.allclear) this.popup('ALL CLEAR', COL.good);
  }

  // -------------------------------------------------------------------------
  // drawing
  // -------------------------------------------------------------------------

  drawTop(): void {
    drawTopBg(false);
    const eng = this.ctrl.engine;
    const v = this.ctrl.view();
    // board size comes from the game (some modes use small or growing boards)
    const W = v?.width ?? 10;
    const rowsShown = v?.rows ?? 21; // visible rows + 1 spawn row
    const cs = Math.max(4, Math.min(16, Math.floor(231 / rowsShown), Math.floor(240 / W)));
    const bw = W * cs, bh = rowsShown * cs;
    const bx = (TOP_W - bw) >> 1;
    const by = SCR_H - bh - 4 + Math.round(this.shakeY);
    this.shakeY *= 0.6;
    if (this.shakeY < 0.3) this.shakeY = 0;

    // left: hold + stats, right: next queue
    if (v?.showHold !== false) {
      glass(bx - 70, by + cs, 62, 48, 9);
      textS('HOLD', bx - 39, by + cs + 2, 0.4, COL.text, 1);
    }
    glass(bx + bw + 8, by + cs, 62, 152, 9);
    textS('NEXT', bx + bw + 39, by + cs + 2, 0.4, COL.text, 1);
    glass(bx - 74, by + cs + 54, 66, 152, 9);

    // board background
    // board: dark glass tank with a bright rim
    roundRect(bx - 4, by + cs - 4, bw + 8, bh - cs + 8, 6, this.garbageFlash > 0 ? 0xff5a6aff : T.boardRim, this.garbageFlash > 0 ? 0xff5a6aa0 : withAlpha(T.boardRim, 0xb0));
    roundRect(bx - 2, by + cs - 2, bw + 4, bh - cs + 4, 4, T.boardBg, T.boardBg);
    rect(bx, by, bw, cs, 0x08224a50);
    rect(bx, by + cs, bw, 2, 0xffffff30);
    if (this.garbageFlash > 0) this.garbageFlash--;

    if (eng && v) {
      const board = v.board;
      const start = v.top;
      // grid
      if (config.cfg.video.grid && !LITE) {
        for (let x = 1; x < W; x++) batch.push(bx + x * cs, by + cs, 1, bh - cs, COL.grid);
        for (let y = 2; y < rowsShown; y++) batch.push(bx, by + y * cs, bw, 1, COL.grid);
      }
      if (!v.invisible) {
        // the placed blocks only change when a piece locks (pieces / lines counters) or rows are
        // pushed in (the core then replaces the board array): rebuild their rects only then
        const stc = this.ctrl.stats;
        const sig = (Math.imul(Math.imul(stc.piecesplaced, 31) + stc.lines, 31) + bx * 7 + by * 13 + cs * 1000 + PALETTE_GEN * 7919) | 0;
        if (sig !== this.boardSig || board !== this.boardRef || !this.boardRects) {
          this.boardSig = sig;
          this.boardRef = board;
          this.boardRects = batch.record(() => {
            for (let r = 0; r < rowsShown; r++) {
              const row = board[start + r];
              if (!row) continue;
              for (let x = 0; x < W; x++) {
                const c = row[x];
                if (c) batch.cell(bx + x * cs, by + r * cs, cs, PIECE_COL[c] ?? COL.faint);
              }
            }
          });
        }
        batch.drawRecorded(this.boardRects);
      } else this.drawInvisibleStack(v, board, start, rowsShown, W, bx, by, cs);
      const f = v.piece;
      if (f && v.playing) {
        const col = PIECE_COL[f.type];
        if (config.cfg.video.ghost) {
          const gc = withAlpha(col, 0x50);
          for (let i = 0; i < f.shape.length; i++) {
            const x = f.x + f.shape[i][0] - f.dx, r = f.gy + f.shape[i][1] - f.dy - start;
            if (r >= 0 && r < rowsShown) batch.push(bx + x * cs, by + r * cs, cs, cs, gc);
          }
        }
        // lock delay dims the piece slightly
        const pc = f.lock > 0 ? withAlpha(col, Math.round(255 - f.lock * 90)) : col;
        for (let i = 0; i < f.shape.length; i++) {
          const x = f.x + f.shape[i][0] - f.dx, r = f.y + f.shape[i][1] - f.dy - start;
          if (r >= 0 && r < rowsShown) batch.cell(bx + x * cs, by + r * cs, cs, pc);
        }
      }
      // hold + next queue: rebuilt only when they change
      const q = v.next;
      const key = `${v.showHold ? v.hold ?? '-' : '_'}${v.holdLocked ? 1 : 0}${q.slice(0, 5).join('')}|${bx},${by},${bw},${PALETTE_GEN}`;
      if (key !== this.sideKey || !this.sideRects) {
        this.sideKey = key;
        this.sideRects = batch.record(() => {
          if (v.hold && v.showHold) this.drawPiece(v.hold, bx - 38, by + cs + 28, 9, v.holdLocked ? COL.faint : undefined);
          for (let i = 0; i < Math.min(5, q.length); i++) this.drawPiece(q[i], bx + bw + 38, by + cs + 32 + i * 26, i === 0 ? 9 : 8);
        });
      }
      batch.drawRecorded(this.sideRects);

      // stats under hold
      const st = this.ctrl.stats;
      const sx = bx - 70;
      let sy = by + cs + 58;
      const stat = (label: string, val: string, color = COL.text) => {
        text(label, sx + 2, sy, 0.36, COL.dim);
        textS(val, sx + 2, sy + 10, 0.48, color);
        sy += 29;
      };
      const qp = { ...(this.o.qpStats?.() ?? {}), ...(st.zenith ? { altitude: st.zenith.altitude, rank: st.zenith.rank } : {}) };
      if (this.o.qpStats) {
        // Quick Play HUD: altitude / floor / climb speed / place from the server scoreboard
        const alt = Math.floor(qp?.altitude ?? 0);
        const fi = floorIndex(alt);
        stat('ALTITUDE', `${alt}m`, COL.warn);
        stat('FLOOR', `F${fi + 1}`);
        stat('SPEED', qp?.rank !== undefined ? `x${Number(qp.rank).toFixed(1)}` : '-');
        stat('PLACE', qp?.place ? `#${qp.place}/${qp.players}` : '-');
        stat('KOs', String(qp?.kills ?? st.kills ?? 0));
        // floor progress bar along the left edge of the board
        const lo = FLOORS[fi], hi = FLOORS[fi + 1] ?? lo + 500;
        const p = Math.max(0, Math.min(1, (alt - lo) / (hi - lo)));
        const barH = bh - cs;
        rect(bx - 9, by + cs, 4, barH, 0xffffff20);
        rect(bx - 9, by + cs + Math.round(barH * (1 - p)), 4, Math.round(barH * p), COL.warn);
      } else {
        stat('TIME', fmtTimeTenths(st.currentTime)); // tenths while playing: the text changes 10x/s, not every frame
        const am = arcadeMode(this.o.soloMode);
        const sg = this.ctrl.stage;
        if (sg) { stat('STAGE', `${sg.n}/${sg.total}`); stat('LINES', `${sg.done}/${sg.need}`); }
        else if (am?.lines) stat('LINES', `${st.lines}/${am.lines}`);
        else if (this.o.soloMode === '40l') stat('LINES', `${st.lines}/40`);
        else stat('LINES', String(st.lines));
        if (sg) { /* stage + lines already shown */ }
        else if (this.o.soloMode === 'blitz' || this.o.soloMode === 'zen' || am?.best === 'score') stat('SCORE', String(st.score));
        else stat('APM', st.apm.toFixed(1));
        stat('PPS', st.pps.toFixed(2));
        if (this.o.online) stat('SENT', String(st.garbage.sent));
      }
    } else {
      batch.flush();
      text(this.o.spectating ? 'SPECTATING' : 'WAITING…', bx + bw / 2, by + bh / 2 - 10, 0.6, COL.dim, 1);
    }

    // popups (right of the board under next)
    const now = N3DS.now();
    this.popups = this.popups.filter((p) => p.until > now);
    let py = by + cs + 160;
    for (const p of this.popups) {
      const a = Math.max(0, Math.min(255, Math.round(((p.until - now) / 400) * 255)));
      text(p.text, bx + bw + 8, py, 0.45, withAlpha(p.color, a));
      py += 15;
    }

    textS(this.o.label, 8, 4, 0.45, COL.text);

    // overlays
    if (this.countdown > 0) {
      const t = this.countdown > 600 ? 'READY' : 'GO!';
      rect(bx, by + bh / 2 - 22, bw, 40, 0x000000b0);
      text(t, bx + bw / 2, by + bh / 2 - 18, 1.0, this.countdown > 600 ? COL.warn : COL.good, 1);
    }
    if (this.paused) this.overlay('PAUSED', 'A resume  B quit  Y retry', COL.warn);
    if (this.confirmExit) this.overlay('LEAVE GAME?', 'A leave (forfeit)   B stay', COL.bad);
    if (this.ended && !this.o.online) this.drawSoloResult(bx, by, bw, bh);
    if (this.o.online && (!this.ctrl.playing || !this.ctrl.engine) && !this.confirmExit) {
      const w = this.o.waitingText?.() ?? '';
      if (w) {
        rect(bx - 40, by + bh / 2 - 30, bw + 80, 50, 0x000000c8);
        text(fit(w, bw + 70, 0.5), bx + bw / 2, by + bh / 2 - 24, 0.5, COL.warn, 1);
        text('START: leave', bx + bw / 2, by + bh / 2 - 4, 0.4, COL.dim, 1);
      }
    }
  }

  private overlay(title: string, sub: string, color: number): void {
    rect(0, 80, TOP_W, 76, 0x000000d8);
    text(title, TOP_W / 2, 88, 0.9, color, 1);
    text(sub, TOP_W / 2, 126, 0.45, COL.text, 1);
  }

  private drawSoloResult(bx: number, by: number, bw: number, bh: number): void {
    const ctrl = this.ctrl;
    const st = ctrl.stats;
    rect(0, 60, TOP_W, 120, 0x000000e0);
    const won = ctrl.result === 'win';
    let title = won ? 'FINISHED!' : 'GAME OVER';
    if (this.o.soloMode === 'zen') title = 'GAME OVER';
    text(title, TOP_W / 2, 66, 0.9, won ? COL.good : COL.bad, 1);
    let main = '';
    const am = arcadeMode(this.o.soloMode);
    if (am) {
      const sg = ctrl.stage;
      if (am.best === 'time') main = won ? fmtTime(st.currentTime) : sg ? `stage ${sg.n}/${sg.total}` : `${st.lines}/${am.lines} lines`;
      else main = this.arcadeValue(am.id, am.best === 'score' ? st.score : am.best === 'lines' ? st.lines : st.currentTime);
    } else if (this.o.soloMode === '40l') main = won ? fmtTime(ctrl.finalTime) : `${st.lines}/40 lines`;
    else if (this.o.soloMode === 'blitz') main = `${st.score} pts`;
    else main = `${st.lines} lines`;
    text(main, TOP_W / 2, 100, 0.8, COL.text, 1);
    text(`${st.piecesplaced} pieces  ·  ${st.pps.toFixed(2)} PPS  ·  ${st.inputs} inputs`, TOP_W / 2, 132, 0.42, COL.dim, 1);
    if (this.newPb) text('NEW PERSONAL BEST!', TOP_W / 2, 148, 0.5, COL.warn, 1);
    text('A retry   B back', TOP_W / 2, 164, 0.4, COL.dim, 1);
  }

  /** piece preview centered at (cx, cy) */
  private drawPiece(type: string, cx: number, cy: number, s: number, override?: number): void {
    const key = type + s;
    let pv = PREVIEW.get(key);
    if (!pv) {
      const def = pieceDef(type);
      if (!def) return;
      const cells = def.data[0];
      let minX = 9, maxX = -9, minY = 9, maxY = -9;
      for (const [x, y] of cells) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y); }
      const w = (maxX - minX + 1) * s, h = (maxY - minY + 1) * s;
      pv = cells.map(([x, y]) => [(x - minX) * s - w / 2, (y - minY) * s - h / 2] as [number, number]);
      PREVIEW.set(key, pv);
    }
    const col = override ?? PIECE_COL[type];
    for (let i = 0; i < pv.length; i++) batch.cell(Math.round(cx + pv[i][0]), Math.round(cy + pv[i][1]), s, col);
  }

  drawBottom(): void {
    drawBotBg();
    if (this.o.online && this.o.qpStats && !(this.o.opponents?.views.size)) this.drawQpPanel();
    else if (this.o.online) this.drawOpponents();
    else this.drawSoloBottom();
  }

  private drawSoloBottom(): void {
    const eng = this.ctrl.engine;
    const inp = curInput;
    if (eng) {
      const st = this.ctrl.stats;
      frame(8, 8, BOT_W - 16, 150, COL.panel, COL.border);
      textS(this.o.label, 18, 14, 0.55, COL.text);
      const rows: [string, string][] = [
        ['Time', this.ended ? fmtTime(st.currentTime) : fmtTimeTenths(st.currentTime)],
        ['Lines', String(st.lines)],
        ['Score', String(st.score)],
        ['Pieces', `${st.piecesplaced}  (${st.pps.toFixed(2)}/s)`],
        ['Inputs', `${st.inputs}  (${st.piecesplaced ? (st.inputs / st.piecesplaced).toFixed(2) : '0.00'} KPP)`],
        ['Best', this.pbText()],
      ];
      rows.forEach(([k, v], i) => {
        text(k, 18, 40 + i * 19, 0.45, COL.dim);
        text(v, BOT_W - 18, 40 + i * 19, 0.45, COL.text, 2);
      });
    }
    if (button(8, 168, 148, 44, 'RETRY', inp, { color: COL.good })) this.retry();
    if (button(164, 168, 148, 44, this.paused ? 'RESUME' : 'PAUSE', inp, { color: COL.warn })) { this.paused = !this.paused; }
    drawHint('START pause  ·  SELECT retry  ·  B (paused) quit');
  }

  private pbText(): string {
    const pb = config.cfg.pb;
    if (arcadeMode(this.o.soloMode)) return this.arcadeValue(this.o.soloMode!, pb.arcade?.[this.o.soloMode!]);
    if (this.o.soloMode === '40l') return pb['40l'] !== undefined ? fmtTime(pb['40l']) : '-';
    if (this.o.soloMode === 'blitz') return pb.blitz !== undefined ? String(pb.blitz) : '-';
    return '-';
  }

  private drawOpponents(): void {
    const views = [...(this.o.opponents?.views.values() ?? [])];
    if (!config.cfg.video.opponentBoard || views.length === 0) {
      text(views.length ? `${views.length} opponent(s)` : 'no opponents yet', BOT_W / 2, 100, 0.5, COL.dim, 1);
      drawHint('START: leave game');
      return;
    }
    // alive players first, then knocked-out ones
    views.sort((a, b) => Number(b.alive) - Number(a.alive));
    if (views.length === 1) {
      this.drawOpponentBoard(views[0], (BOT_W - 100) / 2, 20, 10, true);
    } else if (views.length === 2) {
      views.forEach((v, i) => this.drawOpponentBoard(v, i === 0 ? 50 : 180, 22, 9, false));
    } else {
      // 3x2 grid of small boards, paged when there are more than 6 opponents (tap to flip)
      const per = 6;
      const pages = Math.ceil(views.length / per);
      const inp = curInput;
      if (pages > 1 && inp?.released && inp.tapIn(0, 0, BOT_W, SCR_H)) this.oppPage = (this.oppPage + 1) % pages;
      if (this.oppPage >= pages) this.oppPage = 0;
      const shown = views.slice(this.oppPage * per, this.oppPage * per + per);
      const cs = 5, w = cs * 10;
      const colX = [38, 135, 232];
      shown.forEach((v, i) => this.drawOpponentBoard(v, colX[i % 3], i < 3 ? 16 : 128, cs, false));
      const alive = views.filter((v) => v.alive).length;
      text(`${alive}/${views.length} alive${pages > 1 ? `  ·  ${this.oppPage + 1}/${pages}` : ''}`, BOT_W - 4, 1, 0.36, COL.dim, 2);
      if (pages > 1) text('tap: next page', 4, 1, 0.36, COL.faint);
      batch.flush();
      return;
    }
    batch.flush();
    drawHint('START: leave game');
  }

  /** Quick Play without opponents: a light panel with the climb (cheap to draw) */
  private drawQpPanel(): void {
    const st = this.ctrl.stats;
    const qp = this.o.qpStats?.() ?? {};
    const alt = Math.floor(st.zenith?.altitude ?? qp.altitude ?? 0);
    const fi = floorIndex(alt);
    frame(8, 8, BOT_W - 16, 150, COL.panel, COL.border);
    textS('QUICK PLAY', 18, 14, 0.55, COL.text);
    const rows: [string, string][] = [
      ['Altitude', `${alt} m`],
      ['Floor', `F${fi + 1}`],
      ['Speed', `x${(st.zenith?.rank ?? qp.rank ?? 1).toFixed(1)}`],
      ['Place', qp.place ? `#${qp.place}/${qp.players}` : '-'],
      ['KOs', String(qp.kills ?? st.kills ?? 0)],
      ['Sent / received', `${st.garbage.sent} / ${st.garbage.received}`],
    ];
    rows.forEach(([k, v], i) => {
      text(k, 18, 40 + i * 19, 0.45, COL.dim);
      text(v, BOT_W - 18, 40 + i * 19, 0.45, COL.text, 2);
    });
    drawHint('START: leave game  ·  CONFIG > VIDEO: Quick Play opponents');
  }

  /** page of the opponent grid (rooms with more than 6 opponents) */
  private oppPage = 0;

  private drawOpponentBoard(v: OpponentView, x: number, y: number, cs: number, big: boolean): void {
    const bw = cs * 10, bh = cs * 20;
    rect(x - 2, y - 2, bw + 4, bh + 4, v.alive ? COL.border : COL.bad);
    rect(x, y, bw, bh, COL.boardBg);
    const board = v.board as (string | null)[][] | null;
    if (board && board.length) {
      const start = Math.max(0, board.length - 20);
      for (let r = 0; r < 20; r++) {
        const row = board[start + r];
        if (!row) continue;
        for (let c = 0; c < 10; c++) {
          const cell = row[c];
          if (cell) batch.cell(x + c * cs, y + r * cs, cs, PIECE_COL[cell] ?? COL.faint);
        }
      }
    }
    batch.flush();
    const name = v.username ?? (v.userid ? String(v.userid).slice(0, 8) : `#${v.gameid}`);
    textRaw(fitRaw(name, bw + 40, big ? 0.5 : 0.38), x + bw / 2, y - (big ? 18 : 14), big ? 0.5 : 0.38, v.alive ? COL.text : COL.bad, 1);
    if (!v.alive) text('KO', x + bw / 2, y + bh / 2 - 10, big ? 0.8 : 0.5, COL.bad, 1);
  }
}

export { KEY };

/** piece preview offsets by type + cell size */
const PREVIEW = new Map<string, [number, number][]>();

/** Quick Play floor boundaries in metres (floor n starts at FLOORS[n-1]). */
const FLOORS = [0, 50, 150, 300, 450, 650, 850, 1100, 1350, 1650];
function floorIndex(alt: number): number {
  let i = 0;
  while (i + 1 < FLOORS.length && alt >= FLOORS[i + 1]) i++;
  return i;
}

/** m:ss.t — for live clocks (a new text every 0.1 s instead of every frame) */
export function fmtTimeTenths(frames: number): string {
  const ds = Math.max(0, Math.floor(frames / 6));
  const m = Math.floor(ds / 600), s = Math.floor((ds % 600) / 10), t = ds % 10;
  return `${m}:${String(s).padStart(2, '0')}.${t}`;
}
