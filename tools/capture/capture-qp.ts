/**
 * Quick Play capture (dev tool, Node). Joins X-QP as an observer only (never enters a game),
 * scopes a few other climbers (re-scoping every 10 s to get full server states) and records the
 * received ribbon traffic for tools/verify.
 *
 *   node tools/capture/run.mjs [seconds=600] [out.json]
 * Login: guest by default; TETRIO_USER + TETRIO_PASS (+ TETRIO_TOTP) for an account, or
 * TETRIO_TOKEN + TETRIO_USERID for an existing session. Credentials are only read from the env.
 */
import fs from 'node:fs';
import { TetrioSession } from '../../js/tetrio/net/session';
import { LOG } from './ws-logging';

const secs = Number(process.argv[2] ?? 600);
const out = process.argv[3] ?? `qp-capture-${Date.now()}.json`;
const MAX_SCOPES = 6;

async function main(): Promise<void> {
  const s = new TetrioSession();
  if (process.env.TETRIO_USER && process.env.TETRIO_PASS) await s.loginAccount(process.env.TETRIO_USER, process.env.TETRIO_PASS, process.env.TETRIO_TOTP ?? '');
  else if (process.env.TETRIO_TOKEN && process.env.TETRIO_USERID) await s.loginToken(process.env.TETRIO_TOKEN, process.env.TETRIO_USERID);
  else await s.loginAnonymous();
  await s.connect();
  console.log(`connected as ${s.user?.user?.username ?? s.userid}`);
  const scoped = new Set<number>();
  let games = 0;
  s.on('game.replay.enter', (d: any) => {
    const p = d?.player;
    if (!p || p.userid === s.userid || scoped.size >= MAX_SCOPES || scoped.has(p.gameid)) return;
    scoped.add(p.gameid);
    games++;
    s.scopeStart(p.gameid);
  });
  s.on('game.replay.end', (d: any) => {
    if (scoped.delete(d?.gameid)) s.scopeEnd(d.gameid);
  });
  s.on('kick', (r: string) => console.log('KICK', r));
  // Re-scope every game periodically: on scope.start mid-game the server sends its full state
  // (board, pending garbage, RNG...), which gives tools/verify exact checkpoints to compare.
  const rescope = setInterval(() => {
    for (const gid of scoped) {
      s.scopeEnd(gid);
      setTimeout(() => { if (scoped.has(gid)) s.scopeStart(gid); }, 300);
    }
  }, 10000);
  s.joinRoom('X-QP');
  const save = () => fs.writeFileSync(out, JSON.stringify(LOG));
  const timer = setInterval(() => { save(); console.log(`${Math.round((Date.now() - t0) / 1000)}s  scoped games so far: ${games}  packets: ${LOG.length}`); }, 30000);
  const t0 = Date.now();
  await new Promise((r) => setTimeout(r, secs * 1000));
  clearInterval(timer);
  clearInterval(rescope);
  save();
  s.close();
  console.log(`saved ${out} (${LOG.length} packets, ${games} games scoped)`);
  setTimeout(() => process.exit(0), 500);
}
main().catch((e) => { console.error(e); process.exit(1); });
