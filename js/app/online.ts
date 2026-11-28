/**
 * Online session manager: login, ribbon connection, and the game-assignment logic
 * (ported from tetrio-tui's TetrioApp.wireGame). Screens subscribe via events.
 */
import { EventEmitter } from 'events';
import { TetrioSession } from '../tetrio/net/session';
import { TetrioClient } from '../tetrio/client';
import { GameConnection } from '../tetrio/net/gameconn';
import type { GameOptions } from '../tetrio/types';
import { config } from './config';
import { skipDecode } from '../tetrio/net/ribbon';

const IN_GAME_SKIPS = ['game.match.score', 'game.replay.enter', 'room.update.player.add', 'room.update.player.remove'];
import { app } from './ui';
import { COL } from './gfx';

export type OnlineContext = 'none' | 'quickplay' | 'league' | 'custom' | 'spectate';

class Online extends EventEmitter {
  session: TetrioSession | null = null;
  client: TetrioClient | null = null;
  gameconn: GameConnection | null = null;
  connected = false;
  connecting = false;
  context: OnlineContext = 'none';
  lastEnd: { win: boolean; reason?: string } | null = null;
  /** my Quick Play stats from the server scoreboard (altitude, rank, kills...) */
  qpStats: any = null;
  private qpScoped = new Set<number>();

  /** signed in with an account (password or saved token), not as a guest */
  private accountSession = false;
  get loggedIn(): boolean {
    const u = this.session?.user?.user;
    // users/me can fail on a resumed session; the login method tells us anyway
    return (!!u && u.role !== 'anon') || (this.accountSession && this.connected);
  }
  get username(): string {
    return this.session?.user?.user?.username ?? (this.connected ? 'guest' : '');
  }
  get userid(): string | null { return this.session?.userid ?? null; }

  private setStatus(s: string, color = COL.dim): void {
    app.status = s;
    app.statusColor = color;
  }

  private newSession(): TetrioSession {
    this.disconnect();
    const s = new TetrioSession({ handling: config.wireHandling() as unknown as Record<string, unknown> });
    this.session = s;
    return s;
  }

  async loginAccount(username: string, password: string, totp = ''): Promise<void> {
    const s = this.newSession();
    this.setStatus('logging in…');
    this.accountSession = true;
    const auth = await s.loginAccount(username, password, totp);
    const acc = config.cfg.account;
    acc.username = username;
    acc.userid = auth.userid;
    acc.token = acc.remember ? auth.token : '';
    config.save();
    await this.connectRibbon();
  }

  async loginToken(token: string, userid: string): Promise<void> {
    const s = this.newSession();
    this.setStatus('resuming session…');
    this.accountSession = true;
    await s.loginToken(token, userid);
    await this.connectRibbon();
  }

  private guestName = '';

  /**
   * Join as a guest. The server may answer 403 {error:{msg:'CAPTCHA', captcha:'<svg…>'}}; that
   * error is rethrown with `.captcha` set so the UI can show it, and the retry passes the answer
   * (same session + name, which the captcha is tied to).
   */
  async loginGuest(captcha?: string): Promise<void> {
    this.accountSession = false;
    let s = this.session;
    if (!captcha || !s) {
      s = this.newSession();
      this.guestName = `guest-${Math.random().toString(36).slice(2, 8)}__`;
    }
    this.setStatus('joining as guest…');
    try {
      await s.api.getEnvironment();
      s.auth = await s.api.anonymousJoin(this.guestName, captcha ?? '');
    } catch (e) {
      const svg = (e as any)?.body?.error?.captcha;
      if (typeof svg === 'string') {
        const err = new Error(captcha ? 'wrong captcha, try again' : 'captcha required');
        (err as any).captcha = svg;
        throw err;
      }
      throw e;
    }
    await this.connectRibbon();
  }

  private async connectRibbon(): Promise<void> {
    const s = this.session!;
    this.connecting = true;
    this.setStatus('connecting…');
    try {
      const auth = await s.connect();
      this.social = auth?.social ?? null;
    } finally {
      this.connecting = false;
    }
    this.connected = true;
    this.setStatus(`online · ${this.username}`, COL.good);
    this.client = new TetrioClient(s);
    this.gameconn = new GameConnection(s);
    this.gameconn.handling = config.wireHandling() as unknown as Partial<GameOptions>;
    this.wire();
    this.emit('connected');
  }

  /**
   * Handling is sent to the server in server.authorize and the server re-simulates our inputs
   * with it, so a change only takes effect on a fresh connection. Reconnect when we can.
   */
  async applyHandling(): Promise<void> {
    if (!this.connected || !this.session) return;
    const acc = config.cfg.account;
    if (this.loggedIn && acc.token && acc.userid) {
      app.toast('reconnecting to apply handling…', COL.accent2);
      try { await this.loginToken(acc.token, acc.userid); app.toast('handling applied', COL.good); }
      catch (e) { app.toast(`reconnect failed: ${(e as Error).message}`, COL.bad, 5000); }
    } else {
      app.toast('new handling applies on next connection', COL.warn, 4000);
    }
  }

  disconnect(): void {
    if (this.session) {
      try { this.session.removeAllListeners(); this.session.close(); } catch { /* ignore */ }
    }
    this.session = null;
    this.client = null;
    this.gameconn = null;
    this.connected = false;
    this.context = 'none';
    this.qpScoped.clear();
    this.setStatus('offline', COL.faint);
  }

  logout(): void {
    const acc = config.cfg.account;
    acc.token = '';
    acc.userid = '';
    config.save();
    this.disconnect();
  }

  private wire(): void {
    const s = this.session!;
    const c = this.client!;
    const gc = this.gameconn!;
    s.on('game.start', (d: any) => this.onVersusStart(d));
    s.on('game.match', (d: any) => this.onVersusStart(d));
    c.on('room.update', (room: any) => {
      if (room?.state === 'ingame') this.maybeEnterRoomGame();
      if (room?.state === 'lobby') this.emit('room.lobby');
    });
    s.on('game.replay.state', (d: any) => {
      if (c.room?.id === 'X-QP') return;
      if (!gc.inGame && d?.gameid && this.context !== 'spectate') this.onVersusStart(d);
    });
    s.on('game.replay.enter', (d: any) => this.onQPReplayEnter(d));
    s.on('game.replay.end', (d: any) => this.onQPReplayEnd(d));
    c.on('room.leave', () => this.clearQPScopes());
    gc.on('end', (r: { win: boolean; reason?: string }) => { console.log('game end', JSON.stringify(r)); this.lastEnd = r; this.emit('gameend', r); });
    s.on('game.end', (d: any) => this.emit('matchend', d));
    s.on('game.match.score', (d: any) => {
      if (!d) return; // not decoded during our game
      const sb = Array.isArray(d?.sb) ? d.sb : [];
      const mine = sb.find((e: any) => e?.gameid === gc.myGameid);
      if (mine) this.qpStats = { ...(mine.stats ?? {}), place: sb.indexOf(mine) + 1, players: sb.length };
    });

    s.on('kick', (r: string) => { console.warn('KICK', r); app.toast(`kicked: ${r}`, COL.bad, 5000); });
    s.on('rejected', (d: any) => console.warn('REJECTED', JSON.stringify(d)));
    s.on('nope', (d: any) => console.warn('NOPE', JSON.stringify(d)));
    s.on('notify', (d: any) => { console.log('notify', JSON.stringify(d)); if (d?.msg) app.toast(String(d.msg).slice(0, 80), d.type === 'error' || d.type === 'deny' ? COL.bad : COL.accent2, 4000); });
    gc.on('start', (gid: number) => {
      console.log('game start gameid', gid);
      for (const c of this.inGameSkips()) skipDecode.add(c);
    });
    gc.on('end', () => { for (const c of IN_GAME_SKIPS) skipDecode.delete(c); });
    s.on('close', (r: string) => {
      if (!this.connected) return;
      this.connected = false;
      this.setStatus('disconnected', COL.bad);
      console.warn('DISCONNECTED', String(r ?? ''));
      if (gc.inGame) { gc.diag.events.push({ t: Date.now() - gc.diag.t0, frame: gc.controller.frame, close: String(r ?? '') }); gc.saveDiag('close'); }
      app.toast(`disconnected: ${r ?? ''}`, COL.bad, 5000);
      this.emit('disconnected', r);
    });
    s.on('error', (e: Error) => console.warn('session error', e?.message ?? e));
    s.on('server.announcement', (d: any) => app.toast(String(d?.msg ?? d?.message ?? d ?? '').slice(0, 80), COL.warn, 6000));
    s.on('social.dm', (d: any) => this.onDm(d));
  }

  // ------------------------------------------------------------------ direct messages
  /** social data from server.authorize (relationships: friends, blocked, pending) */
  social: any = null;
  /** conversations by the other user's id */
  dms = new Map<string, DmThread>();

  /** friends from the relationships list */
  friends(): { id: string; username: string }[] {
    const me = this.userid;
    const out: { id: string; username: string }[] = [];
    for (const r of this.social?.relationships ?? []) {
      if (r?.type && r.type !== 'friend') continue;
      const other = r?.to?._id === me ? r?.from : r?.to ?? r?.from;
      if (other?._id) out.push({ id: other._id, username: other.username ?? other._id });
    }
    return out;
  }

  thread(id: string, username = ''): DmThread {
    let t = this.dms.get(id);
    if (!t) { t = { id, username: username || this.friends().find((f) => f.id === id)?.username || id.slice(0, 8), msgs: [], unread: 0, loaded: false }; this.dms.set(id, t); }
    else if (username && t.username === id.slice(0, 8)) t.username = username;
    return t;
  }

  private onDm(d: any): void {
    const me = this.userid ?? '';
    const other = String(d?.stream ?? '').replace(me, '').replace(':', '');
    if (!other) return;
    const fromId = d?.data?.user?._id ?? d?.data?.user;
    const mine = fromId === me;
    const t = this.thread(other, mine ? '' : d?.data?.userdata?.username ?? d?.data?.user?.username ?? '');
    t.msgs.push({ mine, content: String(d?.data?.content ?? ''), ts: Date.now() });
    if (t.msgs.length > 250) t.msgs.shift();
    if (!mine) {
      t.unread++;
      if (!(app.top as any)?.isChat) app.toast(`DM from ${t.username}`, COL.accent2, 4000);
    }
    this.emit('dm', t);
  }

  /** history of a conversation (GET /api/dms/:userid), oldest first */
  async loadDms(id: string): Promise<void> {
    const t = this.thread(id);
    if (t.loaded || !this.session) return;
    const r: any = await this.session.api.get(`/api/dms/${id}`);
    const me = this.userid;
    const list = Array.isArray(r?.dms) ? [...r.dms].reverse() : [];
    t.msgs = list.map((m: any) => ({ mine: (m?.data?.user?._id ?? m?.data?.user) === me, content: String(m?.data?.content ?? ''), ts: Date.parse(m?.ts ?? '') || 0 })).concat(t.msgs);
    t.loaded = true;
  }

  sendDm(id: string, msg: string): void {
    this.session?.send('social.dm', { recipient: id, msg });
  }

  private onQPReplayEnter(d: any): void {
    const c = this.client!, gc = this.gameconn!;
    if (c.room?.id !== 'X-QP') return;
    const p = d?.player;
    if (!p) return;
    if (p.userid === c.userid) {
      if (!gc.inGame) {
        gc.enterGame(p.gameid, p.options ?? {}, p.options?.seed);
        this.emit('gameassigned');
      }
      return;
    }
    // following other climbers costs network and CPU (their games are simulated too): optional
    if (!config.cfg.video.qpOpponents || !config.cfg.video.opponentBoard) return;
    const gid = p.gameid;
    if (!gid || this.qpScoped.has(gid) || this.qpScoped.size >= 3) return;
    this.qpScoped.add(gid);
    this.session!.scopeStart(gid);
    gc.opponents.setFullState(gid, { game: { setoptions: p.options } }, { userid: p.userid, username: p.options?.username });
  }

  private onQPReplayEnd(d: any): void {
    const gid = d?.gameid;
    if (gid && this.qpScoped.has(gid)) {
      this.qpScoped.delete(gid);
      this.session?.scopeEnd(gid);
      this.gameconn?.opponents.remove(gid);
    }
  }

  private clearQPScopes(): void {
    for (const gid of this.qpScoped) this.session?.scopeEnd(gid);
    this.qpScoped.clear();
  }

  private onVersusStart(d: any): void {
    const gc = this.gameconn!, c = this.client!;
    if (gc.inGame) return;
    if (this.context === 'spectate') {
      // spectators just scope everyone
      for (const p of d?.players ?? []) { const gid = p.gameid ?? p.id; if (gid) this.session!.scopeStart(gid); }
      this.emit('gameassigned');
      return;
    }
    const players = d?.players ?? d?.users ?? [];
    let myGameid = 0;
    const me = players.find((p: any) => p.userid === c.userid || p._id === c.userid || p.id === c.userid);
    if (me) myGameid = me.gameid ?? me.id ?? 0;
    if (!myGameid) myGameid = d?.gameid ?? d?.game?.gameid ?? 1;
    const options = d?.options ?? d?.game?.setoptions ?? d?.setoptions ?? {};
    gc.opponents.clear();
    gc.enterGame(myGameid, options, options?.seed);
    for (const p of players) {
      const gid = p.gameid ?? p.id;
      if (gid && gid !== myGameid) {
        this.session!.scopeStart(gid);
        gc.opponents.setFullState(gid, { game: { setoptions: p.options ?? options } }, { userid: p.userid, username: p.username ?? p.options?.username });
      }
    }
    this.lastEnd = null;
    this.emit('gameassigned');
  }

  /** heavy messages we do not need while playing (Quick Play: about the other ~500 climbers) */
  private inGameSkips(): string[] {
    const qp = this.client?.room?.id === 'X-QP';
    if (!qp) return ['game.match.score'];
    // with opponents shown we still need to see their games start
    return config.cfg.video.qpOpponents ? ['game.match.score', 'room.update.player.add', 'room.update.player.remove'] : IN_GAME_SKIPS;
  }

  private maybeEnterRoomGame(): void {
    const c = this.client!, gc = this.gameconn!;
    const room = c.room;
    if (!room) return;
    // custom rooms only: in Quick Play joining a game is the CLIMB button (re-sending game.enter on
    // every room update made the server open and close games)
    if (room.id === 'X-QP' || this.context === 'quickplay') return;
    const me = room.players.find((p) => p._id === c.userid);
    if (me && me.bracket === 'player' && room.state === 'ingame' && !gc.inGame) {
      this.session!.send('game.enter', {});
    }
  }

  /** leave the current game (forfeit if still playing) */
  leaveGame(): void {
    const gc = this.gameconn;
    if (!gc) return;
    if (gc.inGame && gc.controller.playing) {
      gc.leave();
      this.session?.send('game.forfeit');
    } else {
      gc.inGame = false;
      gc.opponents.clear();
    }
  }
}

/** one direct-message conversation */
export interface DmThread { id: string; username: string; msgs: { mine: boolean; content: string; ts: number }[]; unread: number; loaded: boolean }

export const online = new Online();
