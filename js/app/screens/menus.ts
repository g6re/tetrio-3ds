/** Boot/login, HOME, SOLO, MULTIPLAYER, rooms, league, quick play, TETRA CHANNEL. */
import { COL, TOP_W, BOT_W, SCR_H, text, textS, rect, frame, fit, textWidth, PIECE_COL, batch, image, imageSize, IMG, glass, frost, roundRect, T } from '../gfx';
import { textRaw, fitRaw } from '../gfx';
import { tr } from '../i18n';
import { Menu, MessageScreen, app, drawTopBg, drawBotBg, drawHeader, drawHint, button, curInput, type MenuItem, type Screen } from '../ui';
import { Input } from '../input';
import { config } from '../config';
import { online } from '../online';
import { keyboard } from '../keyboard';
import { configMenu } from './config';
import { GameScreen, fmtTime } from './game';
import { ChatScreen } from './chat';
import { OfficialController } from '../../tetrio/game/officialgame';
import { officialConstants } from '../../tetrio/official/host';
import { ARCADE_MODES } from '../modes';
import type { GameOptions } from '../../tetrio/types';
import { ChannelApi } from '../../tetrio/net/channel';
import { rasterizeSvg, type Raster } from '../svgraster';

declare const N3DS: any;

const VERSION = '0.2.0';

// ---------------------------------------------------------------------------
// shared: busy screen while a promise runs
// ---------------------------------------------------------------------------

class BusyScreen implements Screen {
  name = 'busy';
  private t0 = N3DS.now();
  constructor(private title: string, private msg: () => string, private onCancel?: () => void) {}
  update(inp: Input): void { if (inp.pressed('B') && this.onCancel) this.onCancel(); }
  drawTop(): void {
    drawTopBg(false);
    drawHeader(this.title, COL.accent);
    const t = (N3DS.now() - this.t0) / 1000;
    const dots = '.'.repeat(1 + (Math.floor(t * 3) % 3));
    text(this.msg() + dots, TOP_W / 2, 110, 0.6, COL.text, 1);
    // spinner blocks
    const cols = [PIECE_COL.z, PIECE_COL.l, PIECE_COL.o, PIECE_COL.s, PIECE_COL.i, PIECE_COL.j, PIECE_COL.t];
    for (let i = 0; i < 7; i++) {
      const on = Math.floor(t * 7) % 7 === i;
      batch.cell(TOP_W / 2 - 49 + i * 14, 150 - (on ? 4 : 0), 12, on ? cols[i] : 0x3a3560ff);
    }
    batch.flush();
  }
  drawBottom(): void {
    drawBotBg();
    if (this.onCancel) drawHint('B cancel');
  }
}

async function runBusy<T>(title: string, msg: () => string, fn: () => Promise<T>): Promise<T> {
  const busy = new BusyScreen(title, msg);
  app.push(busy);
  try {
    return await fn();
  } finally {
    if (app.stack.includes(busy)) app.popTo(busy), app.pop();
  }
}

function errText(e: unknown): string {
  const any = e as any;
  const body = any?.body;
  if (body?.error) return String(body.error.msg ?? body.error);
  if (body?.errors?.[0]?.msg) return String(body.errors[0].msg);
  return String(any?.message ?? e);
}

// ---------------------------------------------------------------------------
// CAPTCHA (guest sign-up): show the server's image, the player types the answer
// ---------------------------------------------------------------------------

class CaptchaScreen implements Screen {
  name = 'captcha';
  private img: Raster;
  constructor(svg: string, private note: string, private done: (answer: string | null) => void) {
    this.img = rasterizeSvg(svg);
  }
  private async ask(): Promise<void> {
    const a = await keyboard('type the characters you see', '', false, 12);
    this.done(a && a.trim() ? a.trim() : null);
  }
  update(inp: Input): void {
    if (inp.pressed('A')) void this.ask();
    if (inp.pressed('B')) this.done(null);
  }
  drawTop(): void {
    drawTopBg(false);
    drawHeader('VERIFICATION', COL.warn);
    text(this.note === 'captcha required' ? 'TETR.IO wants a quick check before creating a guest' : this.note, TOP_W / 2, 40, 0.45, COL.dim, 1);
    const sc = Math.max(1, Math.floor(Math.min((TOP_W - 20) / this.img.w, 150 / this.img.h)));
    const ox = Math.floor((TOP_W - this.img.w * sc) / 2), oy = 62;
    rect(ox - 4, oy - 4, this.img.w * sc + 8, this.img.h * sc + 8, 0xeeeeeeff);
    const { w, h, px } = this.img;
    for (let y = 0; y < h; y++) {
      let x = 0;
      while (x < w) {
        const c = px[y * w + x];
        let e = x + 1;
        while (e < w && px[y * w + e] === c) e++;
        if (c) batch.push(ox + x * sc, oy + y * sc, (e - x) * sc, sc, c);
        x = e;
      }
    }
    batch.flush();
    drawHint('A type answer   B cancel', 0);
  }
  drawBottom(): void {
    drawBotBg();
    if (button(20, 60, BOT_W - 40, 60, 'TYPE ANSWER', curInput, { color: COL.good, size: 0.7 })) void this.ask();
    if (button(20, 150, BOT_W - 40, 44, 'CANCEL', curInput, { color: COL.bad })) this.done(null);
  }
}

/**
 * "unofficial 3DS client for [TETR.IO]" line. Uses the official wordmark from
 * https://txt.osk.sh/branding/ per its rules: small, unmodified (only uniformly scaled), never
 * combined with the square icon, and phrased so the app does not look official or endorsed.
 */
function drawForTetrio(y: number): void {
  const [ww, wh] = imageSize(IMG.wordmark);
  const label = 'unofficial 3DS client for';
  const tw = textWidth(label, 0.42);
  const w = tw + 8 + ww + 24;
  const x = Math.round((TOP_W - w) / 2);
  glass(x, y, w, wh + 8, 10);
  text(label, x + 12, y + 4 + (wh - 13) / 2, 0.42, COL.dim);
  const light = (T.text >>> 8) > 0xc00000; // light text = dark panel -> white wordmark
  image(light ? IMG.wordmark : IMG.wordmarkDark, x + 12 + tw + 8, y + 4);
}

// ---------------------------------------------------------------------------
// boot / login
// ---------------------------------------------------------------------------

export class LoginScreen implements Screen {
  name = 'login';
  private menu: Menu;
  constructor() {
    const acc = config.cfg.account;
    this.menu = new Menu({
      title: 'WELCOME',
      color: COL.accent,
      items: () => {
        const items: MenuItem[] = [];
        if (acc.token && acc.userid) {
          items.push({ label: `Continue as ${acc.username || 'saved user'}`, sub: 'resume your saved session', color: COL.good, action: () => void this.resume() });
        }
        items.push(
          { label: 'Log in', sub: 'log in with your TETR.IO account (needed for TETRA LEAGUE and creating rooms)', color: COL.accent2, action: () => void this.login() },
          { label: 'Play as guest', sub: 'anonymous account: quick play and joining rooms', color: COL.solo, action: () => void this.guest() },
          { label: 'Play offline', sub: 'solo modes only (40 LINES, BLITZ, ZEN)', color: COL.dim, action: () => app.replace(homeMenu()) },
          { label: 'Exit', color: COL.bad, action: () => N3DS.exit() },
        );
        return items;
      },
      drawTopExtra: (sel) => this.drawLogo(sel),
      hint: 'A select   D-Pad move',
    });
  }

  private drawLogo(sel: MenuItem | undefined): void {
    // pixel-art wordmark floating on the sky
    const t = N3DS.now() / 1000;
    const [lw, lh] = imageSize(IMG.logo);
    const bob = Math.sin(t * 1.6) * 3;
    if (T.logo) {
      image(IMG.logo, Math.round((TOP_W - lw) / 2), Math.round(34 + bob));
      drawForTetrio(40 + lh + 2);
    } else {
      // plain wordmark: mini minos made with the active block skin
      const cols = ['z', 'l', 'o', 's', 'i', 'j', 't'];
      cols.forEach((k, i) => batch.cell(TOP_W / 2 - 63 + i * 18, 44, 16, PIECE_COL[k]));
      batch.flush();
      text('TETR.3DS', TOP_W / 2, 66, 1.0, COL.text, 1);
      drawForTetrio(94);
    }
    if (sel) {
      glass(30, 148, TOP_W - 60, 54, 14);
      const lab = typeof sel.label === 'function' ? sel.label() : sel.label;
      textS(lab, TOP_W / 2, 150, 0.58, COL.text, 1);
      const sub = typeof sel.sub === 'function' ? sel.sub() : sel.sub;
      if (sub) text(sub, TOP_W / 2, 172, 0.4, COL.dim, 1, TOP_W - 80);
    }
    textS(`v${VERSION} · wifi ${N3DS.wifi() ? 'ok' : 'OFF'}`, TOP_W - 8, 204, 0.36, N3DS.wifi() ? COL.text : COL.bad, 2);
  }

  private async afterConnect(): Promise<void> {
    app.replace(homeMenu());
    app.toast(`connected as ${online.username}`, COL.good);
  }

  private async attempt(title: string, fn: () => Promise<void>): Promise<void> {
    if (!N3DS.wifi()) { app.toast('wifi is off / not connected', COL.bad, 4000); }
    try {
      await runBusy(title, () => app.status || 'connecting', fn);
      await this.afterConnect();
    } catch (e) {
      online.disconnect();
      console.error('login failed', e);
      app.push(new MessageScreen('CONNECTION FAILED', errText(e), [{ label: 'OK', action: () => app.pop() }], COL.bad));
    }
  }

  async resume(): Promise<void> {
    const acc = config.cfg.account;
    await this.attempt('RESUMING', () => online.loginToken(acc.token, acc.userid));
  }

  async login(): Promise<void> {
    const acc = config.cfg.account;
    const user = await keyboard('TETR.IO username', acc.username, false, 32);
    if (!user) return;
    const pass = await keyboard('password', '', true, 128);
    if (!pass) return;
    try {
      await runBusy('LOGGING IN', () => app.status || 'logging in', () => online.loginAccount(user.trim(), pass));
      await this.afterConnect();
    } catch (e) {
      const msg = errText(e);
      if (/totp|2fa|two.?factor/i.test(msg)) {
        const code = await keyboard('2FA code', '', false, 10);
        if (code) {
          await this.attempt('LOGGING IN', () => online.loginAccount(user.trim(), pass, code.trim()));
          return;
        }
      }
      online.disconnect();
      app.push(new MessageScreen('LOGIN FAILED', msg, [{ label: 'OK', action: () => app.pop() }], COL.bad));
    }
  }

  async guest(captcha?: string): Promise<void> {
    try {
      await runBusy('JOINING', () => app.status || 'joining', () => online.loginGuest(captcha));
      await this.afterConnect();
    } catch (e) {
      const svg = (e as any)?.captcha;
      if (svg) {
        // the human solves it on the console; we just display it
        app.push(new CaptchaScreen(svg, (e as Error).message, (answer) => {
          app.pop();
          if (answer) void this.guest(answer);
          else online.disconnect();
        }));
        return;
      }
      online.disconnect();
      app.push(new MessageScreen('CONNECTION FAILED', errText(e), [{ label: 'OK', action: () => app.pop() }], COL.bad));
    }
  }

  update(inp: Input, dt: number): void { this.menu.update(inp); }
  drawTop(): void { this.menu.drawTop(); }
  drawBottom(): void { this.menu.drawBottom(); }
}

// ---------------------------------------------------------------------------
// HOME
// ---------------------------------------------------------------------------

export function homeMenu(): Menu {
  const notOnline = () => !online.connected;
  return new Menu({
    title: 'HOME',
    color: COL.accent,
    items: () => [
      { label: 'MULTIPLAYER', sub: online.connected ? 'play online with friends and foes' : 'not connected — log in or play as guest first', color: COL.accent, disabled: notOnline, action: () => app.push(multiplayerMenu()) },
      { label: 'SOLO', sub: 'challenge yourself: 40 LINES, BLITZ, ZEN', color: COL.solo, action: () => app.push(soloMenu()) },
      { label: 'CHAT', sub: online.connected ? 'Quick Play chat, room chat and messages with friends' : 'not connected — log in or play as guest first', color: COL.accent2, disabled: notOnline, action: () => app.push(new ChatScreen()) },
      { label: 'ARCADE', sub: 'extra offline modes (not TETR.IO): marathon, dig, survival, 20G, 4-wide, growing board', color: COL.warn, action: () => app.push(arcadeMenu()) },
      { label: 'TETRA CHANNEL', sub: 'leaderboards and player profiles', color: COL.accent2, action: () => app.push(channelMenu()) },
      { label: 'CONFIG', sub: 'handling, controls, video', color: COL.config, action: () => app.push(configMenu()) },
      online.connected
        ? { label: online.loggedIn ? 'LOG OUT' : 'DISCONNECT', sub: `connected as ${online.username}`, color: COL.bad, action: () => { if (online.loggedIn) online.logout(); else online.disconnect(); app.reset(new LoginScreen()); } }
        : { label: 'CONNECT', sub: 'log in or play as guest', color: COL.good, action: () => app.reset(new LoginScreen()) },
      { label: 'EXIT', sub: 'close TETR.3DS', color: COL.faint, action: () => { online.disconnect(); N3DS.exit(); } },
    ],
    onBack: () => {},
    hint: 'A select   D-Pad move',
  });
}

// ---------------------------------------------------------------------------
// SOLO
// ---------------------------------------------------------------------------

/**
 * The options the official client uses for its solo modes, cosmetic ones included (a submitted
 * replay carries them). Countdowns are handled by the game screen.
 */
function soloOptions(mode: string): Partial<GameOptions> {
  const missions = officialConstants()?.Strings?.gameMissions ?? {};
  const common: Record<string, unknown> = {
    version: 19, seed_random: true, anchorseed: true, allow180: true, countdown: true, countdown_interval: 1000,
    precountdown: 5000, prestart: 1000, zoominto: 'slow', slot_bar2: 'progress', pro: false, pro_alert: false, pro_retry: false,
    stride: false, no_szo: false, can_retry: true, nolockout: true, song: 'none', handling: { ...config.cfg.handling },
  };
  switch (mode) {
    case '40l':
      return {
        ...common, g: 0.02, spinbonuses: 'all-mini+', mission: missions['40l'] ?? '', bgmnoreset: true,
        slot_counter1: 'stopwatch', slot_counter2: 'lines', slot_counter3: 'pieces', slot_counter4: '', slot_counter5: '',
        objective_type: 'lines', objective_count: 40,
      } as Partial<GameOptions>;
    case 'blitz':
      return {
        ...common, mission: missions.blitz ?? '', bgmnoreset: false,
        slot_counter1: 'timer', slot_counter2: 'lines', slot_counter3: 'level', slot_counter4: '', slot_counter5: 'score',
        objective_type: 'timed', objective_time: 120000, levels: true, levelspeed: 0.42, levelgbase: 0.65, gravitymay20g: false,
      } as Partial<GameOptions>;
    default: // zen: no gravity, no objective, never ends (local only)
      return { version: 19, seed_random: true, allow180: true, nolockout: true, countdown: false, handling: { ...config.cfg.handling }, g: 0, objective_type: 'none', infinite_stock: true, garbagespecialbonus: true, b2bcharging: true, b2bcharge_at: 4, b2bcharge_base: 3 } as Partial<GameOptions>;
  }
}

export function startSolo(mode: '40l' | 'blitz' | 'zen'): void {
  const ctrl = new OfficialController();
  const objective = mode === '40l' ? { type: 'lines' as const, count: 40 } : mode === 'blitz' ? { type: 'time' as const, seconds: 120 } : undefined;
  // records go to the TETR.IO profile like in the web client: the seed is anchored when the game
  // starts and the replay is submitted when it is finished (logged-in accounts, setting on)
  let session: string | null = null;
  const begin = () => {
    ctrl.start(1, soloOptions(mode), undefined, objective);
    session = null;
    const api = online.session?.api;
    if (mode !== 'zen' && api && online.loggedIn && config.cfg.net.submitRecords && ctrl.game) {
      const s = api.newSessionId();
      api.anchorSeed(ctrl.game.options.seed, s).then(() => { session = s; }, (e: unknown) => console.warn('seed anchor failed', String(e)));
    }
  };
  ctrl.on('gameover', (won: boolean) => {
    const api = online.session?.api;
    if (!won || !session || !api || !ctrl.game) return;
    const g = ctrl.game;
    const replay = JSON.parse(JSON.stringify(g.g.replay.Export()));
    const finalTime = mode === 'blitz' ? 120000 : g.g.getGameTime();
    app.toast('submitting to TETR.IO…', COL.accent2, 3000);
    api.submitGame(mode, replay, { seed: g.options.seed, finalTime }, session).then(
      (r: any) => app.toast(r?.record ? 'record saved on TETR.IO!' : 'submitted to TETR.IO', COL.good, 4000),
      (e: any) => { console.warn('submit failed', JSON.stringify(e?.body ?? String(e)).slice(0, 300)); app.toast(`TETR.IO did not accept it: ${String(e?.body?.error?.msg ?? e?.body?.error ?? e?.status ?? e).slice(0, 60)}`, COL.bad, 6000); },
    );
    session = null;
  });
  begin();
  const label = { '40l': '40 LINES', blitz: 'BLITZ', zen: 'ZEN' }[mode];
  app.push(new GameScreen({ ctrl, label, online: false, soloMode: mode, onExit: () => { ctrl.playing = false; app.pop(); }, onRetry: begin }));
}

/** ARCADE: offline modes of our own (see js/app/modes.ts) */
export function startArcade(id: string): void {
  const m = ARCADE_MODES.find((x) => x.id === id)!;
  const ctrl = new OfficialController();
  const opts = { version: 19, seed_random: false, allow180: true, nolockout: true, countdown: false, handling: { ...config.cfg.handling }, ...m.options };
  const begin = () => {
    if (m.stages) ctrl.startStaged(opts, m.stages);
    else ctrl.start(1, opts, Math.floor(Math.random() * 0x7fffffff), m.lines ? { type: 'lines', count: m.lines } : undefined);
  };
  begin();
  app.push(new GameScreen({ ctrl, label: m.label, online: false, soloMode: m.id, onExit: () => { ctrl.playing = false; app.pop(); }, onRetry: begin }));
}

function arcadeMenu(): Menu {
  const pb = () => config.cfg.pb.arcade ?? {};
  const show = (m: (typeof ARCADE_MODES)[number]) => {
    const v = pb()[m.id];
    if (v === undefined) return '';
    return m.best === 'time' || m.best === 'survival' ? fmtTime(v) : m.best === 'score' ? `${v}` : `${v}L`;
  };
  return new Menu({
    title: 'ARCADE',
    color: COL.warn,
    items: () => ARCADE_MODES.map((m) => ({ label: m.label, sub: m.sub, value: () => show(m), color: COL.warn, action: () => startArcade(m.id) })),
    onBack: () => app.pop(),
  });
}

function soloMenu(): Menu {
  const pb = () => config.cfg.pb;
  return new Menu({
    title: 'SOLO',
    color: COL.solo,
    items: () => [
      { label: '40 LINES', sub: 'clear 40 lines as fast as you can', value: () => (pb()['40l'] !== undefined ? fmtTime(pb()['40l']!) : ''), color: COL.solo, action: () => startSolo('40l') },
      { label: 'BLITZ', sub: 'score as much as possible in 2 minutes', value: () => (pb().blitz !== undefined ? `${pb().blitz}` : ''), color: COL.warn, action: () => startSolo('blitz') },
      { label: 'ZEN', sub: 'no gravity, no pressure — just stack', color: COL.good, action: () => startSolo('zen') },
    ],
    onBack: () => app.pop(),
  });
}

// ---------------------------------------------------------------------------
// MULTIPLAYER
// ---------------------------------------------------------------------------

function onlineGameScreen(label: string, spectating = false): GameScreen {
  const gc = online.gameconn!;
  return new GameScreen({
    ctrl: gc.controller,
    opponents: gc.opponents,
    label,
    online: true,
    spectating,
    qpStats: label === 'QUICK PLAY' ? () => online.qpStats : undefined,
    onExit: () => { online.leaveGame(); app.pop(); },
    waitingText: () => {
      if (spectating) return '';
      const e = online.lastEnd;
      if (e) return e.win ? 'YOU WIN! waiting for the next round…' : `defeated (${e.reason ?? 'topout'}) — waiting…`;
      return 'waiting for the game to start…';
    },
  });
}

/** push the online game screen when the server assigns us a game (once). */
function attachGameStart(owner: Screen, label: () => string, spectating = false): () => void {
  const handler = () => {
    if (app.top instanceof GameScreen) return;
    if (!app.stack.includes(owner)) return;
    app.popTo(owner);
    app.push(onlineGameScreen(label(), spectating));
  };
  online.on('gameassigned', handler);
  return () => online.off('gameassigned', handler);
}

const canPlayOnline = () => true;
/**
 * Playing online needs an engine that matches the server's re-simulation exactly (it compares
 * periodic state snapshots). Until the engine verifier passes, playing stays experimental.
 */
const canPlayRooms = () => canPlayOnline();
const NOPLAY = 'online play is disabled: the server anticheat still rejects this client (see CONFIG > Experimental). You can spectate and chat.';

function multiplayerMenu(): Menu {
  return new Menu({
    title: 'MULTIPLAYER',
    color: COL.accent,
    items: () => [
      { label: 'QUICK PLAY', sub: () => (canPlayOnline() ? 'scale the tower! how far can you get?' : NOPLAY), color: COL.accent, disabled: () => !canPlayOnline(), action: () => app.push(new QuickPlayScreen()) },
      { label: 'TETRA LEAGUE', sub: online.loggedIn ? 'fight players of your skill in ranked duels' : 'requires a registered account (log in)', color: COL.league, disabled: () => !online.loggedIn || !canPlayOnline(), action: () => app.push(new LeagueScreen()) },
      { label: 'CUSTOM GAME', sub: online.loggedIn ? 'create a room and invite friends with its code' : 'guests cannot create rooms', color: COL.solo, disabled: () => !online.loggedIn, action: () => createRoom() },
      { label: 'ROOM LISTING', sub: 'browse and join public rooms', color: COL.accent2, action: () => app.push(new RoomListScreen()) },
      { label: 'JOIN BY CODE', sub: 'enter a room code', color: COL.good, action: () => void joinByCode() },
    ],
    onBack: () => app.pop(),
  });
}

function createRoom(): void {
  online.context = canPlayRooms() ? 'custom' : 'spectate';
  online.session!.send('room.create', { auto: false });
  if (!canPlayRooms()) setTimeout(() => online.client?.switchBracket('spectator'), 1500);
  app.push(new LobbyScreen());
}

async function joinByCode(): Promise<void> {
  const code = await keyboard('room code', '', false, 16);
  if (!code) return;
  joinRoom(code.trim().toUpperCase(), false);
}

function joinRoom(id: string, spectate: boolean): void {
  if (!canPlayRooms()) spectate = true;
  online.context = spectate ? 'spectate' : 'custom';
  online.client!.joinRoom(id);
  const lobby = new LobbyScreen();
  app.push(lobby);
  if (spectate) {
    online.client!.switchBracket('spectator');
    online.client!.spectate();
  }
}

// ---------------------------------------------------------------------------
// QUICK PLAY
// ---------------------------------------------------------------------------

/** the Quick Play mods of the official client ("duo" needs a partner, so it is not offered) */
const QP_MODS: [string, string, string][] = [
  ['expert', 'EXPERT', 'harder rules: more garbage, slower to cancel'],
  ['nohold', 'NO HOLD', 'the hold piece is disabled'],
  ['messy', 'MESSY', 'garbage holes jump around much more'],
  ['gravity', 'GRAVITY', 'gravity gets heavier on every floor'],
  ['volatile', 'VOLATILE', 'big attacks hit twice as hard'],
  ['doublehole', 'DBL HOLE', 'garbage comes with two holes'],
  ['invisible', 'INVISIBLE', 'your stack is invisible: it flashes every 5 seconds'],
  ['allspin', 'ALL-SPIN', 'every piece can spin; repeating the same clear is punished'],
];

class QuickPlayScreen implements Screen {
  name = 'quickplay';
  private detach: () => void;
  private scores: any[] = [];
  private names = new Map<number, string>();
  private state: 'lobby' | 'starting' | 'ended' = 'lobby';
  private onScore = (d: any) => { if (Array.isArray(d?.sb)) this.scores = d.sb.slice(0, 100); };
  private onEnter = (d: any) => { const p = d?.player; if (p && p.userid !== online.userid) this.names.set(p.gameid, p.options?.username ?? String(p.userid).slice(0, 8)); };

  constructor() {
    online.context = 'quickplay';
    online.client!.joinRoom('X-QP');
    this.detach = attachGameStart(this, () => 'QUICK PLAY');
    online.session!.on('game.match.score', this.onScore);
    online.session!.on('game.replay.enter', this.onEnter);
  }

  onShow(): void { if (this.state === 'starting' && !online.gameconn?.inGame) this.state = 'ended'; }

  onDestroy(): void {
    this.detach();
    online.session?.off('game.match.score', this.onScore);
    online.session?.off('game.replay.enter', this.onEnter);
    online.client?.leaveRoom();
    online.context = 'none';
  }

  private climb(): void {
    if (online.gameconn?.inGame) return;
    this.state = 'starting';
    online.session!.send('game.enter', { mods: [...this.mods], tutorial: false });
  }

  /** Quick Play mods (the server checks which ones this account has unlocked) */
  private mods = new Set<string>();
  private lastMod = '';
  private toggleMod(m: string): void {
    if (this.mods.has(m)) this.mods.delete(m); else this.mods.add(m);
    this.lastMod = m;
  }

  update(inp: Input): void {
    if (!online.connected) { app.pop(); return; }
    if (inp.pressed('A')) this.climb();
    if (inp.pressed('B')) app.pop();
  }

  drawTop(): void {
    drawTopBg();
    drawHeader('QUICK PLAY', COL.accent);
    const room = online.client?.room;
    text(`players here: ${room?.players?.length ?? '…'}`, 16, 42, 0.5, COL.text);
    text(this.state === 'starting' ? 'joining the climb…' : 'press A to start climbing', TOP_W - 16, 42, 0.5, this.state === 'starting' ? COL.warn : COL.good, 2);
    text('TOWER LEADERS', 16, 70, 0.5, COL.accent);
    const top = [...this.scores].filter((e) => e?.stats).sort((a, b) => (b.stats.altitude ?? 0) - (a.stats.altitude ?? 0)).slice(0, 8);
    if (!top.length) text('waiting for scores…', 16, 92, 0.45, COL.dim);
    top.forEach((e, i) => {
      const nm = this.names.get(e.gameid) ?? `game ${e.gameid}`;
      textRaw(`${i + 1}. ${fitRaw(nm, 200, 0.45)}`, 16, 92 + i * 17, 0.45, COL.text);
      text(`${(e.stats.altitude ?? 0).toFixed(0)}m`, TOP_W - 16, 92 + i * 17, 0.45, COL.accent2, 2);
    });
    const md = QP_MODS.find((x) => x[0] === this.lastMod);
    if (md) textRaw(`${md[1]}: ${tr(md[2])}`, TOP_W / 2, 230 - 26, 0.4, this.mods.has(md[0]) ? COL.warn : COL.dim, 1, TOP_W - 24);
    drawHint('A climb   B leave', 0);
  }

  drawBottom(): void {
    drawBotBg();
    const inp = curInput;
    if (button(20, 12, BOT_W - 40, 48, this.state === 'starting' ? 'STARTING…' : 'CLIMB!', inp, { color: COL.accent, size: 0.75, disabled: this.state === 'starting' })) this.climb();
    // mods: 4 per row
    QP_MODS.forEach(([id, label], i) => {
      const on = this.mods.has(id);
      const x = 8 + (i % 4) * 77, y = 70 + Math.floor(i / 4) * 40;
      if (button(x, y, 73, 34, label, inp, { size: 0.38, color: on ? COL.warn : COL.faint })) this.toggleMod(id);
    });
    text(this.mods.size ? `mods: ${[...this.mods].join(', ')}` : 'mods: none (tap to toggle)', BOT_W / 2, 152, 0.4, this.mods.size ? COL.warn : COL.dim, 1);
    if (button(20, 170, BOT_W - 40, 36, 'LEAVE', inp, { color: COL.bad })) app.pop();
  }
}

// ---------------------------------------------------------------------------
// TETRA LEAGUE
// ---------------------------------------------------------------------------

class LeagueScreen implements Screen {
  name = 'league';
  private state: 'queue' | 'match' | 'countdown' | 'idle' = 'idle';
  private match: any = null;
  private t0 = 0;
  private detach: () => void;
  private onMatch = (d: any) => { this.state = 'match'; this.match = d; };
  private onCountdown = () => { this.state = 'countdown'; };

  constructor() {
    online.context = 'league';
    this.detach = attachGameStart(this, () => 'TETRA LEAGUE');
    online.client!.on('league.match', this.onMatch);
    online.client!.on('league.countdown', this.onCountdown);
  }

  onShow(): void {
    if (this.state === 'idle' || this.state === 'countdown' || this.state === 'match') {
      if (online.gameconn?.inGame) return;
      this.state = 'queue';
      this.t0 = N3DS.now();
      online.client!.leagueEnter();
    }
  }

  onDestroy(): void {
    this.detach();
    online.client?.off('league.match', this.onMatch);
    online.client?.off('league.countdown', this.onCountdown);
    if (this.state === 'queue') online.client?.leagueLeave();
    online.context = 'none';
  }

  update(inp: Input): void {
    if (!online.connected) { app.pop(); return; }
    if (inp.pressed('B')) { online.client!.leagueLeave(); this.state = 'idle'; app.pop(); return; }
    if (inp.pressed('A') && this.state === 'match') online.client!.leagueReady();
  }

  drawTop(): void {
    drawTopBg();
    drawHeader('TETRA LEAGUE', COL.league);
    const me = online.session?.user?.user;
    const lg = me?.league;
    // official TETRA LEAGUE logo (https://txt.osk.sh/branding/), unmodified
    const [lw] = imageSize(IMG.league);
    image(IMG.league, Math.round((TOP_W - lw) / 2), 42);
    frame(20, 104, TOP_W - 40, 70, COL.panel, COL.border);
    textRaw(me?.username ?? '', 32, 108, 0.55, COL.text);
    if (lg) {
      text(`TR ${lg.tr !== undefined && lg.tr >= 0 ? Number(lg.tr).toFixed(0) : 'unranked'}   [${String(lg.rank ?? 'z').toUpperCase()}]`, 32, 130, 0.5, COL.league);
      text(`APM ${lg.apm?.toFixed?.(1) ?? '-'}   PPS ${lg.pps?.toFixed?.(2) ?? '-'}   VS ${lg.vs?.toFixed?.(1) ?? '-'}   ${lg.gameswon ?? 0}W / ${lg.gamesplayed ?? 0}`, 32, 152, 0.42, COL.dim);
    }
    const secs = Math.floor((N3DS.now() - this.t0) / 1000);
    let msg = '';
    if (this.state === 'queue') msg = `searching for an opponent… ${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
    else if (this.state === 'match') msg = `MATCH FOUND vs ${this.opponentName()} — press A when ready`;
    else if (this.state === 'countdown') msg = 'get ready…';
    else msg = 'not in queue';
    text(msg, TOP_W / 2, 182, 0.5, this.state === 'match' ? COL.good : COL.warn, 1, TOP_W - 40);
    drawHint('B leave queue', 0);
  }

  private opponentName(): string {
    const m = this.match;
    const players = m?.players ?? m?.users ?? [];
    const opp = players.find?.((p: any) => (p._id ?? p.userid ?? p.id) !== online.userid);
    return opp?.username ?? m?.opponent?.username ?? 'opponent';
  }

  drawBottom(): void {
    drawBotBg();
    const inp = curInput;
    if (this.state === 'match') { if (button(20, 50, BOT_W - 40, 60, 'READY', inp, { color: COL.good, size: 0.8 })) online.client!.leagueReady(); }
    else text('the match starts automatically when an opponent is found', BOT_W / 2, 70, 0.45, COL.dim, 1, BOT_W - 30);
    if (button(20, 140, BOT_W - 40, 44, 'LEAVE', inp, { color: COL.bad })) { online.client!.leagueLeave(); this.state = 'idle'; app.pop(); }
  }
}

// ---------------------------------------------------------------------------
// ROOM LISTING
// ---------------------------------------------------------------------------

interface RoomEntry { id: string; name: string; players: number; spectators: number; state: string; type: string }

class RoomListScreen implements Screen {
  name = 'rooms';
  private rooms: RoomEntry[] = [];
  private loading = true;
  private err = '';
  private sel = 0;
  private scroll = 0;
  constructor() { this.refresh(); }

  refresh(): void {
    this.loading = true;
    this.err = '';
    online.session!.api.getRooms()
      .then((d: any) => {
        const list = Array.isArray(d?.rooms) ? d.rooms : [];
        this.rooms = list.map((r: any) => ({ id: r.id ?? '', name: r.name ?? 'room', players: r.players ?? 0, spectators: Math.max(0, (r.count ?? 0) - (r.players ?? 0)), state: r.state ?? '', type: r.type ?? '' }));
        this.loading = false;
      })
      .catch((e: unknown) => { this.loading = false; this.err = errText(e); });
  }

  update(inp: Input): void {
    const n = this.rooms.length;
    if (inp.nav('up') && n) this.sel = (this.sel - 1 + n) % n;
    if (inp.nav('down') && n) this.sel = (this.sel + 1) % n;
    if (inp.pressed('B')) { app.pop(); return; }
    if (inp.pressed('Y')) this.refresh();
    if (inp.pressed('X')) void joinByCode();
    const r = this.rooms[this.sel];
    if (r && inp.pressed('A')) joinRoom(r.id, false);
    if (r && inp.pressed('R')) joinRoom(r.id, true);
    // touch
    const rows = 6;
    if (inp.released) {
      for (let i = 0; i < rows; i++) {
        const idx = this.scroll + i;
        if (idx >= n) break;
        if (inp.tapIn(6, 6 + i * 30, BOT_W - 12, 27)) { if (this.sel === idx) joinRoom(this.rooms[idx].id, false); else this.sel = idx; }
      }
    }
    if (this.sel < this.scroll) this.scroll = this.sel;
    if (this.sel >= this.scroll + rows) this.scroll = this.sel - rows + 1;
  }

  drawTop(): void {
    drawTopBg();
    drawHeader('ROOM LISTING', COL.accent2);
    if (this.loading) { text('loading rooms…', TOP_W / 2, 110, 0.6, COL.dim, 1); }
    else if (this.err) { text(this.err, TOP_W / 2, 110, 0.5, COL.bad, 1, TOP_W - 40); }
    else if (!this.rooms.length) { text('no public rooms right now', TOP_W / 2, 110, 0.55, COL.dim, 1); }
    else {
      const r = this.rooms[this.sel];
      textRaw(r.name, 20, 50, 0.75, COL.text, 0, TOP_W - 40);
      text(`code ${r.id}  ·  ${r.type}  ·  ${r.state}`, 20, 90, 0.5, COL.accent2);
      text(`${r.players} playing  ·  ${r.spectators} spectating`, 20, 114, 0.5, COL.dim);
    }
    drawHint('A join   R spectate   X join by code   Y refresh   B back', 0);
  }

  drawBottom(): void {
    drawBotBg();
    const rows = 6;
    for (let i = 0; i < rows; i++) {
      const idx = this.scroll + i;
      const r = this.rooms[idx];
      if (!r) break;
      const y = 6 + i * 30;
      const sel = idx === this.sel;
      frame(6, y, BOT_W - 12, 27, sel ? COL.panelHi : COL.panel, sel ? COL.accent2 : COL.border);
      textRaw(fitRaw(r.name, 200, 0.45), 14, y + 5, 0.45, COL.text);
      text(`${r.players}+${r.spectators}`, BOT_W - 14, y + 5, 0.45, r.state === 'ingame' ? COL.warn : COL.good, 2);
    }
    const inp = curInput;
    if (button(6, 190, 100, 30, 'REFRESH', inp, { size: 0.45 })) this.refresh();
    if (button(110, 190, 100, 30, 'CODE…', inp, { size: 0.45, color: COL.good })) void joinByCode();
    if (button(214, 190, 100, 30, 'BACK', inp, { size: 0.45, color: COL.bad })) app.pop();
  }
}

// ---------------------------------------------------------------------------
// ROOM LOBBY
// ---------------------------------------------------------------------------

class LobbyScreen implements Screen {
  name = 'lobby';
  private detach: () => void;
  private onLobby = () => {
    // game finished -> back to lobby
    if (app.top instanceof GameScreen && !online.gameconn?.controller.playing) app.popTo(this);
  };
  private onLeave = () => { if (app.stack.includes(this)) { app.popTo(this); app.pop(); app.toast('left the room', COL.dim); } };

  constructor() {
    this.detach = attachGameStart(this, () => (online.context === 'spectate' ? 'SPECTATING' : 'CUSTOM GAME'), online.context === 'spectate');
    online.on('room.lobby', this.onLobby);
    online.client!.on('room.leave', this.onLeave);
  }

  onDestroy(): void {
    this.detach();
    online.off('room.lobby', this.onLobby);
    online.client?.off('room.leave', this.onLeave);
    if (online.client?.room) online.client.leaveRoom();
    online.context = 'none';
  }

  private get room() { return online.client?.room ?? null; }
  private get isHost(): boolean { return !!this.room && this.room.owner === online.userid; }
  private get me() { return this.room?.players.find((p) => p._id === online.userid); }

  private async chat(): Promise<void> {
    const msg = await keyboard('chat message', '', false, 200);
    if (msg && msg.trim()) online.client?.sendChat(msg.trim());
  }

  private toggleBracket(): void {
    if (!canPlayRooms()) { app.toast('playing online is disabled (CONFIG > Experimental)', COL.warn, 4000); return; }
    const c = online.client!;
    const next = (this.me?.bracket ?? c.selfBracket) === 'player' ? 'spectator' : 'player';
    c.switchBracket(next);
    online.context = next === 'spectator' ? 'spectate' : 'custom';
  }

  private start(): void { online.session!.send('room.start'); }

  update(inp: Input): void {
    if (!online.connected) { app.pop(); return; }
    if (inp.pressed('B')) { app.pop(); return; }
    if (inp.pressed('X')) void this.chat();
    if (inp.pressed('Y')) this.toggleBracket();
    if (inp.pressed('START') && this.isHost) this.start();
    if (inp.pressed('A') && this.room?.state === 'ingame' && online.context === 'spectate') {
      online.client!.spectate();
      app.push(onlineGameScreen('SPECTATING', true));
    }
  }

  drawTop(): void {
    drawTopBg();
    const room = this.room;
    drawHeader(room ? fit(room.name || 'ROOM', 230, 0.62) : 'JOINING…', COL.solo, room ? `code ${room.id}` : '');
    if (!room) { text('waiting for the room…', TOP_W / 2, 110, 0.55, COL.dim, 1); drawHint('B leave', 0); return; }
    text(room.state === 'ingame' ? 'GAME IN PROGRESS' : 'LOBBY', 16, 40, 0.5, room.state === 'ingame' ? COL.warn : COL.good);
    text(`${room.players.filter((p) => p.bracket === 'player').length} players`, TOP_W - 16, 40, 0.5, COL.dim, 2);
    const players = [...room.players].sort((a, b) => (a.bracket === b.bracket ? 0 : a.bracket === 'player' ? -1 : 1));
    players.slice(0, 10).forEach((p, i) => {
      const x = i < 5 ? 16 : 208;
      const y = 64 + (i % 5) * 28;
      frame(x, y, 176, 24, p._id === online.userid ? COL.panelHi : COL.panel, p.bracket === 'player' ? COL.solo : COL.border);
      const host = p._id === room.owner ? '★ ' : '';
      textRaw(fitRaw(host + p.username, 120, 0.45), x + 6, y + 4, 0.45, p.bracket === 'player' ? COL.text : COL.dim);
      text(p.bracket === 'player' ? (p.ready ? 'ready' : '') : 'spec', x + 170, y + 4, 0.4, p.ready ? COL.good : COL.faint, 2);
    });
    if (players.length > 10) text(`+${players.length - 10} more`, TOP_W / 2, 206, 0.42, COL.dim, 1);
    drawHint(this.isHost ? 'START start game · X chat · Y play/spectate · B leave' : 'X chat · Y play/spectate · B leave', 0);
  }

  drawBottom(): void {
    drawBotBg();
    const chat = online.client?.chat ?? [];
    frame(4, 4, BOT_W - 8, 150, 0x0b0918ff, COL.border);
    let y = 150;
    for (let i = chat.length - 1; i >= 0 && y > 8; i--) {
      const m = chat[i];
      const who = m.system ? '' : `${m.user?.username ?? '?'}: `;
      const line = who + m.content;
      const lines = Math.max(1, Math.ceil(textWidth(line, 0.4) / (BOT_W - 20)));
      y -= lines * 12;
      if (y < 8) break;
      textRaw(line, 10, y, 0.4, m.system ? COL.dim : COL.text, 0, BOT_W - 20);
    }
    const inp = curInput;
    const room = this.room;
    const spec = (this.me?.bracket ?? 'player') === 'spectator';
    if (button(4, 160, 100, 34, 'CHAT', inp, { size: 0.45 })) void this.chat();
    if (button(110, 160, 100, 34, spec ? 'PLAY' : 'SPECTATE', inp, { size: 0.45, color: COL.accent })) this.toggleBracket();
    if (this.isHost && room?.state !== 'ingame') { if (button(216, 160, 100, 34, 'START', inp, { size: 0.45, color: COL.good })) this.start(); }
    else if (room?.state === 'ingame' && spec) {
      if (button(216, 160, 100, 34, 'WATCH', inp, { size: 0.45, color: COL.good })) { online.client!.spectate(); app.push(onlineGameScreen('SPECTATING', true)); }
    }
    if (button(4, 200, BOT_W - 8, 34, 'LEAVE ROOM', inp, { size: 0.45, color: COL.bad })) app.pop();
  }
}

// ---------------------------------------------------------------------------
// TETRA CHANNEL (public stats API, works offline from the game servers)
// ---------------------------------------------------------------------------

const channel = new ChannelApi();

class LeaderboardScreen implements Screen {
  name = 'leaderboard';
  private rows: { name: string; value: string; sub: string }[] = [];
  private loading = true;
  private err = '';
  private scroll = 0;
  constructor(private title: string, private load: () => Promise<{ name: string; value: string; sub: string }[]>) {
    this.load().then((r) => { this.rows = r; this.loading = false; }).catch((e) => { this.err = errText(e); this.loading = false; });
  }
  update(inp: Input): void {
    if (inp.pressed('B')) app.pop();
    if (inp.nav('down')) this.scroll = Math.min(Math.max(0, this.rows.length - 10), this.scroll + 1);
    if (inp.nav('up')) this.scroll = Math.max(0, this.scroll - 1);
    if (inp.navR()) this.scroll = Math.min(Math.max(0, this.rows.length - 10), this.scroll + 10);
    if (inp.navL()) this.scroll = Math.max(0, this.scroll - 10);
  }
  drawTop(): void {
    drawTopBg();
    drawHeader(this.title, COL.accent2);
    if (this.loading) { text('loading…', TOP_W / 2, 110, 0.6, COL.dim, 1); return; }
    if (this.err) { text(this.err, TOP_W / 2, 110, 0.5, COL.bad, 1, TOP_W - 40); return; }
    this.rows.slice(this.scroll, this.scroll + 10).forEach((r, i) => {
      const y = 38 + i * 19;
      text(`${this.scroll + i + 1}.`, 34, y, 0.45, COL.dim, 2);
      textRaw(fitRaw(r.name, 170, 0.45), 40, y, 0.45, COL.text);
      text(r.sub, 290, y, 0.42, COL.dim, 2);
      text(r.value, TOP_W - 10, y, 0.45, COL.accent2, 2);
    });
    drawHint('Up/Down scroll · L/R page · B back', 0);
  }
  drawBottom(): void {
    drawBotBg();
    text(`${this.rows.length} entries`, BOT_W / 2, 100, 0.5, COL.dim, 1);
    if (button(20, 180, BOT_W - 40, 40, 'BACK', curInput, { color: COL.bad })) app.pop();
  }
}

class ProfileScreen implements Screen {
  name = 'profile';
  private data: any = null;
  private sum: any = null;
  private err = '';
  constructor(private username: string) {
    channel.user(username).then((d: any) => { this.data = d; }).catch((e) => { this.err = errText(e); });
    channel.userSummaries(username).then((d: any) => { this.sum = d; }).catch(() => {});
  }
  update(inp: Input): void { if (inp.pressed('B')) app.pop(); }
  drawTop(): void {
    drawTopBg();
    drawHeader(this.username.toUpperCase(), COL.accent2);
    if (this.err) { text(this.err, TOP_W / 2, 110, 0.5, COL.bad, 1, TOP_W - 40); return; }
    const u = this.data;
    if (!u) { text('loading…', TOP_W / 2, 110, 0.6, COL.dim, 1); return; }
    textRaw(`${u.username ?? this.username}`, 20, 40, 0.75, COL.text);
    text(`${u.country ?? ''}  ·  level ${Math.floor(Math.pow(((u.xp ?? 0) / 500), 0.6) + (u.xp ?? 0) / (5000 + Math.max(0, (u.xp ?? 0) - 4e6) / 5000) + 1)}  ·  ${u.gamesplayed ?? 0} games  ·  ${u.gameswon ?? 0} wins`, 20, 72, 0.45, COL.dim);
    const lg = this.sum?.league;
    const s40 = this.sum?.['40l']?.record?.results?.stats?.finaltime;
    const blitz = this.sum?.blitz?.record?.results?.stats?.score;
    const rows: [string, string][] = [
      ['TETRA LEAGUE', lg && lg.tr >= 0 ? `${Number(lg.tr).toFixed(0)} TR  [${String(lg.rank ?? '').toUpperCase()}]` : 'unranked'],
      ['League APM / PPS / VS', lg ? `${lg.apm?.toFixed?.(1) ?? '-'} / ${lg.pps?.toFixed?.(2) ?? '-'} / ${lg.vs?.toFixed?.(1) ?? '-'}` : '-'],
      ['40 LINES', s40 ? fmtTime((s40 / 1000) * 60) : '-'],
      ['BLITZ', blitz ? String(blitz) : '-'],
    ];
    rows.forEach(([k, v], i) => {
      text(k, 20, 104 + i * 24, 0.5, COL.dim);
      text(v, TOP_W - 20, 104 + i * 24, 0.5, COL.text, 2);
    });
    drawHint('B back', 0);
  }
  drawBottom(): void {
    drawBotBg();
    if (button(20, 180, BOT_W - 40, 40, 'BACK', curInput, { color: COL.bad })) app.pop();
  }
}

function channelMenu(): Menu {
  return new Menu({
    title: 'TETRA CHANNEL',
    color: COL.accent2,
    items: () => [
      {
        label: 'TETRA LEAGUE leaderboard', color: COL.league, action: () => app.push(new LeaderboardScreen('TETRA LEAGUE', async () => {
          const d: any = await channel.leagueLeaderboard({ limit: 100 });
          return (d?.entries ?? []).map((e: any) => ({ name: e.username, value: `${Number(e.league?.tr ?? 0).toFixed(0)} TR`, sub: String(e.league?.rank ?? '').toUpperCase() }));
        })),
      },
      {
        label: '40 LINES records', color: COL.solo, action: () => app.push(new LeaderboardScreen('40 LINES', async () => {
          const d: any = await channel.records('40l_global', { limit: 100 });
          return (d?.entries ?? []).map((e: any) => ({ name: e.user?.username ?? '?', value: fmtTime(((e.results?.stats?.finaltime ?? 0) / 1000) * 60), sub: '' }));
        })),
      },
      {
        label: 'BLITZ records', color: COL.warn, action: () => app.push(new LeaderboardScreen('BLITZ', async () => {
          const d: any = await channel.records('blitz_global', { limit: 100 });
          return (d?.entries ?? []).map((e: any) => ({ name: e.user?.username ?? '?', value: String(e.results?.stats?.score ?? 0), sub: '' }));
        })),
      },
      {
        label: 'Look up a player', sub: 'type a username', color: COL.good, action: async () => {
          const u = await keyboard('username', '', false, 32);
          if (u && u.trim()) app.push(new ProfileScreen(u.trim()));
        },
      },
      ...(online.username && online.loggedIn ? [{ label: 'My profile', color: COL.accent2, action: () => app.push(new ProfileScreen(online.username)) } as MenuItem] : []),
    ],
    onBack: () => app.pop(),
  });
}

export { rect, SCR_H };

/**
 * Dev only (autotest.txt = "qpidle"): resume the saved session and enter Quick Play without
 * pressing anything, to check the start of an online game in the emulator.
 */
export async function autotestQuickPlay(): Promise<void> {
  const ls = new LoginScreen();
  app.reset(ls);
  await ls.resume();
  if (!online.connected) return;
  app.push(multiplayerMenu());
  const qp = new QuickPlayScreen();
  app.push(qp);
  // press CLIMB once the room is joined
  setTimeout(() => (qp as any).climb(), 3000);
}

/** Dev only (autotest.txt = "chat"): resume the saved session and open the chat screen. */
export async function autotestChat(): Promise<void> {
  const ls = new LoginScreen();
  app.reset(ls);
  await ls.resume();
  if (online.connected) app.push(new ChatScreen());
}
