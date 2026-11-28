/**
 * Engine verifier (dev tool, runs under Node).
 *
 * Reads ribbon captures (JSON arrays of {type:"ws-send"|"ws-recv", hex}) and, for every player of
 * every game in them, re-simulates that player's inputs with the app's engine and compares the
 * attacks it produces with the attacks the SERVER actually distributed (the "interaction" IGEs the
 * other players received, which carry the sender's frame and amount).
 *
 * Usage:  node tools/verify/run.mjs <capture.json> [more captures...] [--game <id>] [--verbose]
 */
import fs from 'node:fs';
import { decodePacket } from '../../js/tetrio/net/ribbon';
import { createGame, startGame, tick, NEUTRAL_INPUT, type InputState } from '../../js/tetrio/game/engine';
import { createEngine, startEngine, applyKey, step, resetOut, receiveGarbage2, setGarbageDelay, noteOutgoing, loadServerState } from '../../js/tetrio/game/engine2';
import type { GameOptions } from '../../js/tetrio/types';
import { OfficialGame } from '../../js/tetrio/official/host';

interface Frame { type: string; frame: number; data: any }
interface GameCase {
  gameid: number;
  states: { frame: number; game: any }[];
  setoptions?: Record<string, any>;
  options: Record<string, any> | null;
  frames: Frame[];
  ended: boolean;
  endReason?: string;
}
interface Attack { frame: number; amt: number }

const KEY_FIELD: Record<string, keyof InputState> = {
  moveLeft: 'left', moveRight: 'right', softDrop: 'softDrop', hardDrop: 'hardDrop',
  rotateCW: 'rotCW', rotateCCW: 'rotCCW', rotate180: 'rot180', hold: 'hold',
};

function fromHex(h: string): Uint8Array {
  const out = new Uint8Array(h.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(h.substr(i * 2, 2), 16);
  return out;
}

/** decode every ribbon message (unwrapping 'packets' bundles) */
function* messages(file: string): Generator<{ command: string; data: any }> {
  const entries = JSON.parse(fs.readFileSync(file, 'utf8'));
  const walk = function* (b: Uint8Array): Generator<{ command: string; data: any }> {
    let m;
    try { m = decodePacket(b); } catch { return; }
    if (m.command === 'packets') { for (const p of m.data.packets) yield* walk(p); return; }
    yield m;
  };
  for (const e of entries) {
    if (!e?.hex || String(e.hex).includes('REDACTED')) continue;
    yield* walk(fromHex(e.hex));
  }
}

/** setoptions keys that the replay.enter options omit or report differently */
function pickPreset(so: Record<string, any>): Record<string, any> {
  const keys = ['allow180', 'roundmode', 'openerphase', 'garbagephase', 'messiness_change', 'messiness_inner', 'messiness_center', 'messiness_nosame', 'garbagefavor', 'cancelmultiplier', 'receivemultiplier', 'allow_harddrop', 'infinite_movement', 'no_szo'];
  return Object.fromEntries(keys.filter((k) => k in so).map((k) => [k, so[k]]));
}

function collect(files: string[]): Map<number, GameCase> {
  const games = new Map<number, GameCase>();
  const g = (id: number) => {
    let c = games.get(id);
    if (!c) { c = { gameid: id, options: null, frames: [], ended: false, states: [] }; games.set(id, c); }
    return c;
  };
  for (const f of files) {
    for (const m of messages(f)) {
      if (process.env.DUMP_GAME) {
        const id = Number(process.env.DUMP_GAME), d = m.data;
        if (d?.gameid === id || d?.player?.gameid === id) {
          if (m.command === 'game.replay') {
            const fr = d.frames ?? [];
            process.stdout.write(`replay ${fr.length ? fr[0].frame + '..' + fr[fr.length - 1].frame : '-'} ${fr.map((x: any) => x.type[0]).join('').slice(0, 80)}\n`);
          } else if (m.command === 'game.replay.state') {
            process.stdout.write(`STATE ${d.data?.frame} keys=${Object.keys(d.data?.game ?? {}).join(',')}\n`);
            if (process.env.DUMP_STATE && d.data?.game) process.stdout.write(JSON.stringify(d.data.game).slice(0, Number(process.env.DUMP_STATE)) + '\n');
          } else process.stdout.write(`${m.command}\n`);
        }
      }
      if (m.command === 'game.ready' && Array.isArray(m.data?.players)) {
        for (const p of m.data.players) if (p?.gameid && p.options) g(p.gameid).options = p.options;
      } else if (m.command === 'game.replay.enter' && m.data?.player?.gameid && m.data.player.options) {
        g(m.data.player.gameid).options = m.data.player.options; // Quick Play
      } else if (m.command === 'game.replay' && Array.isArray(m.data?.frames)) {
        g(m.data.gameid).frames.push(...m.data.frames);
      } else if (m.command === 'game.replay.state' && typeof m.data?.data === 'object' && m.data.data?.game) {
        const gc = g(m.data.gameid);
        gc.states.push({ frame: m.data.data.frame, game: m.data.data.game });
        // the server's complete option set (mode preset defaults included)
        if (m.data.data.game.setoptions && !gc.setoptions) gc.setoptions = m.data.data.game.setoptions;
      } else if (m.command === 'game.replay.end') {
        const c = g(m.data?.gameid);
        c.ended = true;
        c.endReason = m.data?.data?.gameoverreason;
      }
    }
  }
  // de-duplicate (captures can contain the same batch twice) and sort
  for (const c of games.values()) {
    if (c.setoptions && c.options && !process.env.NO_SETOPTIONS) c.options = { ...c.setoptions, ...c.options, ...pickPreset(c.setoptions) };
    if (process.env.DEBUG_OPTS) process.stdout.write(`opts ${c.gameid} so=${!!c.setoptions} allow180=${c.options?.allow180} round=${c.options?.roundmode}
`);
    const seen = new Set<string>();
    c.frames = c.frames.filter((fr) => {
      const k = `${fr.frame}:${fr.type}:${JSON.stringify(fr.data)}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    }).sort((a, b) => a.frame - b.frame);
  }
  return games;
}

/** attacks the server credited to `sender`, as seen in the other players' IGE streams */
function serverAttacks(games: Map<number, GameCase>, sender: number): Attack[] {
  // one attack can be split between several targets: sum the parts by the sender's frame
  const byFrame = new Map<number, number>();
  const seen = new Set<string>();
  for (const c of games.values()) {
    if (c.gameid === sender) continue;
    for (const fr of c.frames) {
      if (fr.type !== 'ige') continue;
      const ige = fr.data;
      const inner = ige?.data;
      if (ige?.type !== 'interaction' || inner?.type !== 'garbage' || inner.gameid !== sender) continue;
      const id = `${c.gameid}:${inner.iid ?? inner.cid}:${inner.frame}`;
      if (seen.has(id)) continue;
      seen.add(id);
      byFrame.set(inner.frame, (byFrame.get(inner.frame) ?? 0) + inner.amt);
    }
  }
  return [...byFrame.entries()].map(([frame, amt]) => ({ frame, amt })).sort((a, b) => a.frame - b.frame);
}

/** first frame at which this player received garbage (after that the boards legitimately diverge) */
function firstGarbageIn(c: GameCase): number {
  for (const fr of c.frames) if (fr.type === 'ige' && fr.data?.type === 'interaction') return fr.frame;
  return Infinity;
}

/** engine v2: event-driven, keys applied in order before each frame's step */
function simulate2(c: GameCase, until: number): { attacks: Attack[]; topout: number | null; pieces: number } {
  const e = createEngine(c.options as Record<string, any>, c.options?.seed);
  startEngine(e);
  const attacks: Attack[] = [];
  const evs = c.frames.filter((f) => f.type === 'keydown' || f.type === 'keyup' || (f.type === 'ige' && f.data?.type === (process.env.GARBAGE_ON ?? 'interaction') && f.data?.data?.type === 'garbage'));
  let k = 0;
  const last = Math.min(until, c.frames.length ? c.frames[c.frames.length - 1].frame : 0);
  let synced = false, lastSync = 0, segAtk = 0, segG: any = null;
  const segClears: string[] = [];
  for (let frame = 0; frame <= last; frame++) {
    resetOut(e);
    while (k < evs.length && evs[k].frame <= frame) {
      const ev = evs[k++];
      if (ev.type === 'ige') { if (FEED_GARBAGE) receiveGarbage2(e, ev.data.data.amt, null, PASSTHROUGH ? { gameid: ev.data.data.gameid, ackiid: ev.data.data.ackiid ?? 0, zthalt: ev.data.data.zthalt } : undefined); }
      else applyKey(e, ev.data?.key, ev.type === 'keydown', NO_SUBFRAMES ? 0 : (ev.data?.subframe ?? 0));
    }
    step(e);
    if (STATE_CHECK) for (const st of c.states) if (st.frame === frame + STATE_OFFSET) {
      if (RESYNC) {
        // compare only segments that started from a loaded state and lost no piece in the
        // re-scope gap (same pieces placed), then resynchronise
        if (synced) {
          if ((st.game.stats?.piecesplaced ?? -1) !== e.stats.piecesplaced) stateChecks.skipped++;
          else {
            const sa = st.game.stats?.garbage?.attack;
            if (sa !== undefined) { atkChecks.total++; if (sa === e.stats.garbage.attack) atkChecks.ok++; else if (process.env.SHOW_ATK) process.stdout.write('atk ' + c.gameid + ' ' + lastSync + '->' + st.frame + ' server +' + (sa - segAtk) + ' engine +' + (e.stats.garbage.attack - segAtk) + ' combo s' + st.game.stats.combo + ' e' + e.combo + ' btb s' + st.game.stats.btb + ' e' + e.btb + ' clears ' + segClears.join(' ') + ' | dbonus ' + ((st.game.stats.zenith?.totalbonus ?? 0) - (segG?.stats?.zenith?.totalbonus ?? 0)).toFixed(2) + ' bonusrem ' + (segG?.zenith?.bonusremaining ?? 0).toFixed(2) + '->' + (st.game.zenith?.bonusremaining ?? 0).toFixed(2) + ' rank ' + (st.game.stats.zenith?.rank ?? 0).toFixed(2) + ' dsent ' + (st.game.stats.garbage.sent - (segG?.stats?.garbage?.sent ?? 0)) + ' dlines ' + (st.game.stats.lines - (segG?.stats?.lines ?? 0)) + String.fromCharCode(10)); }
            const diff = compareState(e, st.game);
            stateChecks.ok += diff ? 0 : 1; stateChecks.total++;
            if (diff) {
              stateFails.push(`${c.gameid} ${lastSync}->${st.frame}: ${diff}`);
              const k = diff.replace(/server \S+ engine \S+/g, 'X').replace(/\d+/g, 'N');
              stateKinds.set(k, (stateKinds.get(k) ?? 0) + 1);
            }
          }
        }
        if (st.game?.board) { loadServerState(e, st.game, frame + 1); synced = true; lastSync = st.frame; segAtk = e.stats.garbage.attack; segClears.length = 0; segG = st.game; }
        continue;
      }
      if (stateReport.has(c.gameid)) continue;
      const diff = compareState(e, st.game);
      stateChecks.ok += diff ? 0 : 1; stateChecks.total++;
      if (diff) stateReport.set(c.gameid, `state@${st.frame}: ${diff}`);
    }
    const sent = e.out.attacks.reduce((a, b) => a + b, 0);
    if (sent > 0 && PASSTHROUGH) for (const o of OUT_BY_FRAME.get(c.gameid)?.get(frame) ?? []) noteOutgoing(e, o.target, o.iid, o.amt);
    if (process.env.DEBUG_LOCKS && e.out.placed && frame <= Number(process.env.DEBUG_LOCKS) && frame >= Number(process.env.DEBUG_FROM ?? 0)) process.stdout.write('lock f' + frame + ' clears ' + JSON.stringify(e.out.clears.map((c) => [c.lines, c.spin, c.attack, c.sent])) + ' incoming ' + JSON.stringify(e.incoming) + ' recv ' + e.stats.garbage.received + String.fromCharCode(10));
    for (const cl of e.out.clears) CLEARS_AT.set(c.gameid + ':' + frame, cl.type + cl.lines + (cl.spin === 'none' ? '' : cl.spin[0]) + (cl.allclear ? 'PC' : '') + '/c' + cl.combo + 'b' + cl.b2b + '=' + cl.attack + ' rank' + (e as any).rank);
    for (const cl of e.out.clears) if (cl.lines > 0 || cl.spin !== 'none') segClears.push(cl.type + cl.lines + (cl.spin === 'none' ? '' : cl.spin[0]) + (cl.allclear ? 'PC' : '') + '/c' + cl.combo + 'b' + cl.b2b + '=' + cl.attack);
    if (process.env.DEBUG_CLEARS) for (const cl of e.out.clears) if (cl.lines > 0) process.stdout.write('clr f' + frame + ' ' + cl.type + ' L' + cl.lines + ' ' + cl.spin + ' combo' + cl.combo + ' b2b' + cl.b2b + ' atk' + cl.attack + String.fromCharCode(10));
    if (process.env.DEBUG_FRAME && Math.abs(frame - Number(process.env.DEBUG_FRAME)) <= 0 && e.out.clears.length) {
      process.stdout.write('frame ' + frame + ' clears ' + JSON.stringify(e.out.clears) + String.fromCharCode(10));
      for (const row of e.board.slice(e.B - 4)) process.stdout.write('|' + row.map((c) => (c ? c[0] : '.')).join('') + '|' + String.fromCharCode(10));
    }
    if (sent > 0) attacks.push({ frame, amt: sent });
    if (e.gameover) return { attacks, topout: frame, pieces: e.stats.piecesplaced };
  }
  return { attacks, topout: null, pieces: e.stats.piecesplaced };
}

function simulate(c: GameCase, until: number): { attacks: Attack[]; topout: number | null; pieces: number } {
  const o = { ...(c.options as Record<string, any>), ...(c.options?.handling ?? {}) } as Partial<GameOptions>;
  const eng = createGame(o, c.options?.seed);
  startGame(eng);
  const input: InputState = { ...NEUTRAL_INPUT };
  const attacks: Attack[] = [];
  const keys = c.frames.filter((f) => f.type === 'keydown' || f.type === 'keyup');
  let k = 0;
  const last = Math.min(until, c.frames.length ? c.frames[c.frames.length - 1].frame : 0);
  for (let frame = 0; frame <= last; frame++) {
    while (k < keys.length && keys[k].frame <= frame) {
      const f = KEY_FIELD[keys[k].data?.key];
      if (f) (input as unknown as Record<string, boolean>)[f] = keys[k].type === 'keydown';
      k++;
    }
    const ev = tick(eng, input);
    if (ev.lines && ev.lines.attack > 0) attacks.push({ frame, amt: ev.lines.attack });
    if (ev.gameover) return { attacks, topout: frame, pieces: eng.stats.piecesplaced };
  }
  return { attacks, topout: null, pieces: eng.stats.piecesplaced };
}

let FEED_GARBAGE = false;
let STATE_CHECK = false;
let STATE_OFFSET = Number(process.env.STATE_OFFSET ?? 1);
const stateReport = new Map<number, string>();
const stateChecks = { ok: 0, total: 0, skipped: 0 };
const atkChecks = { ok: 0, total: 0 };
let RESYNC = false;
const CLEARS_AT = new Map<string, string>();
const NO_SUBFRAMES = !!process.env.NO_SUBFRAMES;
const stateFails: string[] = [];
const stateKinds = new Map<string, number>();

/** compare the engine with a server state: board cells, hold, next queue */
function compareState(e: any, g: any): string | null {
  const board: (string | null)[][] = g.board;
  if (!Array.isArray(board)) return null;
  const rows = Math.min(board.length, e.board.length);
  let cellDiffs = 0, firstRow = -1;
  for (let i = 1; i <= rows; i++) {
    const a = board[board.length - i], b = e.board[e.board.length - i];
    for (let x = 0; x < a.length; x++) {
      const sa = a[x] ? (a[x] === 'gb' || a[x] === 'gbd' ? 'g' : 'p') : '.';
      const sb = b[x] ? (b[x] === 'gb' || b[x] === 'gbd' ? 'g' : 'p') : '.';
      if (sa !== sb) { cellDiffs++; if (firstRow < 0) firstRow = i; }
    }
  }
  const parts: string[] = [];
  if (cellDiffs) {
    const cnt = (b: any[][]) => { let p = 0, gb = 0; for (const r of b) for (const c of r) { if (c === 'gb' || c === 'gbd') gb++; else if (c) p++; } return `${p}p/${gb}g`; };
    parts.push(`board ${cellDiffs} cells differ (from row ${firstRow} from bottom) server ${cnt(board)} engine ${cnt(e.board)}`);
    if (process.env.SHOW_BOARDS) {
      const show = (b: any[][]) => b.filter((r) => r.some((c: any) => c)).map((r) => r.map((c: any) => (c ? (c === 'gb' ? '#' : c[0]) : '.')).join(''));
      const a = show(board), bb = show(e.board), n = Math.max(a.length, bb.length);
      const pad = (l: string[]) => [...new Array(n - l.length).fill('          '), ...l];
      const pa = pad(a), pb = pad(bb);
      parts.push('\n' + pa.map((r, i) => `      ${r}   ${pb[i]}`).join('\n'));
    }
  }
  if ((g.hold ?? null) !== (e.hold ?? null)) parts.push(`hold server ${g.hold} engine ${e.hold}`);
  const sq = (g.bag ?? []).slice(0, 5).join(''), eq = (e.bag ?? []).slice(0, 5).join('');
  if (sq !== eq) parts.push(`next server ${sq} engine ${eq}`);
  return parts.length ? parts.join('; ') : null;
}
let PASSTHROUGH = true;
/** sender gameid -> sender frame -> the server-recorded outgoing parts (target, iid, amt) */
const OUT_BY_FRAME = new Map<number, Map<number, { target: number; iid: number; amt: number }[]>>();

function main(): void {
  const args = process.argv.slice(2);
  const verbose = args.includes('--verbose');
  const useV1 = args.includes('--v1');
  const full = args.includes('--full');
  FEED_GARBAGE = full;
  STATE_CHECK = args.includes('--states') || args.includes('--resync');
  RESYNC = args.includes('--resync');
  if (args.includes('--options-check')) {
    // do the options we get when a game starts produce the server's setoptions?
    const gs = collect(args.filter((a) => !a.startsWith('--')));
    const tally = new Map<string, number>();
    let n = 0;
    for (const c of gs.values()) {
      if (!c.options || !c.setoptions) continue;
      n++;
      const g = new OfficialGame({ ...c.options, gameid: c.gameid });
      const mine = g.options, theirs = c.setoptions;
      for (const k of new Set([...Object.keys(mine), ...Object.keys(theirs)])) {
        if (JSON.stringify(mine[k]) === JSON.stringify(theirs[k])) continue;
        const key = `${k}: ours ${JSON.stringify(mine[k])?.slice(0, 40)} server ${JSON.stringify(theirs[k])?.slice(0, 40)}`;
        tally.set(key, (tally.get(key) ?? 0) + 1);
      }
    }
    process.stdout.write(`${n} games\n`);
    for (const [k, v] of [...tally.entries()].sort((a, b) => b[1] - a[1])) process.stdout.write(`  ${v}x ${k}\n`);
    return;
  }
  if (args.includes('--official-full')) {
    // whole games from frame 0 with the official core: garbage it sends vs what the server distributed
    const gs = collect(args.filter((a) => !a.startsWith('--')));
    let ok = 0, total = 0, gamesOk = 0, games = 0;
    for (const c of gs.values()) {
      if (!c.options || !c.frames.some((f) => f.type === 'start')) continue;
      const real = serverAttacks(gs, c.gameid);
      if (!real.length) continue;
      // multiplayer games always have garbage (some captures drop the flag)
      const g = new OfficialGame({ hasgarbage: true, ...c.options });
      g.start();
      const evs = c.frames.filter((f) => f.type !== 'full' && f.type !== 'start' && f.type !== 'end');
      const last = c.frames[c.frames.length - 1].frame;
      g.g.source.Pipe({ frames: JSON.parse(JSON.stringify(evs)), provisioned: 1 });
      const sim: Attack[] = [];
      let sent = 0;
      while (g.frameNo <= last && g.playing) {
        const f = g.frameNo;
        g.g.source.Pipe({ frames: [], provisioned: f + 1 });
        g.g.doFrame();
        const s = g.state.stats.garbage.sent;
        if (s > sent) sim.push({ frame: f, amt: s - sent });
        sent = s;
      }
      let n = 0, mismatch = '';
      for (let i = 0; i < Math.max(real.length, sim.length); i++) {
        const r = real[i], s = sim[i];
        if (r && s && r.frame === s.frame && r.amt === s.amt) { n++; continue; }
        mismatch = `#${i + 1}: server ${r ? `${r.amt}@${r.frame}` : '-'} vs core ${s ? `${s.amt}@${s.frame}` : '-'}`;
        break;
      }
      games++; total += real.length; ok += n;
      if (!mismatch) gamesOk++;
      process.stdout.write(`${String(c.gameid).padStart(6)} attacks ${n}/${real.length} ${mismatch}\n`);
    }
    process.stdout.write(`official core, whole games: ${ok}/${total} attacks matched in order, ${gamesOk}/${games} games fully\n`);
    return;
  }
  if (args.includes('--official')) {
    // the official core (js/tetrio/official): resume from each server state, run to the next, diff everything
    const gs = collect(args.filter((a) => !a.startsWith('--')));
    const IGNORE = new Set(['otherstates', 'actors', 'time', 'firstInputTime', 'tutorial']);
    const diffs = (a: any, b: any, p: string, out: string[]): void => {
      if (out.length > 8 || a === b) return;
      if (typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) < 1e-9) return;
      if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) { out.push(`${p}: server ${JSON.stringify(b)?.slice(0, 50)} sim ${JSON.stringify(a)?.slice(0, 50)}`); return; }
      for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) { if (!p && IGNORE.has(k)) continue; diffs(a[k], b[k], p ? `${p}.${k}` : k, out); }
    };
    let ok = 0, total = 0, gap = 0;
    const kinds = new Map<string, number>();
    for (const c of gs.values()) {
      if (!c.setoptions || (c.setoptions.zenith_mods ?? []).length) continue;
      const states = c.states.filter((s) => s.game?.board).sort((a, b) => a.frame - b.frame);
      for (let i = 0; i + 1 < states.length; i++) {
        const st = states[i], nx = states[i + 1];
        const g = new OfficialGame(process.env.ENTER_OPTIONS && c.options ? { ...c.options, gameid: c.gameid } : c.setoptions);
        g.inject({ frame: st.frame, game: st.game });
        const evs = c.frames.filter((f) => f.frame >= st.frame && f.frame < nx.frame && f.type !== 'full' && f.type !== 'start');
        g.g.source.Pipe({ frames: JSON.parse(JSON.stringify(evs)), provisioned: nx.frame + 1 });
        while (g.frameNo < nx.frame && g.playing) g.g.doFrame();
        const out: string[] = [];
        diffs(g.g.ejectState().game, JSON.parse(JSON.stringify(nx.game)), '', out);
        total++;
        if (!out.length) { ok++; continue; }
        // a different subframe means the capture lost an input in the re-scope gap
        if (out.some((l) => l.startsWith('subframe'))) gap++;
        const k = out[0].split(':')[0].replace(/\.\d+/g, '.N');
        kinds.set(k, (kinds.get(k) ?? 0) + 1);
        if (process.env.SHOW) process.stdout.write(`${c.gameid} ${st.frame}->${nx.frame}: ${out.slice(0, 5).join(' | ')}\n`);
      }
    }
    process.stdout.write(`official core: ${ok}/${total} server states identical (${gap} differ in subframe = input lost in capture)\n`);
    for (const [k, n] of [...kinds.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12)) process.stdout.write(`  ${n}x ${k}\n`);
    return;
  }
  if (args.includes('--dump-json')) {
    // export the decoded games (options, frames, server states) for other tools
    const out = args[args.indexOf('--dump-json') + 1];
    const gs = collect(args.filter((a, i) => !a.startsWith('--') && args[i - 1] !== '--dump-json'));
    const list = [...gs.values()].filter((c) => c.states.length || c.frames.length).map((c) => ({ gameid: c.gameid, options: c.options, setoptions: c.setoptions ?? null, frames: c.frames, states: c.states }));
    fs.writeFileSync(out, JSON.stringify(list));
    process.stdout.write(`wrote ${list.length} games to ${out}\n`);
    return;
  }
  if (args.includes('--garbage-timing')) {
    // for every pending entry in a server state: when did its IGE arrive, and when will it advance?
    const gs = collect(args.filter((a) => !a.startsWith('--')));
    const hist = new Map<string, number>();
    for (const c of gs.values()) {
      const igeFrame = new Map<string, number>();
      for (const fr of c.frames) if (fr.type === 'ige' && fr.data?.type === 'interaction') igeFrame.set(`${fr.data.data.gameid}:${fr.data.data.iid}`, fr.frame);
      for (const st of c.states) {
        const g = st.game;
        for (const d of g.impendingdamage ?? []) {
          const at = igeFrame.get(`${d.gameid}:${d.iid}`);
          const w = (g.waitingframes ?? []).find((x: any) => x.type === 'process-garbage-status' && x.data?.id === d.id);
          const line = `${c.gameid} st@${st.frame} iid${d.iid} amt${d.amt} ${d.status} active=${d.active} delay=${d.delay} ige@${at ?? '?'} next@${w?.target ?? '-'} (+${at !== undefined && w ? w.target - at : '?'})`;
          if (process.env.VERBOSE_TIMING) process.stdout.write(line + '\n');
          if (at !== undefined && w) { const k = `${d.status} +${w.target - at}`; hist.set(k, (hist.get(k) ?? 0) + 1); }
        }
      }
    }
    for (const [k, n] of [...hist.entries()].sort()) process.stdout.write(`${k}: ${n}\n`);
    if (process.env.ARE_DUMP) {
      for (const c of gs.values()) for (const st of c.states) {
        const g = st.game;
        const wf = (g.waitingframes ?? []).filter((x: any) => x.type !== 'process-garbage-status');
        if ((g.garbageareentries ?? []).length || g.garbagearelockeduntil || wf.length || (g.impendingdamage ?? []).some((d: any) => d.status === 'spawn'))
          process.stdout.write(`${c.gameid} @${st.frame} lockeduntil=${g.garbagearelockeduntil} entries=${JSON.stringify(g.garbageareentries)} wf=${JSON.stringify(wf)} imp=${JSON.stringify((g.impendingdamage ?? []).map((d: any) => [d.iid, d.amt, d.status, d.queued]))} falling=${g.falling?.type} lastpiecetime=${g.lastpiecetime}\n`);
      }
    }
    if (process.env.ZENITH_DUMP) {
      const opt = [...gs.values()].find((c) => c.options)?.options ?? {};
      const pick = Object.fromEntries(Object.entries(opt).filter(([k]) => /garbage|zenith|messi|g$|gincrease|gmargin|locktime|spin|kick|bag|passthrough|clutch|combo|b2b|allclear|cap|lock|nextcount|hold|are/i.test(k)));
      process.stdout.write(JSON.stringify(pick) + '\n');
      for (const c of gs.values()) for (const st of c.states) {
        const g = st.game, z = g.stats?.zenith, d = (g.impendingdamage ?? [])[0];
        process.stdout.write(`${c.gameid} @${st.frame} alt=${z?.altitude?.toFixed(2)} floor=${z?.floor} rank=${z?.rank?.toFixed?.(3)} climb=${g.zenith?.climb_pts?.toFixed?.(2)} g=${g.g?.toFixed?.(4)} delay=${d?.delay ?? '-'} pieces=${g.stats?.piecesplaced} fire=${g.fire} tf=${z?.targetingfactor}\n`);
      }
    }
    return;
  }
  if (process.env.GDELAY) setGarbageDelay(Number(process.env.GDELAY));
  const only = args.includes('--game') ? Number(args[args.indexOf('--game') + 1]) : null;
  const files = args.filter((a, i) => !a.startsWith('--') && args[i - 1] !== '--game');
  const games = collect(files);
  PASSTHROUGH = !args.includes('--no-passthrough');
  for (const c of games.values()) for (const fr of c.frames) {
    const inner = fr.type === 'ige' && fr.data?.type === 'interaction' ? fr.data.data : null;
    if (!inner || inner.type !== 'garbage') continue;
    let m = OUT_BY_FRAME.get(inner.gameid); if (!m) { m = new Map(); OUT_BY_FRAME.set(inner.gameid, m); }
    const list = m.get(inner.frame) ?? []; list.push({ target: c.gameid, iid: inner.iid, amt: inner.amt }); m.set(inner.frame, list);
  }
  let tested = 0, passed = 0, totalOk = 0, totalReal = 0;
  const rows: string[] = [];
  for (const c of games.values()) {
    if (only !== null && c.gameid !== only) continue;
    if (!c.options || !c.frames.some((f) => f.type === 'start')) continue; // need the whole game from frame 0
    if ((c.options.zenith_mods ?? []).length && !args.includes('--mods')) continue; // Quick Play mods change the rules
    if (process.env.DUMP_IGE) {
      const [a, b] = process.env.DUMP_IGE.split('-').map(Number);
      for (const fr of c.frames) if (fr.type === 'ige' && fr.frame >= a && fr.frame <= b) process.stdout.write(`ige f${fr.frame} ${JSON.stringify(fr.data)}\n`);
    }
    const real = serverAttacks(games, c.gameid);
    const cut = full ? Infinity : firstGarbageIn(c); // default: compare only until the first garbage received
    const sim = useV1 ? simulate(c, cut) : simulate2(c, cut);
    if (process.env.SHOW_REAL) for (const a of real) process.stdout.write('real ' + c.gameid + ' f' + a.frame + ' amt' + a.amt + ' engine ' + (CLEARS_AT.get(c.gameid + ':' + a.frame) ?? '-') + String.fromCharCode(10));
    const realBefore = real.filter((a) => a.frame < cut);
    const simBefore = sim.attacks.filter((a) => a.frame < cut);
    let ok = 0;
    let mismatch = '';
    for (let i = 0; i < Math.max(realBefore.length, simBefore.length); i++) {
      const r = realBefore[i], s = simBefore[i];
      if (r && s && r.frame === s.frame && r.amt === s.amt) { ok++; continue; }
      mismatch = `#${i + 1}: server ${r ? `${r.amt}@${r.frame}` : '-'} vs engine ${s ? `${s.amt}@${s.frame}` : '-'}`;
      break;
    }
    tested++;
    totalOk += ok; totalReal += realBefore.length;
    const good = !mismatch && realBefore.length > 0;
    if (good) passed++;
    rows.push(`${String(c.gameid).padStart(6)}  ${c.options.kickset}/${c.options.spinbonuses} w${c.options.boardwidth}  attacks ok ${ok}/${realBefore.length} before garbage@${cut === Infinity ? '-' : cut}` +
      `  pieces ${sim.pieces}${sim.topout !== null ? ` topout@${sim.topout}` : ''}  ${mismatch ? 'FIRST DIFF ' + mismatch : good ? 'MATCH' : 'no attacks to compare'}`);
    if (verbose) {
      process.stdout.write(`server: ${realBefore.slice(0, 20).map((a) => `${a.amt}@${a.frame}`).join(' ')}\n`);
      process.stdout.write(`engine: ${simBefore.slice(0, 20).map((a) => `${a.amt}@${a.frame}`).join(' ')}\n`);
    }
  }
  process.stdout.write(rows.join('\n') + `\n\n${passed}/${tested} games match up to their first received garbage\n`);
  process.stdout.write(`TOTAL attacks matched in order: ${totalOk}/${totalReal}\n`);
  if (STATE_CHECK) {
    process.stdout.write(`server states matched: ${stateChecks.ok}/${stateChecks.total} (skipped ${stateChecks.skipped})\n`);
    process.stdout.write('segment attack totals matched: ' + atkChecks.ok + '/' + atkChecks.total + String.fromCharCode(10));
    for (const [k, n] of stateKinds) process.stdout.write(`  ${n}x ${k}\n`);
    if (process.env.SHOW_FAILS) for (const l of stateFails.slice(0, Number(process.env.SHOW_FAILS))) process.stdout.write(`  ${l}\n`);
    for (const [gid, r] of stateReport) process.stdout.write(`  ${gid}: first mismatch ${r}\n`);
  }
}

main();
