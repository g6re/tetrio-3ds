// Produce a lastgame.json like the console does (run under qjs to test the 3DS engine path).
import { OfficialGame } from '../../js/tetrio/official/host';
declare const std: any;
const options = {
  version: 19, seed: 4242, seed_random: false, gameid: 3, hasgarbage: true, zenith: true, bagtype: 'zenith', spinbonuses: 'all-mini+',
  allow180: true, garbageentry: 'continuous', passthrough: 'full', roundmode: 'rng', b2bcharging: true, nolockout: true,
  fulloffset: 60, fullinterval: 240, latencymode: 'xhigh',
  handling: { arr: 0, das: 6, dcd: 0, sdf: 41, safelock: true, cancel: true, may20g: true, irs: 'tap', ihs: 'tap' },
};
const chunks: any[] = [];
const g = new OfficialGame(options, (c) => chunks.push({ t: chunks.length * 100, provisioned: c.provisioned, frames: JSON.parse(JSON.stringify(c.frames)) }));
g.start();
let seed = 99;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const keys = ['moveLeft', 'moveRight', 'rotateCW', 'rotateCCW', 'rotate180', 'hardDrop', 'hold'];
for (let i = 0; i < 6000 && g.playing; i++) {
  if (i % 9 === 0) g.key(keys[Math.floor(rnd() * keys.length)], true, rnd());
  if (i % 9 === 4) for (const k of keys) g.key(k, false, 0);
  if (i % 400 === 150) g.ige({ id: i, frame: i, type: 'interaction', data: { type: 'garbage', amt: 1 + Math.floor(rnd() * 9), gameid: 9, frame: i, iid: i, ackiid: 0, x: 0, y: 0, size: 1, zthalt: 30 } });
  g.frame();
}
const out = JSON.stringify({ why: 'test', frame: g.frameNo, t0: 0, gameid: 3, options, chunks, iges: [], events: [] });
const f = std.open(scriptArgs[1], 'w'); f.puts(out); f.close();
