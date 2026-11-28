/**
 * Runtime globals for QuickJS (injected first into the bundle).
 * Provides the bits of the Node/browser environment that tetrio-tui's code expects:
 * Buffer, TextEncoder/TextDecoder, timers, process, structuredClone, console, performance.
 */
import { Buffer as BufferPolyfill } from 'buffer';

const g = globalThis as any;

// --- Buffer -------------------------------------------------------------
if (!g.Buffer) g.Buffer = BufferPolyfill;

// --- TextEncoder / TextDecoder (UTF-8 only) ------------------------------
if (!g.TextEncoder) {
  g.TextEncoder = class TextEncoder {
    readonly encoding = 'utf-8';
    encode(s = ''): Uint8Array {
      const out: number[] = [];
      for (let i = 0; i < s.length; i++) {
        let c = s.charCodeAt(i);
        if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
          const d = s.charCodeAt(i + 1);
          if (d >= 0xdc00 && d <= 0xdfff) { c = 0x10000 + ((c - 0xd800) << 10) + (d - 0xdc00); i++; }
        }
        if (c < 0x80) out.push(c);
        else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
        else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
        else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
      }
      return new Uint8Array(out);
    }
    encodeInto(s: string, dest: Uint8Array) {
      const b = this.encode(s);
      const n = Math.min(b.length, dest.length);
      dest.set(b.subarray(0, n));
      return { read: s.length, written: n };
    }
  };
}
if (!g.TextDecoder) {
  g.TextDecoder = class TextDecoder {
    readonly encoding = 'utf-8';
    decode(input?: ArrayBuffer | ArrayBufferView): string {
      if (!input) return '';
      const b = input instanceof ArrayBuffer ? new Uint8Array(input) : new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
      let s = '';
      for (let i = 0; i < b.length;) {
        const c = b[i++];
        let cp: number;
        if (c < 0x80) cp = c;
        else if (c < 0xe0) cp = ((c & 31) << 6) | (b[i++] & 63);
        else if (c < 0xf0) cp = ((c & 15) << 12) | ((b[i++] & 63) << 6) | (b[i++] & 63);
        else cp = ((c & 7) << 18) | ((b[i++] & 63) << 12) | ((b[i++] & 63) << 6) | (b[i++] & 63);
        s += String.fromCodePoint(cp);
      }
      return s;
    }
  };
}

// --- timers (driven by the frame loop via __runTimers) -------------------
interface Timer { id: number; at: number; fn: (...a: unknown[]) => void; args: unknown[]; every: number }
const timers = new Map<number, Timer>();
let nextTimerId = 1;
const now = (): number => (g.N3DS ? g.N3DS.now() : Date.now());

function addTimer(fn: (...a: unknown[]) => void, ms: number, args: unknown[], every: boolean): number {
  const id = nextTimerId++;
  const delay = Math.max(0, Number(ms) || 0);
  timers.set(id, { id, at: now() + delay, fn, args, every: every ? Math.max(1, delay) : 0 });
  return id;
}
g.setTimeout = (fn: (...a: unknown[]) => void, ms?: number, ...args: unknown[]) => addTimer(fn, ms ?? 0, args, false);
g.setInterval = (fn: (...a: unknown[]) => void, ms?: number, ...args: unknown[]) => addTimer(fn, ms ?? 0, args, true);
g.clearTimeout = g.clearInterval = (id: unknown) => {
  if (typeof id === 'number') timers.delete(id);
};
g.setImmediate = (fn: (...a: unknown[]) => void, ...args: unknown[]) => addTimer(fn, 0, args, false);
g.queueMicrotask = g.queueMicrotask ?? ((fn: () => void) => { Promise.resolve().then(fn); });

/** Run due timers. Called once per frame by the app loop. */
g.__runTimers = (): void => {
  const t = now();
  const due = [...timers.values()].filter((x) => x.at <= t).sort((a, b) => a.at - b.at);
  for (const tm of due) {
    if (!timers.has(tm.id)) continue;
    if (tm.every) tm.at = t + tm.every;
    else timers.delete(tm.id);
    try { tm.fn(...tm.args); } catch (e) { g.console.error('timer error', e); }
  }
};

// --- process / misc --------------------------------------------------------
if (!g.process) g.process = { env: {}, argv: [], pid: 1, platform: '3ds', exit: () => g.N3DS?.exit(), nextTick: (fn: () => void, ...a: unknown[]) => Promise.resolve().then(() => fn(...(a as []))) };
if (!g.structuredClone) g.structuredClone = (v: unknown) => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
if (!g.performance) g.performance = { now };

// --- console -> native log ----------------------------------------------
function fmt(a: unknown): string {
  if (typeof a === 'string') return a;
  if (a instanceof Error) return `${a.name}: ${a.message}\n${a.stack ?? ''}`;
  try { return JSON.stringify(a); } catch { return String(a); }
}
const logLines: string[] = [];
g.__logLines = logLines;
function log(level: string, args: unknown[]): void {
  const line = `[${level}] ${args.map(fmt).join(' ')}`;
  logLines.push(line);
  if (logLines.length > 60) logLines.shift();
  if (g.N3DS?.log) g.N3DS.log(line);
  else if (g.print) g.print(line);
}
g.console = {
  log: (...a: unknown[]) => log('log', a),
  info: (...a: unknown[]) => log('info', a),
  warn: (...a: unknown[]) => log('warn', a),
  error: (...a: unknown[]) => log('error', a),
  debug: () => {},
};
