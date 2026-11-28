/**
 * OfficialController — the local player's game on top of the official TETR.IO core
 * (js/tetrio/official). Same interface the game screen and GameConnection use with the old
 * LocalGameController, but the simulation, the replay frames and the periodic "full" snapshots
 * all come from the official code, so the server's re-simulation matches ours.
 */
import { EventEmitter } from 'node:events';
import { OfficialGame, officialConstants, type ReplayChunk } from '../official/host.js';
import type { GameOptions } from '../types.js';

/** one stage of a staged mode: board width/height and lines to clear */
export interface Stage { w: number; h: number; lines: number }

type Objective = { type: 'lines'; count: number } | { type: 'time'; seconds: number };

/** what the game screen draws: a read-only view of the official state */
export interface BoardView {
  board: (string | null)[][];
  /** first row index shown (the spawn row above the visible field) */
  top: number;
  rows: number;
  width: number;
  /** falling piece: cell i is at (x + shape[i][0] - dx, y + shape[i][1] - dy); the ghost at row gy */
  piece: { type: string; x: number; y: number; gy: number; shape: [number, number, number][]; dx: number; dy: number; lock: number } | null;
  hold: string | null; holdLocked: boolean;
  next: string[];
  playing: boolean;
  /** the invisible mod/option: placed blocks are not shown */
  invisible: boolean;
  /** false with the no-hold mod / option (the hold box is not shown) */
  showHold: boolean;
}

/** stats in the shape the screens use */
export interface ViewStats {
  currentTime: number; lines: number; score: number; piecesplaced: number; inputs: number;
  apm: number; pps: number; kills: number; garbage: { sent: number; received: number; attack: number };
  zenith?: { altitude: number; rank: number; floor: number };
}

export interface ClearEvent { lines: number; tspin: 'none' | 'mini' | 'full'; b2b: number; combo: number; allclear: boolean; attack: number }

const WIRE_KEYS = new Set(['moveLeft', 'moveRight', 'softDrop', 'hardDrop', 'rotateCW', 'rotateCCW', 'rotate180', 'hold']);

export class OfficialController extends EventEmitter {
  game: OfficialGame | null = null;
  gameid = 0;
  playing = false;
  objective: Objective | null = null;
  result: 'playing' | 'win' | 'topout' = 'playing';
  finalTime = 0;
  /** ms to wait after start() before ticking (the countdown the web client shows) */
  startDelayMs = 0;
  /** increments on every start() (lets the UI notice a new game / round) */
  startCount = 0;
  private startParams: { gameid: number; options: Record<string, any>; objective?: Objective } | null = null;
  private last = { lines: 0, pieces: 0, tspins: 0, allclear: 0, attack: 0 };
  private tickMs = 0;
  /** staged modes: the board changes size every few lines (each stage is a fresh game) */
  stages: Stage[] | null = null;
  stageIdx = 0;
  /** totals of the finished stages */
  private base = { lines: 0, time: 0, score: 0, pieces: 0, inputs: 0 };

  get frame(): number { return this.game?.frameNo ?? 0; }
  /** compatibility with the old controller: truthy while a game exists */
  get engine(): OfficialGame | null { return this.game; }

  /** a staged game: stage i plays on a stages[i].w x stages[i].h board until stages[i].lines are cleared */
  startStaged(options: Record<string, any>, stages: Stage[]): void {
    this.stages = stages;
    this.stageIdx = 0;
    this.base = { lines: 0, time: 0, score: 0, pieces: 0, inputs: 0 };
    this.start(1, { ...options, boardwidth: stages[0].w, boardheight: stages[0].h }, Math.floor(Math.random() * 0x7fffffff));
    this.stagedOptions = options;
  }
  private stagedOptions: Record<string, any> | null = null;

  /** current stage for the HUD */
  get stage(): { n: number; total: number; w: number; h: number; need: number; done: number } | null {
    if (!this.stages) return null;
    const st = this.stages[Math.min(this.stageIdx, this.stages.length - 1)];
    return { n: this.stageIdx + 1, total: this.stages.length, w: st.w, h: st.h, need: st.lines, done: this.game?.state.stats.lines ?? 0 };
  }

  private nextStage(): void {
    const g = this.game!;
    const st = g.state.stats;
    this.base.lines += st.lines; this.base.time += g.frameNo; this.base.score += st.score;
    this.base.pieces += st.piecesplaced; this.base.inputs += st.inputs;
    this.stageIdx++;
    if (!this.stages || this.stageIdx >= this.stages.length) {
      this.playing = false;
      this.result = 'win';
      this.finalTime = this.base.time;
      this.emit('gameover', true);
      return;
    }
    const next = this.stages[this.stageIdx];
    const keepStages = this.stages, keepIdx = this.stageIdx, keepBase = this.base;
    this.start(1, { ...(this.stagedOptions ?? {}), boardwidth: next.w, boardheight: next.h }, Math.floor(Math.random() * 0x7fffffff));
    this.stages = keepStages; this.stageIdx = keepIdx; this.base = keepBase;
    this.startDelayMs = 0;
    this.emit('stage', this.stageIdx + 1, next);
  }

  start(gameid: number, options: Partial<GameOptions> | Record<string, any>, seed?: number, objective?: Objective): void {
    this.game?.destroy();
    const o: Record<string, any> = { version: 19, ...options };
    if (seed !== undefined) { o.seed = seed; o.seed_random = false; }
    o.gameid = gameid;
    this.startParams = { gameid, options: o, objective };
    this.gameid = gameid;
    this.objective = objective ?? null;
    this.result = 'playing';
    this.finalTime = 0;
    this.game = new OfficialGame(o, (chunk: ReplayChunk) => this.emit('frames', chunk.frames, chunk.provisioned));
    this.game.start();
    this.playing = true;
    this.last = { lines: 0, pieces: 0, tspins: 0, allclear: 0, attack: 0 };
    this.startCount++;
    this.startDelayMs = (o.prestart ?? 0) + (o.countdown ? (o.precountdown ?? 0) + (o.countdown_count ?? 3) * (o.countdown_interval ?? 1000) : 0);
  }

  restart(): void {
    if (this.stages && this.stagedOptions) { this.startStaged(this.stagedOptions, this.stages); return; }
    const p = this.startParams;
    if (p) this.start(p.gameid, { ...p.options, seed_random: true }, Math.floor(Math.random() * 0x7fffffff), p.objective);
  }

  /** a key went down/up (wire key names); subframe = how far into the next frame it happened */
  setKey(key: string, down: boolean, subframe = 0): void {
    if (!this.playing || !this.game) return;
    if (key === 'exit') { if (down) this.forfeit(); return; }
    if (WIRE_KEYS.has(key)) this.game.key(key, down, subframe);
  }

  /** an IGE from the server for our game (garbage, targets...) */
  applyIGE(ige: any): void {
    if (!this.game || !this.playing) return;
    this.game.ige(ige);
    if (ige?.type === 'interaction' && ige.data?.type === 'garbage' && ige.data.amt) this.emit('garbage', ige.data.amt);
  }

  /** advance one frame (60 Hz); returns what happened for the HUD */
  tick(): { harddrop: boolean; lines: ClearEvent | null } | null {
    const g = this.game;
    if (!this.playing || !g) return null;
    const t0 = Date.now();
    g.frame();
    this.tickMs += Date.now() - t0;
    if (g.frameNo % 600 === 0) { console.log(`frame ${g.frameNo}: sim ${(this.tickMs / 600).toFixed(2)} ms/frame`); this.tickMs = 0; }
    const st = g.state.stats;
    let lines: ClearEvent | null = null;
    const placed = st.piecesplaced !== this.last.pieces;
    if (st.lines !== this.last.lines || st.tspins !== this.last.tspins || st.clears.allclear !== this.last.allclear) {
      const spin = st.tspins !== this.last.tspins;
      lines = {
        lines: st.lines - this.last.lines,
        tspin: spin ? ((g.state.falling.flags & 16) ? 'mini' : 'full') : 'none',
        b2b: st.btb, combo: st.combo, allclear: st.clears.allclear !== this.last.allclear,
        attack: st.garbage.attack - this.last.attack,
      };
    }
    this.last = { lines: st.lines, pieces: st.piecesplaced, tspins: st.tspins, allclear: st.clears.allclear, attack: st.garbage.attack };

    if (!g.playing) {
      this.playing = false;
      this.result = g.state.successful ? 'win' : 'topout';
      this.finalTime = g.frameNo;
      this.emit('gameover', this.result === 'win');
    } else if (this.objective) {
      const met = this.objective.type === 'lines' ? st.lines >= this.objective.count : g.frameNo >= this.objective.seconds * 60;
      if (met) {
        this.playing = false;
        this.result = 'win';
        this.finalTime = g.frameNo;
        g.g.endClear?.();
        this.emit('gameover', true);
      }
    }
    if (this.playing && this.stages && st.lines >= this.stages[this.stageIdx].lines) this.nextStage();
    return { harddrop: placed, lines };
  }

  /** leave the game: the core ends it and its replay carries the end frame */
  forfeit(): void {
    if (this.game && this.playing) { try { this.game.g.end('forfeit'); } catch { /* already over */ } }
    this.playing = false;
    if (this.result === 'playing') this.result = 'topout';
    this.emit('gameover', false);
  }

  /** stats for the screens */
  get stats(): ViewStats {
    const g = this.game;
    const st = g?.state.stats;
    const t = g?.frameNo ?? 0;
    const sec = Math.max(1, t / 60);
    const b = this.base;
    return {
      currentTime: b.time + t, lines: b.lines + (st?.lines ?? 0), score: b.score + (st?.score ?? 0), piecesplaced: b.pieces + (st?.piecesplaced ?? 0), inputs: b.inputs + (st?.inputs ?? 0),
      apm: st ? (st.garbage.attack / sec) * 60 : 0, pps: st ? st.piecesplaced / sec : 0, kills: st?.kills ?? 0,
      garbage: { sent: st?.garbage.sent ?? 0, received: st?.garbage.received ?? 0, attack: st?.garbage.attack ?? 0 },
      zenith: st?.zenith ? { altitude: st.zenith.altitude, rank: st.zenith.rank, floor: st.zenith.floor } : undefined,
    };
  }

  /** the board, falling piece (with ghost), hold and queue for drawing */
  view(): BoardView | null {
    const g = this.game;
    if (!g) return null;
    const s = g.state;
    const o = g.options;
    const W = o.boardwidth ?? 10, H = o.boardheight ?? 20;
    const board: (string | null)[][] = s.board;
    const T = board.length;
    let piece: BoardView['piece'] = null;
    const f = s.falling;
    if (f && s.playing && f.type && !(f.flags & 512)) {
      const def = pieceDef(f.type);
      if (def) {
        const rot = def.data[f.r] ?? def.data[0];
        const y0 = Math.ceil(f.y);
        // drop until a cell would leave the board or overlap (no allocations: runs every frame)
        let gy = y0;
        for (;;) {
          const ny = gy + 1;
          let ok = true;
          for (let i = 0; i < rot.length; i++) {
            const cx = f.x + rot[i][0] - def.dx, cy = ny + rot[i][1] - def.dy;
            if (cx < 0 || cx >= W || cy < 0 || cy >= T || board[cy][cx] !== null) { ok = false; break; }
          }
          if (!ok) break;
          gy = ny;
        }
        piece = { type: f.type, x: f.x, y: y0, gy, shape: rot, dx: def.dx, dy: def.dy, lock: Math.min(1, (f.locking ?? 0) / Math.max(1, o.locktime ?? 30)) };
      }
    }
    return {
      board, top: T - H - 1, rows: H + 1, width: W, piece,
      hold: s.hold ?? null, holdLocked: !!s.holdlocked, next: (s.bag ?? []).slice(0, o.nextcount ?? 5), playing: !!s.playing,
      invisible: !!o.invisible || (o.zenith_mods ?? []).includes('invisible'),
      showHold: o.display_hold !== false && !(o.zenith_mods ?? []).includes('nohold'),
    };
  }
}

let defs: Record<string, { dx: number; dy: number; data: [number, number, number][][] }> | null = null;
/** piece shape from the official constants: rotation r -> cells relative to (dx, dy) */
export function pieceDef(type: string): { dx: number; dy: number; data: [number, number, number][][] } | null {
  if (!defs) {
    defs = {};
    const T = officialConstants().tetrominoes;
    for (const k of Object.keys(T)) defs[k] = T[k].matrix;
  }
  return defs[type] ?? null;
}
