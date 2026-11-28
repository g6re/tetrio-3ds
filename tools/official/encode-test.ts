// Check that the official core's replay frames survive the ribbon encoder (NetCodec) unchanged.
import { OfficialGame } from '../../js/tetrio/official/host';
import { encodePacket, decodePacket } from '../../js/tetrio/net/ribbon';
import { Replay } from '../../js/tetrio/net/structures';

const opts = {
  version: 19, seed: 777, seed_random: false, gameid: 42, hasgarbage: true, allow180: true, spinbonuses: 'all-mini+',
  fulloffset: 30, fullinterval: 200, latencymode: 'medium',
  handling: { arr: 2, das: 10, dcd: 1, sdf: 6, safelock: true, cancel: false, may20g: true, irs: 'tap', ihs: 'tap' },
};
const chunks: any[] = [];
const g = new OfficialGame(opts, (c) => chunks.push(JSON.parse(JSON.stringify(c))));
g.start();
const keys = ['moveLeft', 'moveRight', 'rotateCW', 'hardDrop', 'hold', 'softDrop'];
for (let i = 0; i < 900 && g.playing; i++) {
  if (i % 10 === 0) g.key(keys[(i / 10) % keys.length], true, (i % 7) / 10);
  if (i % 10 === 4) g.key(keys[((i - 4) / 10) % keys.length], false, 0.3);
  if (i === 200) g.ige({ id: 1, frame: i, type: 'interaction', data: { type: 'garbage', amt: 3, gameid: 7, frame: i, iid: 1, ackiid: 0, x: 0, y: 0, size: 1 } });
  g.frame();
}
g.end('forfeit');
let bad = 0, frames = 0;
const types = new Map<string, number>();
for (const c of chunks) {
  const { flags, code, payload } = encodePacket('game.replay', new Replay(c.gameid, c.provisioned, c.frames));
  const pkt = new Uint8Array(4 + payload.length);
  pkt[0] = code | flags; pkt.set(payload, 4);
  const back = decodePacket(pkt).data as any;
  for (let i = 0; i < c.frames.length; i++) {
    frames++;
    types.set(c.frames[i].type, (types.get(c.frames[i].type) ?? 0) + 1);
    const a = JSON.stringify(c.frames[i]), b = JSON.stringify(back.frames[i]);
    if (JSON.stringify(canon(c.frames[i])) !== JSON.stringify(normalize(back.frames[i]))) {
      if (bad++ < 3) console.log('MISMATCH', c.frames[i].type, '\n sent', a.slice(0, 400), '\n back', b.slice(0, 400));
    }
  }
}
function normalize(x: any): any { return canon(x); }
function canon(x: any): any { if (Array.isArray(x)) return x.map(canon); if (x && typeof x === "object") { const o: any = {}; for (const k of Object.keys(x).sort()) o[k] = canon(x[k]); return o; } return x; }
console.log(`${chunks.length} chunks, ${frames} frames (${[...types].map(([k, n]) => `${k}:${n}`).join(' ')}), ${bad} differ after encode/decode`);
