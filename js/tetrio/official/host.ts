/**
 * Runs the official TETR.IO game core (js/tetrio/official/core.js, used with permission from osk)
 * headless, the way the TETR.IO server does: no graphics or sound, the game advanced one frame at a
 * time by us. Because it is the same simulation the server runs, its replay (with the periodic
 * "full" snapshots the server checks) is exactly what the official client would send.
 */
import { createCore, GLOBAL_NAMES } from './core.js';

/** a do-nothing value for client-only globals (rendering, sound, DOM): any use returns itself */
function blackhole(): any {
  const fn = function () { return p; };
  const p: any = new Proxy(fn, {
    get(_t, k) {
      if (k === Symbol.toPrimitive || k === 'valueOf') return () => 0;
      if (k === 'toString') return () => '';
      if (k === Symbol.iterator) return function* () { /* empty */ };
      if (k === 'then') return undefined;
      return p;
    },
    set() { return true; },
    apply() { return p; },
    construct() { return p; },
    has() { return false; },
  });
  return p;
}

const typeName = (e: unknown): string => {
  const t = Object.prototype.toString.call(e);
  return t.substring(8, t.length - 1).toLowerCase();
};

/** shallow equality with the same prototype (option values against their defaults) */
function strictShallowEqual(a: any, b: any): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return a !== a && b !== b;
  if (Object.getPrototypeOf(a) !== Object.getPrototypeOf(b)) return false;
  if (Array.isArray(a)) return a.length === b.length && a.every((v: any, i: number) => v === b[i]);
  const ka = Object.keys(a), kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k) => Object.prototype.hasOwnProperty.call(b, k) && a[k] === b[k]);
}

export interface CoreHandling { arr: number; das: number; dcd: number; sdf: number; safelock: boolean; cancel: boolean; may20g: boolean; irs: string; ihs: string }

let core: ReturnType<typeof createCore> | null = null;
function getCore(): ReturnType<typeof createCore> {
  if (core) return core;
  const g: Record<string, any> = {};
  for (const n of GLOBAL_NAMES) g[n] = blackhole();
  g.C = typeName;                                                    // type-of helper
  g.c = { mode: 'production' };                                      // build config (unknown options only warn)
  // web APIs the bundled msgpackr / Buffer look for: the real ones, or undefined (never a stub)
  const gt = globalThis as any;
  for (const n of ['btoa', 'atob', 'crypto', 'TextEncoder', 'TextDecoder', 'Response']) g[n] = gt[n];
  g.Sentry = undefined;
  g.Vt = (e: unknown) => (e === undefined ? e : JSON.parse(JSON.stringify(e))); // deep clone
  g.jt = () => false;                                                // "is the server build"
  g.Xt = (f: () => void) => f();                                     // OnClient (skipped when headless)
  g.qt = () => { /* OnServer in the client build */ };
  g.Rt = (ms: number) => new Promise((r) => setTimeout(r, ms));
  g.no = 0; g.la = 0; g.pr = null;
  g.at = {
    handling: { arr: 2, das: 10, dcd: 0, sdf: 6, safelock: true, cancel: false, may20g: true, irs: 'tap', ihs: 'tap' },
    video: { graphics: 'minimal', actiontext: 'off', siren: false, bounciness: 1, nozenithanim: true },
    volume: { music: 0, zenithrank: false }, controls: { custom: {}, style: 'guideline' }, gameoptions: {},
  };
  g.performance = { now: () => Date.now() };
  g.localStorage = { getItem: () => null, setItem: () => { /* none */ } };
  g.document = blackhole();
  const t0 = Date.now();
  core = createCore(g);
  console.log(`official core ready in ${Date.now() - t0} ms`);
  return core;
}

/** load the core ahead of time (it is big: doing it when a game starts would stall the game) */
export function warmupOfficialCore(): void { getCore(); }

export interface ReplayChunk { gameid: number; frames: { frame: number; type: string; data: any }[]; provisioned: number }

/**
 * One game. Feed it inputs with key()/ige(), call frame() 60 times a second; it hands replay chunks
 * (to forward to the server as game.replay) to the onReplay callback.
 */
export class OfficialGame {
  readonly g: any;
  private pending: { frame: number; type: string; data: any }[] = [];

  constructor(options: Record<string, any>, onReplay?: (chunk: ReplayChunk) => void) {
    const { createGame } = getCore();
    const t0 = Date.now();
    this.g = createGame('pipe', {});
    this.g.setHeadless(true);
    this.g.setGame(JSON.parse(JSON.stringify(options)), {});
    console.log(`official game created in ${Date.now() - t0} ms`);
    if (onReplay) this.g.bindRollingReplay((c: ReplayChunk) => onReplay(c));
  }

  /** the live game state (board, falling, bag, stats...) — same shape as the server's states */
  get state(): any { return this.g.state; }
  get options(): any { return this.g.options; }
  get frameNo(): number { return this.g.getFrame(); }
  get playing(): boolean { return this.g.isPlaying(); }

  start(): void { this.g.startGame(); }

  /** a key event in the current frame; subframe 0..0.9 (tenths) is when within the frame it happened */
  key(key: string, down: boolean, subframe = 0): void {
    this.pending.push({ frame: this.frameNo, type: down ? 'keydown' : 'keyup', data: { key, subframe: Math.max(0, Math.min(0.9, Math.floor(subframe * 10) / 10)) } });
  }

  /** an in-game event from the server (game.replay.ige), applied in the current frame */
  ige(data: any): void { this.pending.push({ frame: this.frameNo, type: 'ige', data }); }

  /** advance one frame */
  frame(): void {
    if (!this.playing && this.g.isStarted()) return;
    const f = this.frameNo;
    this.g.source.Pipe({ frames: this.pending, provisioned: f + 1 });
    this.pending = [];
    this.g.doFrame();
  }

  /** server state to resume from (scoping in) */
  inject(state: { frame: number; game: any; overrides?: any }): void {
    this.g.injectState(JSON.parse(JSON.stringify({ overrides: {}, ...state })));
  }

  on(ev: string, fn: (...a: any[]) => void): void { this.g.on(ev, fn); }
  end(reason = 'drop'): void { this.g.end(reason); }
  destroy(): void { try { this.g.destroy(); } catch { /* already gone */ } }
}

/**
 * Encode a game.replay payload ({gameid, provisioned, frames}) with the official network codec,
 * exactly as the web client does (msgpack with the official binary structs).
 */
export function packReplay(gameid: number, provisioned: number, frames: unknown[]): Uint8Array {
  return getCore().packReplay(gameid, provisioned, JSON.parse(JSON.stringify(frames)));
}

/** the game constants (pieces, kicks, colours, garbage table...) of the official client */
export function officialConstants(): any { return getCore().Constants; }
