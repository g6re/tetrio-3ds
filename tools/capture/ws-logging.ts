/** `ws` replacement for the capture tool: the real WebSocket, plus a log of every RECEIVED frame. */
import Real from 'ws-real';

export const LOG: { type: string; hex: string; ts: number }[] = [];
const hex = (b: Buffer | ArrayBuffer | Uint8Array) => Buffer.from(b as Uint8Array).toString('hex');

export class WebSocket extends (Real as any) {
  static OPEN = 1;
  constructor(url: string, protocols?: string | string[]) {
    super(url, protocols);
    LOG.push({ type: 'ws-create', hex: '', ts: Date.now(), url } as never);
    this.on('message', (d: Buffer) => LOG.push({ type: 'ws-recv', hex: hex(d), ts: Date.now() }));
  }
  // outgoing frames are NOT logged: server.authorize carries the session token
}
