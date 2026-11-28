// Encode a replay with the official codec and print a hash of the bytes (compare node vs qjs).
import { OfficialGame, packReplay } from '../../js/tetrio/official/host';
declare const print: ((s: string) => void) | undefined;
const log = (s: string) => (typeof print === 'function' ? print(s) : console.log(s));
const chunks: any[] = [];
const g = new OfficialGame({ version: 19, seed: 99, seed_random: false, gameid: 77, hasgarbage: true, zenith: true, fulloffset: 30, fullinterval: 100, latencymode: 'xhigh',
  handling: { arr: 1, das: 8, dcd: 0, sdf: 41, safelock: true, cancel: true, may20g: true, irs: 'tap', ihs: 'tap' } }, (c) => chunks.push(c));
g.start();
const keys = ['moveLeft', 'rotateCW', 'hardDrop', 'hold', 'moveRight', 'rotate180'];
for (let i = 0; i < 700 && g.playing; i++) {
  if (i % 8 === 0) g.key(keys[(i / 8) % keys.length], true, (i % 10) / 10);
  if (i % 8 === 3) for (const k of keys) g.key(k, false, 0);
  if (i === 90) g.ige({ id: 5, frame: i, type: 'interaction', data: { type: 'garbage', amt: 4, gameid: 3, frame: i, iid: 1, ackiid: 0, x: 0, y: 0, size: 1, zthalt: 12 } });
  g.frame();
}
g.end('forfeit');
let h = 2166136261, total = 0;
for (const c of chunks) {
  const b = packReplay(c.gameid, c.provisioned, c.frames);
  total += b.length;
  for (let i = 0; i < b.length; i++) { h ^= b[i]; h = Math.imul(h, 16777619) >>> 0; }
}
log(`chunks ${chunks.length} bytes ${total} fnv ${h.toString(16)}`);
