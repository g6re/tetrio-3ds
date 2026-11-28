/**
 * Networking on top of the native non-blocking TCP/TLS sockets (N3DS.net*):
 *   - Socket: polled once per frame by __pollNet()
 *   - fetch(): minimal HTTP/1.1 client (Content-Length / chunked / until-close bodies)
 *   - WebSocket: RFC 6455 client with the `ws` package's EventEmitter API (on/send/close/readyState)
 */
import { EventEmitter } from 'events';

declare const N3DS: any;

export const USER_AGENT = 'Mozilla/5.0 (Nintendo 3DS; tetrio-3ds) AppleWebKit/537.36';

// ---------------------------------------------------------------------------
// raw sockets
// ---------------------------------------------------------------------------

type SockState = 'connecting' | 'open' | 'closed' | 'error';

export class Socket {
  id: number;
  state: SockState = 'connecting';
  error = '';
  onopen: (() => void) | null = null;
  ondata: ((d: Uint8Array) => void) | null = null;
  onclose: ((err?: string) => void) | null = null;
  private pending: Uint8Array[] = [];

  constructor(public host: string, public port: number, public tls: boolean) {
    this.id = N3DS.netOpen(host, port, tls);
    sockets.add(this);
  }

  send(data: Uint8Array): void {
    if (this.state === 'connecting') { this.pending.push(data); return; }
    if (this.state !== 'open') return;
    N3DS.netSend(this.id, data);
  }

  close(): void {
    if (!sockets.has(this)) return;
    sockets.delete(this);
    N3DS.netClose(this.id);
    if (this.state === 'open' || this.state === 'connecting') {
      this.state = 'closed';
      this.onclose?.();
    }
  }

  /** @internal advance state, deliver data */
  poll(): void {
    const st = N3DS.netPoll(this.id);
    if (this.state === 'connecting' && st === 1) {
      this.state = 'open';
      for (const p of this.pending) N3DS.netSend(this.id, p);
      this.pending = [];
      this.onopen?.();
    }
    const data = N3DS.netRecv(this.id);
    if (data && data.byteLength) this.ondata?.(new Uint8Array(data));
    if (st === 2 || st === -1) {
      this.state = st === 2 ? 'closed' : 'error';
      this.error = st === -1 ? N3DS.netError(this.id) : '';
      sockets.delete(this);
      N3DS.netClose(this.id);
      this.onclose?.(this.error || undefined);
    }
  }
}

const sockets = new Set<Socket>();

/** Poll every live socket. Called once per frame. */
export function pollNet(): void {
  for (const s of [...sockets]) {
    try { s.poll(); } catch (e) { console.error('socket poll', e); }
  }
}
(globalThis as any).__pollNet = pollNet;

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

export interface ParsedUrl { secure: boolean; host: string; port: number; path: string }

export function parseUrl(url: string): ParsedUrl {
  const m = /^(https?|wss?):\/\/([^/:?#]+)(?::(\d+))?([^#]*)/i.exec(url);
  if (!m) throw new Error(`bad url: ${url}`);
  const scheme = m[1].toLowerCase();
  const secure = scheme === 'https' || scheme === 'wss';
  return { secure, host: m[2], port: m[3] ? parseInt(m[3], 10) : secure ? 443 : 80, path: m[4] || '/' };
}

const enc = new TextEncoder();
const dec = new TextDecoder();

function concat(a: Uint8Array, b: Uint8Array): Uint8Array {
  if (!a.length) return b;
  const o = new Uint8Array(a.length + b.length);
  o.set(a); o.set(b, a.length);
  return o;
}

function indexOfCRLF2(b: Uint8Array): number {
  for (let i = 0; i + 3 < b.length; i++) if (b[i] === 13 && b[i + 1] === 10 && b[i + 2] === 13 && b[i + 3] === 10) return i;
  return -1;
}

function parseHead(text: string): { status: number; statusText: string; headers: Map<string, string> } {
  const lines = text.split('\r\n');
  const m = /^HTTP\/\d\.\d (\d+) ?(.*)$/.exec(lines[0] ?? '');
  const headers = new Map<string, string>();
  for (const l of lines.slice(1)) {
    const i = l.indexOf(':');
    if (i > 0) headers.set(l.slice(0, i).trim().toLowerCase(), l.slice(i + 1).trim());
  }
  return { status: m ? parseInt(m[1], 10) : 0, statusText: m?.[2] ?? '', headers };
}

function randomBytes(n: number): Uint8Array {
  return new Uint8Array(N3DS.random(n));
}

// ---------------------------------------------------------------------------
// fetch
// ---------------------------------------------------------------------------

export class FetchResponse {
  constructor(public status: number, public statusText: string, private _headers: Map<string, string>, private body: Uint8Array, public url: string) {}
  get ok(): boolean { return this.status >= 200 && this.status < 300; }
  get headers() { const h = this._headers; return { get: (k: string) => h.get(k.toLowerCase()) ?? null, has: (k: string) => h.has(k.toLowerCase()) }; }
  async arrayBuffer(): Promise<ArrayBuffer> { return this.body.buffer.slice(this.body.byteOffset, this.body.byteOffset + this.body.byteLength) as ArrayBuffer; }
  async text(): Promise<string> { return dec.decode(this.body); }
  async json(): Promise<any> { return JSON.parse(dec.decode(this.body)); }
}

export interface FetchInit {
  method?: string;
  headers?: Record<string, string>;
  body?: Uint8Array | ArrayBuffer | string | null;
  signal?: { aborted: boolean; addEventListener?: (t: string, f: () => void) => void };
  timeout?: number;
}

function decodeChunked(b: Uint8Array): Uint8Array | null {
  let out = new Uint8Array(0);
  let i = 0;
  for (;;) {
    let j = i;
    while (j + 1 < b.length && !(b[j] === 13 && b[j + 1] === 10)) j++;
    if (j + 1 >= b.length) return null;
    const size = parseInt(dec.decode(b.subarray(i, j)).split(';')[0], 16);
    if (Number.isNaN(size)) return null;
    i = j + 2;
    if (size === 0) return out;
    if (i + size + 2 > b.length) return null;
    out = concat(out, b.subarray(i, i + size));
    i += size + 2;
  }
}

export function fetch(url: string, init: FetchInit = {}): Promise<FetchResponse> {
  return new Promise((resolve, reject) => {
    let u: ParsedUrl;
    try { u = parseUrl(url); } catch (e) { reject(e); return; }
    const method = (init.method ?? 'GET').toUpperCase();
    let body: Uint8Array | null = null;
    if (init.body != null) body = typeof init.body === 'string' ? enc.encode(init.body) : init.body instanceof Uint8Array ? init.body : new Uint8Array(init.body);
    const headers: Record<string, string> = { 'User-Agent': USER_AGENT, Accept: '*/*', ...(init.headers ?? {}) };
    let head = `${method} ${u.path} HTTP/1.1\r\nHost: ${u.host}\r\nConnection: close\r\n`;
    for (const [k, v] of Object.entries(headers)) head += `${k}: ${v}\r\n`;
    if (body || method === 'POST' || method === 'PUT') head += `Content-Length: ${body ? body.length : 0}\r\n`;
    head += '\r\n';

    let sock: Socket;
    try { sock = new Socket(u.host, u.port, u.secure); } catch (e) { reject(e); return; }
    let buf = new Uint8Array(0);
    let done = false;
    const finish = (err: Error | null, res?: FetchResponse) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      sock.close();
      if (err) reject(err); else resolve(res!);
    };
    const timer = setTimeout(() => finish(new Error(`request timeout: ${url}`)), init.timeout ?? 20000);
    init.signal?.addEventListener?.('abort', () => finish(new Error('aborted')));

    const tryComplete = (eof: boolean): void => {
      const he = indexOfCRLF2(buf);
      if (he < 0) { if (eof) finish(new Error(`bad http response from ${u.host}`)); return; }
      const { status, statusText, headers: h } = parseHead(dec.decode(buf.subarray(0, he)));
      const rest = buf.subarray(he + 4);
      const te = h.get('transfer-encoding') ?? '';
      if (/chunked/i.test(te)) {
        const out = decodeChunked(rest);
        if (out) finish(null, new FetchResponse(status, statusText, h, out, url));
        else if (eof) finish(new Error('truncated chunked body'));
        return;
      }
      const cl = h.get('content-length');
      if (cl !== undefined) {
        const n = parseInt(cl, 10);
        if (rest.length >= n) finish(null, new FetchResponse(status, statusText, h, rest.slice(0, n), url));
        else if (eof) finish(new Error('truncated body'));
        return;
      }
      if (status === 204 || status === 304 || method === 'HEAD') { finish(null, new FetchResponse(status, statusText, h, new Uint8Array(0), url)); return; }
      if (eof) finish(null, new FetchResponse(status, statusText, h, rest.slice(), url));
    };

    sock.onopen = () => {};
    sock.ondata = (d) => { buf = concat(buf, d); tryComplete(false); };
    sock.onclose = (err) => {
      if (done) return;
      if (err && !buf.length) { finish(new Error(`${u.host}: ${err}`)); return; }
      tryComplete(true);
    };
    sock.send(body ? concat(enc.encode(head), body) : enc.encode(head));
  });
}

// ---------------------------------------------------------------------------
// WebSocket (ws-package compatible subset)
// ---------------------------------------------------------------------------

function b64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64');
}

export class WebSocket extends EventEmitter {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSING = 2;
  static CLOSED = 3;
  readonly CONNECTING = 0;
  readonly OPEN = 1;
  readonly CLOSING = 2;
  readonly CLOSED = 3;
  readyState = 0;
  binaryType = 'nodebuffer';
  url: string;
  private sock: Socket;
  private buf = new Uint8Array(0);
  private upgraded = false;
  private fragments: Uint8Array[] = [];
  private fragOpcode = 0;
  private closedEmitted = false;

  constructor(url: string, protocols?: string | string[]) {
    super();
    this.url = url;
    const u = parseUrl(url);
    const key = b64(randomBytes(16));
    let req = `GET ${u.path} HTTP/1.1\r\nHost: ${u.host}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n` +
      `Sec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\nUser-Agent: ${USER_AGENT}\r\n`;
    if (protocols && protocols.length) req += `Sec-WebSocket-Protocol: ${Array.isArray(protocols) ? protocols.join(', ') : protocols}\r\n`;
    req += '\r\n';
    this.sock = new Socket(u.host, u.port, u.secure);
    this.sock.ondata = (d) => this.onData(d);
    this.sock.onclose = (err) => {
      if (err) this.emit('error', new Error(err));
      this.finishClose(1006, err ?? 'connection closed');
    };
    this.sock.send(enc.encode(req));
  }

  private finishClose(code: number, reason: string): void {
    this.readyState = 3;
    if (this.closedEmitted) return;
    this.closedEmitted = true;
    this.sock.close();
    this.emit('close', code, reason);
  }

  private onData(d: Uint8Array): void {
    this.buf = concat(this.buf, d);
    if (!this.upgraded) {
      const he = indexOfCRLF2(this.buf);
      if (he < 0) return;
      const { status, statusText } = parseHead(dec.decode(this.buf.subarray(0, he)));
      this.buf = this.buf.slice(he + 4);
      if (status !== 101) {
        this.emit('error', new Error(`websocket upgrade failed: ${status} ${statusText}`));
        this.finishClose(1006, `http ${status}`);
        return;
      }
      this.upgraded = true;
      this.readyState = 1;
      this.emit('open');
    }
    this.parseFrames();
  }

  private parseFrames(): void {
    for (;;) {
      const b = this.buf;
      if (b.length < 2) return;
      const fin = (b[0] & 0x80) !== 0;
      const opcode = b[0] & 0x0f;
      const masked = (b[1] & 0x80) !== 0;
      let len = b[1] & 0x7f;
      let off = 2;
      if (len === 126) { if (b.length < 4) return; len = (b[2] << 8) | b[3]; off = 4; }
      else if (len === 127) {
        if (b.length < 10) return;
        len = 0;
        for (let i = 2; i < 10; i++) len = len * 256 + b[i];
        off = 10;
      }
      let mask: Uint8Array | null = null;
      if (masked) { if (b.length < off + 4) return; mask = b.subarray(off, off + 4); off += 4; }
      if (b.length < off + len) return;
      let payload = b.slice(off, off + len);
      if (mask) for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3];
      this.buf = b.slice(off + len);

      if (opcode === 0x8) { // close
        const code = payload.length >= 2 ? (payload[0] << 8) | payload[1] : 1005;
        const reason = payload.length > 2 ? dec.decode(payload.subarray(2)) : '';
        if (this.readyState === 1) this.sendFrame(0x8, payload.subarray(0, 2));
        this.finishClose(code, reason);
        return;
      }
      if (opcode === 0x9) { this.sendFrame(0xa, payload); continue; } // ping -> pong
      if (opcode === 0xa) { this.emit('pong', payload); continue; }
      if (opcode === 0x0) { // continuation
        this.fragments.push(payload);
        if (!fin) continue;
        const total = this.fragments.reduce((a, f) => a + f.length, 0);
        payload = new Uint8Array(total);
        let p = 0;
        for (const f of this.fragments) { payload.set(f, p); p += f.length; }
        this.fragments = [];
        this.deliver(this.fragOpcode, payload);
        continue;
      }
      if (!fin) { this.fragOpcode = opcode; this.fragments = [payload]; continue; }
      this.deliver(opcode, payload);
    }
  }

  private deliver(opcode: number, payload: Uint8Array): void {
    if (opcode === 0x1) this.emit('message', Buffer.from(payload), false);
    else this.emit('message', Buffer.from(payload.buffer, payload.byteOffset, payload.byteLength), true);
  }

  private sendFrame(opcode: number, data: Uint8Array): void {
    const len = data.length;
    const hdrLen = len < 126 ? 2 : len < 65536 ? 4 : 10;
    const frame = new Uint8Array(hdrLen + 4 + len);
    frame[0] = 0x80 | opcode;
    if (len < 126) frame[1] = 0x80 | len;
    else if (len < 65536) { frame[1] = 0x80 | 126; frame[2] = len >> 8; frame[3] = len & 0xff; }
    else {
      frame[1] = 0x80 | 127;
      let n = len;
      for (let i = 9; i >= 2; i--) { frame[i] = n & 0xff; n = Math.floor(n / 256); }
    }
    const mask = randomBytes(4);
    frame.set(mask, hdrLen);
    for (let i = 0; i < len; i++) frame[hdrLen + 4 + i] = data[i] ^ mask[i & 3];
    this.sock.send(frame);
  }

  send(data: Uint8Array | ArrayBuffer | string): void {
    if (this.readyState !== 1) throw new Error('WebSocket is not open');
    if (typeof data === 'string') this.sendFrame(0x1, enc.encode(data));
    else this.sendFrame(0x2, data instanceof Uint8Array ? data : new Uint8Array(data));
  }

  ping(): void { if (this.readyState === 1) this.sendFrame(0x9, new Uint8Array(0)); }

  close(code = 1000): void {
    if (this.readyState >= 2) return;
    if (this.readyState === 1) {
      try { this.sendFrame(0x8, new Uint8Array([code >> 8, code & 0xff])); } catch { /* ignore */ }
    }
    this.readyState = 2;
    // give the close frame a moment to flush, then drop the socket
    setTimeout(() => this.finishClose(code, ''), 200);
  }

  terminate(): void { this.finishClose(1006, 'terminated'); }
}

// ---------------------------------------------------------------------------
// globals expected by tetrio-tui code
// ---------------------------------------------------------------------------
const g = globalThis as any;
g.fetch = fetch;
if (!g.AbortController) {
  g.AbortController = class AbortController {
    private listeners: (() => void)[] = [];
    signal = { aborted: false, addEventListener: (_t: string, f: () => void) => { this.listeners.push(f); } };
    abort(): void { if (this.signal.aborted) return; this.signal.aborted = true; for (const f of this.listeners) f(); }
  };
}
