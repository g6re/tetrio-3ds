// Benchmark the official core: a QP-like game with random inputs (run under node or qjs).
import { OfficialGame } from '../../js/tetrio/official/host';

declare const print: ((...a: unknown[]) => void) | undefined;
const log = (s: string) => (typeof print === 'function' ? print(s) : console.log(s));
const opts = {
  version: 19, seed: 12345, seed_random: false, gameid: 1, hasgarbage: true, zenith: true, bagtype: 'zenith', spinbonuses: 'all-mini+',
  allow180: true, garbageentry: 'continuous', passthrough: 'full', roundmode: 'rng', garbagefavor: 30, garbagephase: 150,
  b2bcharging: true, allclear_garbage: 3, allclear_b2b: 2, nolockout: true, fulloffset: 296, fullinterval: 5254, latencymode: 'xhigh',
  handling: { arr: 1, das: 8, dcd: 0, sdf: 41, safelock: true, cancel: true, may20g: true, irs: 'tap', ihs: 'tap' },
};
let chunks = 0, sent = 0;
const t0 = Date.now();
const g = new OfficialGame(opts, (c) => { chunks++; sent += c.frames.length; });
g.start();
const t1 = Date.now();
let seed = 7;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const keys = ['moveLeft', 'moveRight', 'rotateCW', 'rotateCCW', 'hardDrop', 'softDrop', 'hold'];
const FRAMES = 3600;
const TRACE = false;
for (let i = 0; i < FRAMES && g.playing; i++) {
  if (i % 12 === 0) { const k = keys[Math.floor(rnd() * keys.length)]; g.key(k, true, rnd()); }
  if (i % 12 === 3) for (const k of keys) g.key(k, false, 0);
  if (i % 300 === 100) g.ige({ id: i, frame: i, type: 'interaction', data: { type: 'garbage', amt: 2, gameid: 9, frame: i, iid: i, ackiid: 0, x: 0, y: 0, size: 1, zthalt: 10 } });
  g.frame();
  if (TRACE) { const st = g.g.ejectState(); delete st.game.otherstates; log(i + " " + JSON.stringify(st)); }
}
const t2 = Date.now();
const s = g.state;
log(`setup ${t1 - t0} ms; ${g.frameNo} frames in ${t2 - t1} ms = ${((t2 - t1) / g.frameNo).toFixed(3)} ms/frame; pieces ${s.stats.piecesplaced} lines ${s.stats.lines} alt ${s.stats.zenith.altitude.toFixed(1)}; replay chunks ${chunks} events ${sent} playing ${g.playing}`);
