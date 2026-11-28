/**
 * GameConnection — orchestrates an online versus/league game:
 * local engine (my board) <-> server frames <-> opponent reconstruction.
 */
import { EventEmitter } from 'node:events';
import { TetrioSession } from '../net/session.js';
import { OfficialController } from '../game/officialgame.js';

type ReplayFrameOut = { frame: number; type: string; data: unknown };
import { PrePacked } from './ribbon.js';
import { packReplay } from '../official/host.js';
import { OpponentTracker } from '../game/state.js';
import type { GameOptions } from '../types.js';

export interface OnlineGameEvents {
  start: (gameid: number) => void;
  end: (result: { win: boolean; reason?: string }) => void;
  opponentsChanged: () => void;
}

export class GameConnection extends EventEmitter {
  session: TetrioSession;
  controller: OfficialController;
  opponents: OpponentTracker;
  myGameid = 0;
  myUserid: string;
  inGame = false;
  /** Player-side handling (das/arr/dcd/sdf/...) merged over server room options — handling is client-side in TETR.IO. */
  handling: Partial<GameOptions> = {};

  constructor(session: TetrioSession) {
    super();
    this.session = session;
    this.controller = new OfficialController();
    this.opponents = new OpponentTracker();
    this.myUserid = session.userid ?? '';
    this.wire();
  }

  private wire(): void {
    const s = this.session;
    // outgoing frames from my controller -> server
    this.controller.on('frames', (frames: ReplayFrameOut[], provisioned: number) => {
      if (!this.inGame) return;
      // The server expects game.replay data to be a NetCodec Replay struct (msgpack ext 10),
      // NOT a plain {gameid, provisioned, frames} record — plain records get REJECTED.
      // encoded with the official codec (our NetCodec writes some fields differently, e.g. the
      // queue in the full snapshot, which makes the server reject the batch)
      this.session.send('game.replay', new PrePacked(packReplay(this.myGameid, provisioned, frames)));
      this.diag.chunks.push({ t: Date.now() - this.diag.t0, provisioned, frames });
    });
    this.controller.on('gameover', () => {
      // we topped out / forfeited locally
      this.emit('end', { win: false, reason: 'topout' });
    });

    // incoming server messages
    s.on('game.replay', (d: any) => this.onOpponentReplay(d));
    // our own in-game events (garbage sent to us, targeting...): fed to our game in arrival order
    s.on('game.replay.ige', (d: any) => {
      if (!this.inGame) return;
      const list = Array.isArray(d?.iges) ? d.iges : Array.isArray(d) ? d : d ? [d] : [];
      for (const ige of list) { this.diag.iges.push({ t: Date.now() - this.diag.t0, frame: this.controller.frame, ige }); this.controller.applyIGE(ige); }
    });
    // anything the server refuses goes into the diagnostic log too
    s.on('kick', (r: any) => { this.diag.events.push({ t: Date.now() - this.diag.t0, frame: this.controller.frame, kick: r }); this.saveDiag('kick'); });
    s.on('rejected', (r: any) => this.diag.events.push({ t: Date.now() - this.diag.t0, frame: this.controller.frame, rejected: r }));
    s.on('nope', (r: any) => this.diag.events.push({ t: Date.now() - this.diag.t0, frame: this.controller.frame, nope: r }));
    s.on('game.replay.state', (d: any) => this.onReplayState(d));
    s.on('game.replay.board', (d: any) => this.onReplayBoard(d));
    s.on('game.replay.end', (d: any) => this.onReplayEnd(d));
    s.on('game.score', (d: any) => this.emit('score', d));
    s.on('game.match.score', (d: any) => this.emit('matchscore', d));
    s.on('game.advance', (d: any) => this.emit('advance', d));
    s.on('game.end', (d: any) => this.onGameEnd(d));
    s.on('game.start', (d: any) => this.onGameStart(d));
    s.on('game.spectate', (d: any) => this.onSpectateList(d));
  }

  /** diagnostic log of the current game (options, every replay chunk sent, IGEs received, kicks) */
  diag: { t0: number; gameid: number; options: unknown; chunks: unknown[]; iges: unknown[]; events: unknown[] } = { t0: Date.now(), gameid: 0, options: null, chunks: [], iges: [], events: [] };

  /** write the diagnostic log to the SD card (sdmc:/3ds/tetrio3ds/lastgame.json) */
  saveDiag(why: string): void {
    try {
      const N = (globalThis as any).N3DS;
      if (!N?.writeFile || !this.diag.options) return;
      N.writeFile(`${N.dataDir}/lastgame.json`, JSON.stringify({ why, savedAt: Date.now() - this.diag.t0, frame: this.controller.frame, ...this.diag }));
    } catch { /* never break the game for a log */ }
  }

  /** Enter a versus game. Called when the room/league assigns our gameid + options. */
  enterGame(gameid: number, options: Partial<GameOptions>, seed?: number): void {
    this.myGameid = gameid;
    this.inGame = true;
    // the server's options carry our handling already; fall back to the configured one
    const o = options as Record<string, any>;
    const opts = o.handling ? o : { ...o, handling: this.handling };
    this.diag = { t0: Date.now(), gameid, options: { ...opts, seed: seed ?? o.seed }, chunks: [], iges: [], events: [] };
    this.controller.start(gameid, opts, seed);
    this.emit('start', gameid);
  }

  /** Player input -> controller (and thus -> server frames). */
  setKey(key: string, down: boolean): void {
    if (this.inGame) this.controller.setKey(key, down);
  }

  tick(): void {
    if (this.inGame) this.controller.tick();
  }

  /** When we spectate, the server sends the watchable game list; scope each game's frames. */
  private onSpectateList(d: any): void {
    const players = d?.players ?? [];
    for (const p of players) {
      const gid = p?.gameid;
      if (gid && gid !== this.myGameid) {
        this.session.scopeStart(gid);
        // pre-register the view with the userid so we can label it
        this.opponents.setFullState(gid, {}, { userid: p.userid, username: p.username });
      }
    }
  }

  private onOpponentReplay(d: any): void {
    // an opponent's frame batch
    const gameid = d?.gameid;
    if (gameid === undefined || gameid === this.myGameid) return;
    const frames = d?.frames ?? [];
    // (their 'ige' frames are THEIR events; ours come in game.replay.ige)
    for (const frame of frames) if (frame.type !== 'ige') this.opponents.applyFrame(gameid, frame);
    this.emit('opponentsChanged');
  }

  private onReplayState(d: any): void {
    const gameid = d?.gameid;
    if (gameid === this.myGameid) return;
    this.opponents.setFullState(gameid, d?.data ?? {}, {});
    this.emit('opponentsChanged');
  }

  private onReplayBoard(d: any): void {
    // tetrio-3ds: game.replay.board carries several boards at once: { boards: [{ gameid, board }] }
    // (the server sends these for games we see but don't receive full replays of). Older shape
    // { gameid, data: { board } } is still accepted.
    const list: { gameid: number; board: unknown }[] = Array.isArray(d?.boards)
      ? d.boards
      : d?.gameid !== undefined ? [{ gameid: d.gameid, board: d?.data?.board ?? d?.board }] : [];
    for (const { gameid, board } of list) {
      if (gameid === this.myGameid || !board) continue;
      const grid = normalizeBoard(board);
      if (!grid) continue;
      let view = this.opponents.views.get(gameid);
      if (!view) { this.opponents.setFullState(gameid, {}, {}); view = this.opponents.views.get(gameid); }
      if (view) { view.board = grid as unknown as typeof view.board; view.engine = null; } // trust the server's board over local simulation
    }
    this.emit('opponentsChanged');
  }

  private onReplayEnd(d: any): void {
    const gameid = d?.gameid;
    if (gameid === this.myGameid && this.inGame) {
      // The server authoritatively ended OUR game (it re-simulates our input stream) —
      // stop submitting frames and end the local game. Do NOT send an end frame here:
      // the game is already closed server-side; late frames just get REJECTED.
      this.inGame = false;
      if (this.controller.playing) {
        this.controller.playing = false;
        this.controller.result = 'topout';
        this.controller.finalTime = this.controller.frame;
      }
      this.diag.events.push({ t: Date.now() - this.diag.t0, frame: this.controller.frame, replayEnd: d?.data ?? null });
      this.saveDiag('replay.end');
      this.emit('end', { win: false, reason: d?.data?.gameoverreason ?? 'server' });
    }
    this.opponents.markDead(gameid);
    this.emit('opponentsChanged');
  }

  private onGameStart(d: any): void {
    this.emit('gamestart', d);
  }

  private onGameEnd(d: any): void {
    if (this.inGame) this.saveDiag('game.end');
    this.inGame = false;
    this.emit('end', { win: d?.win ?? false, reason: d?.reason });
  }

  leave(): void {
    this.controller.forfeit(); // flushes the 'end' frame while still inGame
    this.inGame = false;
    this.opponents.clear();
  }
}

/** tetrio-3ds: accept a board as rows ([y][x]) or as a flat row-major list of 10-wide rows. */
function normalizeBoard(b: unknown): (string | null)[][] | null {
  if (!Array.isArray(b) || b.length === 0) return null;
  if (Array.isArray(b[0])) return b as (string | null)[][];
  const rows: (string | null)[][] = [];
  for (let i = 0; i + 10 <= b.length; i += 10) rows.push((b as (string | null)[]).slice(i, i + 10));
  return rows.length ? rows : null;
}
