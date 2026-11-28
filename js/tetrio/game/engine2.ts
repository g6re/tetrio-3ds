/**
 * tetrio-3ds engine v2 — a from-scratch implementation of TETR.IO's versus rules, written against
 * the behaviour documented in tetrio-tui's docs/gamemechanics.md and checked with
 * tools/verify (re-simulating captured games and comparing with what the server did).
 *
 * Conventions: board[row][col], row 0 = top of the hidden buffer, y grows DOWN; total rows
 * T = boardheight + boardbuffer. A piece's cell (cx, cy) of rotation r sits at
 * (x + cx - dx, ceil(y) + cy - dy). Out of bounds (including above row 0) counts as filled.
 *
 * Input is event based: applyKey() for each key event (in order), then step() once per frame.
 */
import DATA from './constants.json';
import type { PieceType } from '../types.js';

type Cell = string | null;
type SpinKind = 'none' | 'mini' | 'normal';

interface PieceDef { w: number; h: number; dx: number; dy: number; cells: [number, number][][]; special: string | null; noKick: boolean }
const PIECES = DATA.pieces as unknown as Record<string, PieceDef>;
const KICKSETS = DATA.kicksets as unknown as Record<string, {
  kicks: Record<string, [number, number][]>; i_kicks: Record<string, [number, number][]>;
  additional_offsets: Record<string, [number, number][]>; spawn_rotation: Record<string, number>;
}>;
const CORNERS = DATA.cornerTable as unknown as Record<string, number[][][]>;
const SPIN_RULES = DATA.spinbonuses_rules as unknown as Record<string, { types?: string[]; types_mini?: string[] }>;
const GARBAGE = DATA.garbage as unknown as Record<string, number> & { combotable: Record<string, number[]> };
const SCORING = DATA.scoring as unknown as Record<string, number>;
const MINOTYPES = DATA.minotypes as string[];

/** option defaults (TETR.IO v19) used when a room doesn't specify them */
const DEFAULTS: Record<string, any> = {
  boardwidth: 10, boardheight: 20, boardbuffer: 20, g: 0.02, gincrease: 0, gmargin: 0, gravitymay20g: true,
  locktime: 30, lockresets: 15, are: 0, lineclear_are: 0, kickset: 'SRS+', spinbonuses: 'T-spins',
  combotable: 'multiplier', bagtype: '7-bag', allow180: false, allow_harddrop: true, infinite_hold: false,
  clutch: true, nolockout: false, allclears: true, allclear_garbage: 10, allclear_b2b: 0,
  allclear_b2b_sends: false, b2bchaining: false, b2bcharging: false, b2bcharge_at: 4, b2bcharge_base: 0,
  b2bextras: false, garbagemultiplier: 1, garbageincrease: 0, garbagemargin: 0, garbagecap: 8, garbagecapmax: 40,
  garbageholesize: 1, garbageblocking: 'combo blocking', garbageentry: 'instant', garbagespecialbonus: false,
  messiness_change: 1, messiness_inner: 0, messiness_nosame: false, roundmode: 'down', startinglevel: 1,
  nextcount: 5, no_szo: false,
  // handling
  arr: 2, das: 10, dcd: 2, sdf: 6, safelock: true, cancel: false, may20g: true, irs: 'tap', ihs: 'tap',
};

// ---------------------------------------------------------------------------
// RNG (Park–Miller minimal standard)
// ---------------------------------------------------------------------------
class PM {
  private s: number;
  constructor(seed: number) {
    let s = seed % 2147483647;
    if (s <= 0) s += 2147483646;
    this.s = s || 1;
  }
  next(): number { this.s = (16807 * this.s) % 2147483647; return this.s; }
  get seed(): number { return this.s; }
  set seed(v: number) { this.s = v; }
  float(): number { return (this.next() - 1) / 2147483646; }
  shuffle<T>(a: T[]): T[] {
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(this.float() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  }
}

// ---------------------------------------------------------------------------
// state
// ---------------------------------------------------------------------------
export interface Falling {
  type: PieceType; x: number; y: number; r: number;
  hy: number;          // lowest row reached (for lock-reset bookkeeping)
  locking: number; lockresets: number; rotresets: number; totalRotations: number;
  safelock: number; spin: SpinKind; kick: number; irs: number; keys: number;
  /** the last shift attempt hit a wall (for DCD) */
  wall: boolean;
}
interface Shift { held: boolean; das: number; arr: number }
interface Incoming { amt: number; column: number | null; readyAt: number }

export interface ClearInfo { lines: number; spin: SpinKind; type: PieceType; allclear: boolean; combo: number; b2b: number; attack: number; sent: number }

export interface Engine2 {
  o: Record<string, any>;
  W: number; H: number; B: number; T: number;
  board: Cell[][];
  bag: PieceType[];
  hold: PieceType | null; holdLocked: boolean;
  falling: Falling | null;
  l: Shift; r: Shift; lastshift: -1 | 1; softdrop: boolean;
  rng: PM; rngex: PM;
  frame: number; g: number; gm: number;
  /** how much of the current frame has been simulated already (key events carry subframes) */
  subframe: number;
  lastWall: boolean;
  combo: number; btb: number; lastWasClear: boolean; lastWasAttack: boolean;
  wait: number;              // ARE frames until the next spawn
  incoming: Incoming[]; lastColumn: number | null;
  /** Quick Play (zenith) floor 1..10: sets how long incoming garbage waits */
  floor: number;
  /** Quick Play targeting grace (cleaner garbage while it lasts) */
  grace: number;
  /** continuous garbage entry: hole columns of rows waiting to rise, and when the next may rise */
  areEntries: number[]; areLockedUntil: number;
  /** garbage cancelled recently (Quick Play makes incoming attacks heavier when it is high) */
  cancelstreak: number;
  /** Quick Play: altitude (m), received attacks waiting for the end of the frame, exploded parts in flight */
  altitude: number;
  hesitated: { amt: number; column: number | null; delay: number; gameid: number | null }[];
  arrivals: { at: number; amt: number; column: number | null; delay: number }[];
  windupUntil: number;
  /** attacks we sent that their target has not acknowledged yet (for passthrough) */
  outgoing: { target: number; iid: number; amt: number }[];
  /** set when the hole column was just re-rolled (so the next line does not roll again) */
  changedColumn: boolean;
  playing: boolean; gameover: boolean; gameoverReason: string | null;
  stats: {
    lines: number; score: number; level: number; piecesplaced: number; inputs: number; holds: number;
    combo: number; topcombo: number; btb: number; topbtb: number; tspins: number; allclears: number;
    garbage: { sent: number; received: number; attack: number; cleared: number };
    kills: number; currentTime: number; apm: number; pps: number;
  };
  /** events produced by the last step / key */
  out: { clears: ClearInfo[]; attacks: number[]; harddrop: boolean; placed: number };
}

// ---------------------------------------------------------------------------
// geometry
// ---------------------------------------------------------------------------
function cellsOf(type: string, r: number): [number, number][] {
  const p = PIECES[type];
  return p.cells[r].map(([cx, cy]) => [cx - p.dx, cy - p.dy] as [number, number]);
}
/** server piece flag bit for "hit a wall" (from falling.flags in states) */
const WALL_FLAG = 0;

/** cells of rotation r relative to the anchor (x, ceil(y)) — for renderers */
export function pieceCells(type: string, r: number): [number, number][] { return cellsOf(type, r); }

function legal(e: Engine2, type: string, x: number, y: number, r: number): boolean {
  const yy = Math.ceil(y);
  for (const [cx, cy] of cellsOf(type, r)) {
    const bx = x + cx, by = yy + cy;
    if (bx < 0 || bx >= e.W || by < 0 || by >= e.T) return false;
    if (e.board[by][bx] !== null) return false;
  }
  return true;
}
const grounded = (e: Engine2, f: Falling): boolean => !legal(e, f.type, f.x, f.y + 1, f.r);

// ---------------------------------------------------------------------------
// creation / bag
// ---------------------------------------------------------------------------
export function createEngine(options: Record<string, any>, seed?: number): Engine2 {
  const o = { ...DEFAULTS, ...options, ...(options.handling ?? {}) };
  const W = o.boardwidth, H = o.boardheight, B = o.boardbuffer;
  const s = seed ?? o.seed ?? 0;
  const e: Engine2 = {
    o, W, H, B, T: H + B,
    board: Array.from({ length: H + B }, () => new Array<Cell>(W).fill(null)),
    bag: [], hold: null, holdLocked: false, falling: null,
    l: { held: false, das: 0, arr: 0 }, r: { held: false, das: 0, arr: 0 }, lastshift: -1, softdrop: false,
    rng: new PM(s), rngex: new PM(s),
    frame: 0, subframe: 0, lastWall: false, g: o.g, gm: o.garbagemultiplier,
    combo: 0, btb: 0, lastWasClear: false, lastWasAttack: false, wait: 0,
    incoming: [], lastColumn: null, floor: 1, grace: 0, areEntries: [], areLockedUntil: 0, cancelstreak: 0, altitude: 0, hesitated: [], arrivals: [], windupUntil: 0, outgoing: [], changedColumn: false,
    playing: false, gameover: false, gameoverReason: null,
    stats: {
      lines: 0, score: 0, level: o.startinglevel ?? 1, piecesplaced: 0, inputs: 0, holds: 0,
      combo: 0, topcombo: 0, btb: 0, topbtb: 0, tspins: 0, allclears: 0,
      garbage: { sent: 0, received: 0, attack: 0, cleared: 0 }, kills: 0, currentTime: 0, apm: 0, pps: 0,
    },
    out: { clears: [], attacks: [], harddrop: false, placed: 0 },
  };
  populateBag(e, true);
  return e;
}

function populateBag(e: Engine2, first = false): void {
  let n: string[];
  switch (e.o.bagtype) {
    case '14-bag': n = e.rng.shuffle([...MINOTYPES, ...MINOTYPES]); break;
    case 'classic': {
      n = [];
      let last = -1;
      for (let i = 0; i < 7; i++) {
        let k = Math.floor(e.rng.float() * (MINOTYPES.length + 1));
        if (k === last || k >= MINOTYPES.length) k = Math.floor(e.rng.float() * MINOTYPES.length);
        last = k; n.push(MINOTYPES[k]);
      }
      break;
    }
    case 'total mayhem': n = []; for (let i = 0; i < 7; i++) n.push(MINOTYPES[Math.floor(e.rng.float() * MINOTYPES.length)]); break;
    default: n = e.rng.shuffle([...MINOTYPES]);
  }
  if (first && e.o.no_szo) {
    for (let k = 0; k < n.length && (n[0] === 's' || n[0] === 'z' || n[0] === 'o'); k++) n.push(n.shift()!);
  }
  e.bag.push(...(n as PieceType[]));
}

function pull(e: Engine2): PieceType {
  const min = e.o.bagtype === 'zenith' ? 6 : 14;
  while (e.bag.length < min) populateBag(e);
  return e.bag.shift()!;
}

// ---------------------------------------------------------------------------
// spawning
// ---------------------------------------------------------------------------
function spawn(e: Engine2, type?: PieceType): void {
  applyDcd(e, e.lastWall);
  e.lastWall = false;
  const t = type ?? pull(e);
  const ks = KICKSETS[e.o.kickset] ?? KICKSETS['SRS+'];
  const r = ks.spawn_rotation?.[t] ?? 0;
  const off = ks.additional_offsets?.[t]?.[r] ?? [0, 0];
  const x = Math.ceil(e.W / 2) - 1 + off[0];
  let y = e.B - 2.04 + off[1];
  const f: Falling = { type: t, x, y, r, hy: Math.ceil(y), locking: 0, lockresets: 0, rotresets: 0, totalRotations: 0, safelock: 0, spin: 'none', kick: -1, irs: 0, keys: 0, wall: false };
  if (!legal(e, t, x, y, r)) {
    let ok = false;
    if (e.o.clutch && e.lastWasClear) {
      for (let k = 0; k < e.B && !ok; k++) { y -= 1; if (legal(e, t, x, y, r)) ok = true; }
      f.y = y; f.hy = Math.ceil(y);
    }
    if (!ok) { e.falling = f; topout(e, e.lastWasAttack ? 'garbagesmash' : 'topout'); return; }
  }
  e.falling = f;
  // 20G: slam to the floor at spawn
  if (effectiveGravity(e) >= e.H && (e.o.gravitymay20g ?? true)) slam(e, f);
}

function topout(e: Engine2, reason: string): void {
  e.playing = false;
  e.gameover = true;
  e.gameoverReason = reason;
}

// ---------------------------------------------------------------------------
// movement
// ---------------------------------------------------------------------------
function shouldLock(e: Engine2, f: Falling): boolean { return f.lockresets >= e.o.lockresets; }

function moved(e: Engine2, f: Falling): void {
  f.lockresets = Math.min(31, f.lockresets + 1);
  if (!shouldLock(e, f)) f.locking = 0;
}

function tryShift(e: Engine2, dir: -1 | 1): boolean {
  const f = e.falling;
  if (!f) return false;
  if (!legal(e, f.type, f.x + dir, f.y, f.r)) { f.wall = true; return false; }
  f.x += dir;
  f.wall = false;
  f.spin = 'none';
  f.kick = -1;
  moved(e, f);
  return true;
}

function kicksFor(e: Engine2, type: string, from: number, to: number): [number, number][] {
  const ks = KICKSETS[e.o.kickset] ?? KICKSETS['SRS+'];
  const table = PIECES[type].special === 'i' ? ks.i_kicks : ks.kicks;
  return table?.[`${from}${to}`] ?? [];
}

function applyDcd(e: Engine2, wall: boolean): void {
  if (!wall || !e.o.dcd) return;
  e.l.das = Math.min(e.l.das, e.o.das - e.o.dcd); e.l.arr = e.o.arr;
  e.r.das = Math.min(e.r.das, e.o.das - e.o.dcd); e.r.arr = e.o.arr;
}

function tryRotate(e: Engine2, dir: 1 | -1 | 2): boolean {
  const f = e.falling;
  if (!f) return false;
  if (dir === 2 && !e.o.allow180) return false;
  const to = (f.r + (dir === 2 ? 2 : dir) + 4) % 4;
  const ks = KICKSETS[e.o.kickset] ?? KICKSETS['SRS+'];
  const offFrom = ks.additional_offsets?.[f.type]?.[f.r] ?? [0, 0];
  const offTo = ks.additional_offsets?.[f.type]?.[to] ?? [0, 0];
  const ddx = offTo[0] - offFrom[0], ddy = offTo[1] - offFrom[1];
  const antiInfinity = f.totalRotations > e.o.lockresets + 15;
  const tests: [number, number][] = [[0, 0], ...(PIECES[f.type].noKick ? [] : kicksFor(e, f.type, f.r, to))];
  for (let i = 0; i < tests.length; i++) {
    const [kx, ky] = tests[i];
    const nx = f.x + kx + ddx;
    const ny = (antiInfinity ? f.y : Math.floor(f.y) + 0.1) + ky + ddy;
    if (!legal(e, f.type, nx, ny, to)) continue;
    f.x = nx; f.y = ny; f.r = to;
    f.kick = i - 1; // -1 = basic rotation, 0.. = index in the kick list
    f.totalRotations++;
    f.rotresets = Math.min(63, f.rotresets + 1);
    f.lockresets = Math.min(31, f.lockresets + 1);
    f.spin = detectSpin(e, f);
    // DCD: rotating after the piece hit a wall cuts both DAS charges
    applyDcd(e, f.wall);
    if (!shouldLock(e, f)) f.locking = 0;
    return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
// spins
// ---------------------------------------------------------------------------
function filled(e: Engine2, x: number, y: number): boolean {
  if (x < 0 || x >= e.W || y < 0 || y >= e.T) return true;
  return e.board[y][x] !== null;
}

/** 3-corner rule; returns 'none' if fewer than 3 corners are filled */
function cornerSpin(e: Engine2, f: Falling): SpinKind {
  const table = CORNERS[f.type];
  if (!table) return 'none';
  const ax = f.x, ay = Math.ceil(f.y);
  const corners = table[f.r];
  let n = 0, facing = 0;
  for (const c of corners) {
    if (!filled(e, ax + c[0], ay + c[1])) continue;
    n++;
    if (c.length >= 4 && (c[2] === f.r || c[3] === f.r)) facing++;
  }
  if (n < 3) return 'none';
  const rule = SPIN_RULES[e.o.spinbonuses] ?? {};
  const miniCapable = (rule.types_mini ?? ['t']).includes(f.type) && corners[0].length >= 4;
  if (miniCapable && facing !== 2) return f.kick === 3 ? 'normal' : 'mini';
  return 'normal';
}

function immobile(e: Engine2, f: Falling): boolean {
  return !legal(e, f.type, f.x - 1, f.y, f.r) && !legal(e, f.type, f.x + 1, f.y, f.r)
    && !legal(e, f.type, f.x, f.y - 1, f.r) && !legal(e, f.type, f.x, f.y + 1, f.r);
}

function detectSpin(e: Engine2, f: Falling): SpinKind {
  const mode = e.o.spinbonuses;
  if (mode === 'none' || !grounded(e, f)) return 'none';
  const rule = SPIN_RULES[mode] ?? SPIN_RULES['T-spins'];
  if (!(rule.types ?? []).includes(f.type)) return 'none';
  if (mode === 'stupid') return 'normal';
  const corner = cornerSpin(e, f);
  switch (mode) {
    case 'T-spins': return f.type === 't' ? corner : 'none';
    case 'T-spins+': return f.type === 't' ? (corner !== 'none' ? corner : immobile(e, f) ? 'mini' : 'none') : 'none';
    case 'handheld': return corner;
    case 'all': case 'all+': return corner !== 'none' ? corner : immobile(e, f) ? 'normal' : 'none';
    case 'mini-only': return corner !== 'none' || immobile(e, f) ? 'mini' : 'none';
    case 'all-mini': case 'all-mini+': {
      const s = corner !== 'none' ? corner : immobile(e, f) ? 'mini' : 'none';
      return s !== 'none' && f.type !== 't' ? 'mini' : s;
    }
    default: return corner;
  }
}

// ---------------------------------------------------------------------------
// gravity / locking
// ---------------------------------------------------------------------------
function effectiveGravity(e: Engine2): number { return e.g; }

function slam(e: Engine2, f: Falling): void {
  // one whole cell at a time, keeping the fractional part (like a hard drop)
  while (fallStep(e, f, 1)) { /* keep falling */ }
}

/**
 * Try to move the piece down by `inc` (<= 1). The move needs both the new position and the next
 * whole cell to be free, so a grounded piece keeps its fractional y.
 */
function fallStep(e: Engine2, f: Falling, inc: number): boolean {
  let a = Math.round(1e6 * (f.y + inc)) / 1e6;
  if (a % 1 === 0) a += 1e-6;
  let below = f.y + 1;
  if (below % 1 === 0) below -= 2e-6;
  if (!legal(e, f.type, f.x, a, f.r) || !legal(e, f.type, f.x, below, f.r)) return false;
  const hy = f.hy;
  if (hy < a) f.hy = Math.ceil(a);
  f.y = a;
  if (a > hy) { f.lockresets = 0; f.rotresets = 0; }
  return true;
}

/** gravity, soft drop and lock delay for a fraction `d` of a frame */
function processFall(e: Engine2, d = 1): void {
  const f = e.falling;
  if (!f) return;
  if (f.safelock > 0) f.safelock--;
  let r = effectiveGravity(e) * d;
  if (e.softdrop) {
    if (e.o.sdf >= 41) r = 400 * d;
    else r = Math.max(r * e.o.sdf, 0.05 * e.o.sdf);
  }
  let force = false;
  if (shouldLock(e, f) && !legal(e, f.type, f.x, f.y + 1, f.r)) { r = 20; force = true; }
  if (f.rotresets > e.o.lockresets + 15) r += 0.5 * d * (f.rotresets - (e.o.lockresets + 15));
  for (let t = r; t > 0; t -= Math.min(1, t)) {
    const before = Math.ceil(f.y);
    if (!fallStep(e, f, Math.min(1, t))) {
      // lock delay only runs while the piece is blocked
      f.locking += d;
      if (f.locking > e.o.locktime || force || shouldLock(e, f)) {
        if (e.o.safelock) f.safelock = 7;
        lock(e, false);
      }
      return;
    }
    if (Math.ceil(f.y) !== before) {
      f.spin = 'none'; f.kick = -1;
      if (e.softdrop) e.stats.score += SCORING.SOFTDROP;
    }
  }
}

// ---------------------------------------------------------------------------
// shifting (DAS / ARR)
// ---------------------------------------------------------------------------
function processShift(e: Engine2, d = 1): void {
  const dir = e.lastshift;
  const s = dir === -1 ? e.l : e.r;
  if (!s.held || !e.falling) return;
  const das = e.o.das, arr = e.o.arr;
  const n = Math.max(0, d - Math.max(0, das - s.das));
  s.das = Math.min(s.das + d, das);
  if (s.das < das) return;
  s.arr += n;
  if (s.arr < arr) return;
  const shifts = arr === 0 ? e.W : Math.floor(s.arr / arr);
  s.arr -= arr * shifts;
  for (let i = 0; i < shifts; i++) if (!tryShift(e, dir)) break;
}

// ---------------------------------------------------------------------------
// locking, clears, attack
// ---------------------------------------------------------------------------
function lock(e: Engine2, hardDrop: boolean): void {
  const f = e.falling!;
  const yy = Math.ceil(f.y);
  let allInBuffer = true;
  for (const [cx, cy] of cellsOf(f.type, f.r)) {
    const by = yy + cy;
    if (by >= 0 && by < e.T) e.board[by][f.x + cx] = f.type;
    if (by >= e.B) allInBuffer = false;
  }
  e.lastWall = f.wall;
  e.stats.piecesplaced++;
  e.out.placed++;
  e.holdLocked = false;
  const spin = f.spin;
  const type = f.type;
  e.falling = null;

  // clear rows
  let lines = 0, garbageRows = 0;
  for (let y = e.T - 1; y >= 0; y--) {
    if (e.board[y].every((c) => c !== null)) {
      if (e.board[y].some((c) => c === 'gb' || c === 'gbd')) garbageRows++;
      e.board.splice(y, 1);
      lines++;
    }
  }
  for (let i = 0; i < lines; i++) e.board.unshift(new Array<Cell>(e.W).fill(null));
  const allclear = lines > 0 && e.board.every((row) => row.every((c) => c === null));

  if (lines === 0 && allInBuffer && !e.o.nolockout) { topout(e, 'topout'); return; }

  const sent = computeAttack(e, lines, spin, type, allclear, garbageRows);
  const attacked = e.out.clears.length ? e.out.clears[e.out.clears.length - 1].attack > 0 : false;
  e.lastWasClear = lines > 0;
  e.lastWasAttack = sent > 0;

  // garbage entry on this lock: with combo blocking, not when this lock cleared lines or
  // produced attack (the attack BEFORE cancelling)
  const blocked = e.o.garbageblocking === 'combo blocking' && (lines > 0 || attacked);
  if (blocked) e.areLockedUntil = Math.max(e.areLockedUntil, e.frame + (e.o.garbagearebump ?? 12));
  else if (e.incoming.length) takeGarbage(e);
  if (!e.playing) return;

  const are = lines > 0 ? e.o.lineclear_are : e.o.are;
  if (are > 0) e.wait = are;
  else spawn(e);
  void hardDrop;
}

function baseAttack(lines: number, spin: SpinKind): number {
  const G = GARBAGE;
  if (spin === 'normal') return [G.TSPIN, G.TSPIN_SINGLE, G.TSPIN_DOUBLE, G.TSPIN_TRIPLE, G.TSPIN_QUAD, G.TSPIN_PENTA][Math.min(lines, 5)] ?? 0;
  if (spin === 'mini') return [G.TSPIN_MINI, G.TSPIN_MINI_SINGLE, G.TSPIN_MINI_DOUBLE, G.TSPIN_MINI_TRIPLE, G.TSPIN_MINI_QUAD][Math.min(lines, 4)] ?? 0;
  if (lines <= 0) return 0;
  if (lines >= 5) return G.PENTA + (lines - 5);
  return [0, G.SINGLE, G.DOUBLE, G.TRIPLE, G.QUAD][lines];
}

function scoreFor(lines: number, spin: SpinKind): number {
  const S = SCORING;
  if (spin === 'normal') return [S.TSPIN, S.TSPIN_SINGLE, S.TSPIN_DOUBLE, S.TSPIN_TRIPLE, S.TSPIN_QUAD, S.TSPIN_PENTA][Math.min(lines, 5)] ?? 0;
  if (spin === 'mini') return [S.TSPIN_MINI, S.TSPIN_MINI_SINGLE, S.TSPIN_MINI_DOUBLE, S.TSPIN_MINI_TRIPLE, S.TSPIN_MINI_QUAD][Math.min(lines, 4)] ?? 0;
  return [0, S.SINGLE, S.DOUBLE, S.TRIPLE, S.QUAD, S.PENTA][Math.min(lines, 5)] ?? 0;
}

function round(e: Engine2, v: number): number {
  const fl = Math.floor(v);
  // "rng" rounding only draws when there is a fraction to round
  if (e.o.roundmode === 'rng') return fl === v ? v : fl + (e.rngex.float() < v - fl ? 1 : 0);
  return fl;
}

function computeAttack(e: Engine2, lines: number, spin: SpinKind, type: PieceType, allclear: boolean, garbageRows: number): number {
  const o = e.o;
  let d = baseAttack(lines, spin);
  if (o.spinbonuses === 'handheld' && spin !== 'none' && type !== 't') d *= 0.5;
  // Quick Play: a plain single that starts a combo sends 1 (not in Expert / reversed mods)
  const reversedMod = (o.zenith_mods ?? []).some((m: string) => String(m).includes('_reversed'));
  if (o.zenith && !o.zenith_expert && !reversedMod && lines === 1 && spin === 'none' && e.combo === 0) d += 1;

  // back-to-back (its bonus is added BEFORE the combo multiplier — verified against captures)
  let a = 0;
  if (lines > 0) {
    if (lines >= 4 || spin === 'normal') a += 1;
    if (allclear) a += o.allclear_b2b ?? 0;
  }
  const surges: number[] = [];
  if (a > 0) {
    e.btb += a;
    const sends = o.allclear_b2b_sends || !(o.allclear_b2b === a && allclear);
    if (e.btb > 1 && sends) {
      if (o.b2bchaining && !o.b2bcharging) {
        const v = 1 + Math.log1p((e.btb - 1) * GARBAGE.BACKTOBACK_BONUS_LOG);
        d += GARBAGE.BACKTOBACK_BONUS * (Math.floor(v) + (e.btb === 2 ? 0 : (v % 1) / 3));
      } else {
        d += o.b2bextras && (lines >= 4 || (spin !== 'none' && lines > 0)) ? 2 : GARBAGE.BACKTOBACK_BONUS;
      }
    }
  } else if (lines > 0) {
    if (o.b2bcharging && e.btb > o.b2bcharge_at) {
      const s = Math.floor((e.btb - o.b2bcharge_at + o.b2bcharge_base) * e.gm);
      const third = Math.round(s / 3);
      surges.push(third, third, s - 2 * third);
    }
    e.btb = 0;
  }

  // combo
  if (lines > 0) {
    e.combo++;
    if (e.combo > 1) {
      if (o.combotable === 'multiplier') {
        d *= 1 + GARBAGE.COMBO_BONUS * (e.combo - 1);
        if (e.combo > 2) d = Math.max(d, Math.log1p(GARBAGE.COMBO_MINIFIER * (e.combo - 1) * GARBAGE.COMBO_MINIFIER_LOG));
      } else if (o.combotable !== 'none') {
        const tbl = GARBAGE.combotable[o.combotable] ?? GARBAGE.combotable['classic guideline'];
        d += tbl[Math.min(e.combo - 2, tbl.length - 1)] ?? 0;
      }
    }
  } else {
    e.combo = 0;
  }

  if (o.garbagespecialbonus && garbageRows > 0 && (lines >= 4 || spin === 'normal')) d += 1;

  let atk = lines > 0 || spin !== 'none' ? round(e, d * e.gm) : 0;
  if (o.garbageattackcap > 0) atk = Math.floor(Math.min(o.garbageattackcap, atk));

  // stats / score
  if (spin !== 'none') e.stats.tspins++;
  e.stats.lines += lines;
  e.stats.garbage.cleared += garbageRows;
  e.stats.combo = e.combo; e.stats.topcombo = Math.max(e.stats.topcombo, e.combo);
  e.stats.btb = e.btb; e.stats.topbtb = Math.max(e.stats.topbtb, e.btb);
  if (lines > 0 || spin !== 'none') {
    let sc = scoreFor(lines, spin);
    if (e.btb > 1 && a > 0) sc *= SCORING.BACKTOBACK_MULTIPLIER;
    sc += SCORING.COMBO * Math.max(0, e.combo - 1);
    e.stats.score += Math.round(sc * e.stats.level);
  }

  let total = 0;
  const send = (s: number) => { if (s > 0) total += fightLines(e, s); };
  send(atk);
  for (const s of surges) send(s);
  if (allclear && o.allclears) {
    e.stats.allclears++;
    e.stats.score += SCORING.ALL_CLEAR * e.stats.level;
    send(round(e, o.allclear_garbage * e.gm));
  }
  e.out.clears.push({ lines, spin, type, allclear, combo: e.combo, b2b: e.btb, attack: atk, sent: total });
  return total;
}

/** cancel incoming garbage first, send the rest; returns the amount sent */
function fightLines(e: Engine2, s: number): number {
  e.stats.garbage.attack += s;
  if (e.o.garbageblocking !== 'none') {
    // extra cancelling power that is not sent: cancel multiplier and the opener phase
    let extra = Math.floor((e.o.cancelmultiplier ?? 1) * s - s);
    const pending = e.incoming.reduce((a, q) => a + q.amt, 0) + e.areEntries.length;
    if (e.stats.piecesplaced <= (e.o.openerphase ?? 0) && pending >= e.stats.garbage.sent) extra += s;
    let cancelled = 0;
    // rows already waiting to rise (continuous entry) go first, then the queue
    while ((s > 0 || extra > 0) && e.areEntries.length) {
      e.areEntries.shift();
      if (s > 0) s--; else extra--;
      cancelled++;
    }
    while ((s > 0 || extra > 0) && e.incoming.length) {
      const q = e.incoming[0];
      q.amt--;
      if (s > 0) s--; else extra--;
      cancelled++;
      if (q.amt <= 0) {
        e.incoming.shift();
        if (e.rngex.float() < (e.o.messiness_change ?? 1)) { rerollColumn(e); e.changedColumn = true; }
      }
    }
    e.cancelstreak += cancelled;
  }
  if (s > 0) { e.stats.garbage.sent += s; e.out.attacks.push(s); }
  return s;
}

// ---------------------------------------------------------------------------
// garbage receiving
// ---------------------------------------------------------------------------
/**
 * Frames an incoming attack waits before it may enter the board: it becomes active when it
 * "hits" (garbagespeed frames after arriving), then goes through two warning phases of
 * garbagephase frames each when garbagephase >= 1. HIT_OFFSET: the activation is processed after
 * the frame's lock, so a lock on the hit frame itself can't take it yet.
 */
export let HIT_OFFSET = 20; // total wait = garbagespeed + 20 ≈ 40 frames: measured with tools/verify (36–41 tie)
export function setGarbageDelay(f: number): void { HIT_OFFSET = f; }
function garbageDelay(e: Engine2): number {
  // Quick Play: the attack "hits" garbagespeed+1 frames after arriving, then spends `delay`
  // frames in caution and `delay` in danger; delay = 150 - 15 per floor (from server states)
  if (e.o.zenith) return (e.o.garbagespeed ?? 20) + 1 + 2 * zenithDelay(e);
  const phase = e.o.garbagephase ?? 0;
  return (e.o.garbagespeed ?? 20) + (phase >= 1 ? 2 * phase : 0) + HIT_OFFSET;
}

export function zenithDelay(e: Engine2): number { return Math.max(0, 150 - 15 * (e.floor - 1)); }

/** record an attack we sent to a target (with its interaction id) so passthrough can cancel against it */
export function noteOutgoing(e: Engine2, target: number, iid: number, amt: number): void {
  if (amt > 0) e.outgoing.push({ target, iid, amt });
}

/**
 * Receive an attack. With passthrough "zero", attacks that cross in flight cancel each other:
 * our attacks to the sender that it had not acknowledged when it attacked (iid > ackiid)
 * are subtracted from the incoming amount (and consumed).
 */
export function receiveGarbage2(e: Engine2, amt: number, column: number | null = null, from?: { gameid: number; ackiid: number; zthalt?: number }): void {
  if (from && (e.o.passthrough ?? 'zero') === 'zero') {
    e.outgoing = e.outgoing.filter((x) => !(x.target === from.gameid && x.iid <= from.ackiid));
    for (const x of e.outgoing) {
      if (amt <= 0) break;
      if (x.target !== from.gameid || x.amt <= 0) continue;
      const c = Math.min(x.amt, amt);
      x.amt -= c; amt -= c;
    }
    e.outgoing = e.outgoing.filter((x) => x.amt > 0);
  }
  if (!e.o.zenith) {
    if (amt > 0) { e.incoming.push({ amt, column, readyAt: e.frame + garbageDelay(e) }); e.stats.garbage.received += amt; }
    return;
  }
  // Quick Play: attacks from players far below hit harder, cancelling a lot makes them heavier
  let v = amt;
  const alt = e.altitude;
  const theirs = Math.max(Math.min(3500, from?.zthalt ?? alt), Math.min(2000, alt - 1000));
  if (theirs < alt) v *= 1 + (0.004 * (alt - theirs) ** 2) / (alt + theirs);
  const bumped = v + 0.001 * e.cancelstreak ** 2;
  let cap = FATIGUE_CAP[e.floor] ?? Infinity;
  if (e.windupUntil >= e.frame) cap = Math.min(6, cap);
  v = Math.max(v, Math.min(bumped, cap));
  let delay = zenithDelay(e);
  if (e.cancelstreak >= 25) delay = Math.floor(delay / 2);
  if (e.grace > 8) v *= 1 - 0.05 * (e.grace - 8);
  v = round(e, v * (e.o.receivemultiplier ?? 1));
  if (v <= 0) return;
  // attacks wait for the end of the frame, where those of one sender are merged
  e.hesitated.push({ amt: v, column, delay, gameid: from?.gameid ?? null });
}

/** Quick Play: cap of the cancel-fatigue bump, by floor */
const FATIGUE_CAP = [4, 4, 5, 6, 7, 8, 9, 10, Infinity, Infinity, Infinity];

/** queue an attack: it hits garbagespeed+1 frames from now, then waits caution + danger */
function queueIncoming(e: Engine2, amt: number, column: number | null, delay: number): void {
  e.stats.garbage.received += amt;
  e.incoming.push({ amt, column, readyAt: e.frame + (e.o.garbagespeed ?? 20) + 1 + 2 * delay });
}

/** Quick Play: big attacks (>= 8) are split in up to 4 parts that arrive one after another */
function explodeAttack(e: Engine2, h: { amt: number; column: number | null; delay: number }): void {
  let size = 16;
  if (e.altitude >= 4000) size += Math.floor((e.altitude - 3500) / 500);
  const base = Math.floor(size / 4), rest = size - 4 * base;
  const parts = [base, base, base, base];
  for (let i = 0; i < rest; i++) parts[3 - i]++;
  const chunks: number[] = [];
  let left = h.amt;
  for (let i = 0; chunks.length < parts.length && left; i++) { const c = Math.min(parts[i], left); left -= c; chunks.push(c); }
  const windup = 120 + 30 * chunks.length;
  let start = e.frame;
  if (e.windupUntil > e.frame) { start = e.windupUntil; e.windupUntil += windup; } else e.windupUntil = e.frame + windup;
  chunks.forEach((amt, n) => e.arrivals.push({ at: start + 60 + 30 * n, amt, column: h.column, delay: h.delay }));
}

/** end-of-frame garbage bookkeeping: exploded parts arriving, hesitated attacks merging */
function processArrivals(e: Engine2): void {
  if (e.arrivals.length) {
    const due = e.arrivals.filter((a) => a.at <= e.frame);
    if (due.length) {
      e.arrivals = e.arrivals.filter((a) => a.at > e.frame);
      for (const a of due) queueIncoming(e, a.amt, a.column, a.delay);
    }
  }
  if (!e.hesitated.length) return;
  const groups = new Map<number, { amt: number; column: number | null; delay: number }>();
  const solo: { amt: number; column: number | null; delay: number }[] = [];
  for (const h of e.hesitated) {
    if (h.gameid === null) { solo.push(h); continue; }
    const g = groups.get(h.gameid);
    if (g) g.amt += h.amt; else groups.set(h.gameid, { amt: h.amt, column: h.column, delay: h.delay });
  }
  e.hesitated.length = 0;
  for (const h of [...solo, ...groups.values()]) {
    if (h.amt >= (e.o.zenith_volatile ? 16 : 8)) explodeAttack(e, h);
    else queueIncoming(e, h.amt, h.column, h.delay);
  }
}

function rerollColumn(e: Engine2): number {
  const width = e.W - e.o.garbageholesize + 1;
  const favor = e.o.garbagefavor ?? 0;
  if (favor !== 0) return favoredColumn(e, width, favor);
  const edge = e.o.messiness_center ? Math.round(e.W / 5) : 0;
  let c: number;
  if (e.o.messiness_nosame && e.lastColumn !== null) {
    // pick among the other columns: draw one fewer and skip over the last column
    c = edge + Math.floor(e.rngex.float() * (width - 1 - 2 * edge));
    if (c >= e.lastColumn) c++;
  } else {
    c = edge + Math.floor(e.rngex.float() * (width - 2 * edge));
  }
  e.lastColumn = c;
  return c;
}

/**
 * garbagefavor: columns are ranked by how tall the stack is there (and how far they are from the
 * current garbage hole), with a little noise, and the ranks get linearly decreasing weights.
 */
function favoredColumn(e: Engine2, width: number, favor: number): number {
  // hole of the lowest row that still has an empty cell, if that row is garbage
  let hole = -1;
  for (let y = e.T - 1; y >= 0; y--) {
    const row = e.board[y];
    const empty = row.indexOf(null);
    if (empty === -1) continue;
    if (row.some((c) => c === 'gb')) hole = empty;
    break;
  }
  const ranked: { col: number; key: number; cum: number }[] = [];
  for (let x = 0; x < e.W; x++) {
    let top = -1;
    for (let y = 0; y < e.T; y++) if (e.board[y][x] !== null) { top = y; break; }
    const key = top === -1 ? 0.1 * e.rngex.float() : (e.T - top) + 5 * (hole === -1 ? 0 : Math.abs(x - hole)) + 0.1 * e.rngex.float();
    ranked.push({ col: x, key, cum: 0 });
  }
  ranked.sort((a, b) => a.key - b.key);
  const edge = Math.round(e.W / 5);
  let total = 0;
  for (let i = 0; i < ranked.length; i++) {
    let w = Math.max(0, 10 + favor + i * ((20 - 2 * (10 + favor)) / 9));
    if (e.o.messiness_nosame && e.lastColumn === ranked[i].col) w = 0;
    if (e.o.messiness_center && (ranked[i].col < edge || ranked[i].col >= width - edge)) w = 0;
    ranked[i].cum = total + w;
    total += w;
  }
  const pick = e.rngex.float() * total;
  for (const r of ranked) if (r.cum !== 0 && pick <= r.cum) { e.lastColumn = r.col; return r.col; }
  return 0;
}


/** the per-tank cap grows by garbagecapincrease per second after garbagecapmargin */
function garbageCap(e: Engine2): number {
  const inc = e.o.garbagecapincrease ?? 0;
  return (e.o.garbagecap ?? 8) + (inc / 60) * Math.max(0, e.frame - (e.o.garbagecapmargin ?? 0));
}

function takeGarbage(e: Engine2): void {
  const budget = Math.floor(Math.min(garbageCap(e), e.o.garbagecapmax));
  // only entries past their warning phase can enter; the rest wait (and keep their order)
  const waiting = e.incoming.filter((q) => q.readyAt > e.frame);
  e.incoming = e.incoming.filter((q) => q.readyAt <= e.frame);
  // Quick Play: targeting grace makes the garbage cleaner
  let change = e.o.messiness_change ?? 1, inner = e.o.messiness_inner ?? 0;
  if (e.o.zenith && !e.o.zenith_messy) {
    change = Math.max(0, change - 0.0375 * e.grace);
    inner = Math.max(0, inner - 0.015 * e.grace);
  }
  const continuous = e.o.garbageentry === 'continuous';
  for (let n = 0; n < budget && e.incoming.length && e.playing; n++) {
    const q = e.incoming[0];
    q.amt--;
    // hole column: the entry's own column, else the last one; the RNG draw for "messiness_inner"
    // only happens once there is a last column (the order of draws matters for determinism)
    let col = e.lastColumn;
    if (q.column !== null) col = q.column;
    else if (col === null || e.rngex.float() < inner) {
      if (!e.changedColumn) { col = rerollColumn(e); e.changedColumn = true; }
    }
    if (continuous) {
      // the row waits in the garbage-ARE queue and rises later, one every garbageare frames
      e.areEntries.push(col ?? 0);
      e.areLockedUntil = Math.max(e.areLockedUntil, e.frame + (e.o.garbageare ?? 5));
    } else {
      pushGarbageRow(e, col ?? 0);
      e.cancelstreak = Math.max(0, e.cancelstreak - 3);
    }
    e.changedColumn = false;
    if (q.amt <= 0) {
      e.incoming.shift();
      // finishing an attack may move the hole for the next one
      if (e.rngex.float() < change) { rerollColumn(e); e.changedColumn = true; }
    }
  }
  e.incoming.push(...waiting);
}

/** continuous garbage entry: raise one queued row when the garbage ARE allows it */
function processGarbageAre(e: Engine2): void {
  if (!e.areEntries.length || e.wait > 0 || e.frame < e.areLockedUntil) return;
  const col = e.areEntries.shift()!;
  pushGarbageRow(e, col);
  e.cancelstreak = Math.max(0, e.cancelstreak - 3);
  e.areLockedUntil = e.frame + (e.o.garbageare ?? 5);
}

function pushGarbageRow(e: Engine2, col: number): void {
  if (e.board[0].some((c) => c !== null)) { topout(e, 'garbagesmash'); return; }
  const row = new Array<Cell>(e.W).fill('gb');
  for (let k = 0; k < e.o.garbageholesize; k++) row[(col + k) % e.W] = null;
  e.board.shift();
  e.board.push(row);
  const f = e.falling;
  if (f && !legal(e, f.type, f.x, f.y, f.r)) {
    f.y -= 1;
    if (!legal(e, f.type, f.x, f.y, f.r)) topout(e, 'garbagesmash');
  }
}

// ---------------------------------------------------------------------------
// public API
// ---------------------------------------------------------------------------
export function startEngine(e: Engine2): void {
  e.playing = true;
  spawn(e);
}

/** apply one key event (wire key names), in the order they happened */
export function applyKey(e: Engine2, key: string, down: boolean, subframe = 0): void {
  if (!e.playing) return;
  if (subframe > e.subframe) { advance(e, subframe - e.subframe); e.subframe = subframe; }
  if (!e.playing) return;
  if (down) e.stats.inputs++;
  switch (key) {
    case 'moveLeft': case 'moveRight': {
      const dir: -1 | 1 = key === 'moveLeft' ? -1 : 1;
      const s = dir === -1 ? e.l : e.r;
      const other = dir === -1 ? e.r : e.l;
      if (down) {
        s.held = true; s.das = 0; s.arr = e.o.arr; e.lastshift = dir;
        if (e.falling) { e.falling.keys++; tryShift(e, dir); }
      } else {
        s.held = false; s.das = 0;
        if (other.held) e.lastshift = (dir === -1 ? 1 : -1);
        if (e.o.cancel) { other.das = 0; other.arr = e.o.arr; }
      }
      break;
    }
    case 'softDrop': e.softdrop = down; break;
    case 'rotateCW': if (down && e.falling) tryRotate(e, 1); break;
    case 'rotateCCW': if (down && e.falling) tryRotate(e, -1); break;
    case 'rotate180': if (down && e.falling) tryRotate(e, 2); break;
    case 'hardDrop': if (down) hardDrop(e); break;
    case 'hold': if (down) doHold(e); break;
  }
}

function hardDrop(e: Engine2): void {
  const f = e.falling;
  if (!f || !e.o.allow_harddrop || f.safelock > 0) return;
  const start = Math.ceil(f.y);
  slam(e, f);
  const dist = Math.ceil(f.y) - start;
  if (dist > 0) { e.stats.score += dist * SCORING.HARDDROP; f.spin = 'none'; f.kick = -1; }
  e.out.harddrop = true;
  lock(e, true);
}

function doHold(e: Engine2): void {
  const f = e.falling;
  if (!f || e.holdLocked) return;
  const cur = f.type;
  const held = e.hold;
  e.lastWall = f.wall;
  e.hold = cur;
  e.stats.holds++;
  e.holdLocked = !e.o.infinite_hold;
  e.falling = null;
  spawn(e, held ?? undefined);
}

/** advance one frame (after this frame's key events) */
export function step(e: Engine2): void {
  if (!e.playing) return;
  if (e.wait > 0) {
    e.wait--;
    if (e.wait <= 0) spawn(e);
  } else if (e.falling) {
    advance(e, 1 - e.subframe);
  }
  if (e.playing) processGarbageAre(e);
  if (e.playing) processArrivals(e);
  e.subframe = 0;
  e.frame++;
  if (e.o.gincrease && e.frame > e.o.gmargin) e.g += e.o.gincrease / 60;
  if (e.o.garbageincrease && e.frame > e.o.garbagemargin) e.gm += e.o.garbageincrease / 60;
  e.stats.currentTime = e.frame;
  const sec = e.frame / 60;
  if (sec > 0) { e.stats.pps = e.stats.piecesplaced / sec; e.stats.apm = (e.stats.garbage.attack / sec) * 60; }
}

/** simulate a fraction of a frame: shifting, then gravity / locking */
function advance(e: Engine2, d: number): void {
  if (d <= 0 || e.wait > 0 || !e.falling) return;
  processShift(e, d);
  if (e.falling) processFall(e, d);
}

/** clear the per-step event buffer (call before applying a frame's keys) */
export function resetOut(e: Engine2): void {
  e.out.clears.length = 0; e.out.attacks.length = 0; e.out.harddrop = false; e.out.placed = 0;
}

/** where the falling piece would land (for the ghost) */
export function ghostY(e: Engine2): number | null {
  const f = e.falling;
  if (!f) return null;
  let y = Math.ceil(f.y);
  while (legal(e, f.type, f.x, y + 1, f.r)) y++;
  return y;
}

/**
 * Load a server game state (the `game` object of game.replay.state) into the engine, so
 * tools/verify can resynchronise at each checkpoint. Only the fields the engine models are read.
 */
export function loadServerState(e: Engine2, g: any, frame: number): void {
  if (Array.isArray(g.board)) e.board = g.board.map((r: any[]) => r.map((c) => (c ? String(c) : null)));
  e.T = e.board.length;
  e.bag = [...(g.bag ?? [])];
  e.hold = g.hold ?? null; e.holdLocked = !!g.holdlocked;
  if (typeof g.rng === 'number') e.rng.seed = g.rng;
  if (typeof g.rngex === 'number') e.rngex.seed = g.rngex;
  const f = g.falling;
  e.falling = f && f.type ? {
    type: f.type, x: f.x, y: f.y, r: f.r, hy: f.hy, locking: f.locking ?? 0, lockresets: f.lockresets ?? 0,
    rotresets: f.rotresets ?? 0, totalRotations: g.totalRotations ?? 0, safelock: f.safelock ?? 0,
    spin: 'none', kick: f.kick ?? -1, irs: f.irs ?? 0, keys: f.keys ?? 0, wall: !!((f.flags ?? 0) & WALL_FLAG),
  } : null;
  const sh = (s: any) => ({ held: !!s?.held, das: s?.das ?? 0, arr: s?.arr ?? 0 });
  e.l = sh(g.lShift); e.r = sh(g.rShift); e.lastshift = g.lastshift === 1 ? 1 : -1;
  e.softdrop = !!g.inputSoftdrop;
  if (typeof g.g === 'number') e.g = g.g;
  e.frame = frame;
  const st = g.stats ?? {};
  e.combo = st.combo ?? 0; e.btb = st.btb ?? 0;
  e.lastWasClear = !!g.lastwasclear; e.lastWasAttack = !!g.lastwasattack;
  e.lastColumn = g.lastcolumn ?? null; e.changedColumn = !!g.haschangedcolumn;
  e.floor = st.zenith?.floor ?? e.floor;
  e.grace = st.zenith?.targetinggrace ?? e.grace;
  e.cancelstreak = g.cancelstreak ?? e.cancelstreak;
  e.altitude = st.zenith?.altitude ?? e.altitude;
  e.windupUntil = g.windupwaituntil ?? 0;
  e.hesitated = (g.hesitatedattacks ?? []).map((h: any) => ({ amt: h.amt, column: h.column ?? null, delay: h.delay ?? zenithDelay(e), gameid: h.gameid ?? null }));
  e.arrivals = wfArrivals(g, frame);
  e.areLockedUntil = g.garbagearelockeduntil ?? 0;
  e.areEntries = (g.garbageareentries ?? []).map((x: any) => (Array.isArray(x.column) ? x.column[0] : x.column ?? 0));
  e.stats.piecesplaced = st.piecesplaced ?? e.stats.piecesplaced;
  e.stats.lines = st.lines ?? e.stats.lines;
  e.stats.garbage.received = st.garbage?.received ?? e.stats.garbage.received;
  e.stats.garbage.attack = st.garbage?.attack ?? e.stats.garbage.attack;
  e.stats.garbage.sent = st.garbage?.sent ?? e.stats.garbage.sent;
  e.wait = 0;
  // pending garbage: when can each entry enter the board?
  const wf: any[] = g.waitingframes ?? [];
  const delay = (d: any) => d.delay ?? zenithDelay(e);
  e.incoming = (g.impendingdamage ?? []).filter((d: any) => d.amt > 0).map((d: any) => {
    let readyAt = 0;
    if (d.status !== 'spawn') {
      const w = wf.find((x) => x.type === 'process-garbage-status' && x.data?.id === d.id);
      const hit = wf.find((x) => x.type === 'incoming-attack-hit' && x.data?.gid === d.id);
      if (w) readyAt = d.status === 'danger' ? w.target : w.target + delay(d);
      else if (hit) readyAt = hit.target + 2 * delay(d);
      else readyAt = frame + 2 * delay(d);
    }
    return { amt: d.amt, column: null, readyAt };
  });
}

/** exploded attack parts still in flight in a server state (waiting frames) */
function wfArrivals(g: any, frame: number): { at: number; amt: number; column: number | null; delay: number }[] {
  const out: { at: number; amt: number; column: number | null; delay: number }[] = [];
  for (const w of g.waitingframes ?? []) {
    if (w.type === 'process-exploded-attack') out.push({ at: w.target, amt: w.data.amt, column: w.data.column ?? null, delay: w.data.delay ?? 150 });
    else if (w.type === 'start-explode-attack') (w.data ?? []).forEach((c: any, n: number) => out.push({ at: w.target + 60 + 30 * n, amt: c.amt, column: c.column ?? null, delay: c.delay ?? 150 }));
  }
  void frame;
  return out;
}
