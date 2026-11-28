/**
 * Checks a diagnostic log from the console (sdmc:/3ds/tetrio3ds/lastgame.json): re-simulates the
 * exact replay the 3DS sent with the official core under Node and compares every "full" snapshot
 * the 3DS sent with Node's. Any difference means the console's simulation diverged (the server would
 * see the same difference). Also prints the send timeline (frames vs wall clock) and the kick.
 *
 *   node tools/verify/run-diag.mjs lastgame.json
 */
import fs from 'node:fs';
import { OfficialGame } from '../../js/tetrio/official/host';

const file = process.argv[2];
const log = JSON.parse(fs.readFileSync(file, 'utf8'));
const frames: { frame: number; type: string; data: any }[] = [];
for (const c of log.chunks) frames.push(...c.frames);
const fulls = frames.filter((f) => f.type === 'full');
const inputs = frames.filter((f) => f.type !== 'full' && f.type !== 'start' && f.type !== 'end');
console.log(`game ${log.gameid}: saved because "${log.why}" at local frame ${log.frame}, ${log.chunks.length} chunks, ${frames.length} frames (${fulls.length} full), ${log.iges.length} IGEs received`);
for (const e of log.events) console.log('  event', JSON.stringify(e).slice(0, 300));

// timeline: is the 3DS sending frames at real-time speed?
const tl = log.chunks.map((c: any) => `${(c.t / 1000).toFixed(1)}s:p${c.provisioned}`);
console.log('  sends (wall:provisioned):', tl.slice(0, 8).join(' '), '...', tl.slice(-6).join(' '));
const last = log.chunks[log.chunks.length - 1];
if (last) console.log(`  rate: ${(last.provisioned / (last.t / 1000)).toFixed(1)} frames/s over the game (60 = real time)`);

function diff(a: any, b: any, p: string, out: string[]): void {
  if (out.length > 10 || a === b) return;
  if (typeof a === 'number' && typeof b === 'number' && (a === b || (Number.isNaN(a) && Number.isNaN(b)))) return;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) { out.push(`${p}: 3ds ${JSON.stringify(b)?.slice(0, 60)} node ${JSON.stringify(a)?.slice(0, 60)}`); return; }
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) diff(a[k], b[k], p ? `${p}.${k}` : k, out);
}
// run the same inputs through the core; its own replay records the fulls it would send
const g = new OfficialGame(log.options);
g.start();
g.g.source.Pipe({ frames: JSON.parse(JSON.stringify(inputs)), provisioned: 1 });
const end = frames.length ? frames[frames.length - 1].frame : 0;
while (g.frameNo <= end && g.playing) { g.g.source.Pipe({ frames: [], provisioned: g.frameNo + 1 }); g.g.doFrame(); }
const mine: Map<number, any> = g.g.replay.GetFullEvents();
let bad = 0;
for (const fu of fulls) {
  const n = mine.get(fu.frame);
  if (!n) { bad++; console.log(`  full @${fu.frame}: node has no full at this frame`); continue; }
  const out: string[] = [];
  diff(n.data, fu.data, '', out);
  if (out.length) { bad++; console.log(`  full @${fu.frame}: DIFFERENT\n    ${out.join('\n    ')}`); }
  else console.log(`  full @${fu.frame}: identical`);
}
console.log(bad ? `${bad}/${fulls.length} snapshots differ: the console's simulation diverged` : 'all snapshots identical: the console simulated exactly like Node');
