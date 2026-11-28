/**
 * CHAT: talk while you are not playing.
 *  - QUICK PLAY: the chat of the Quick Play room (everyone climbing the tower).
 *  - ROOM: the chat of the custom room you are in.
 *  - MESSAGES: direct messages with your friends (TETR.IO has no global chat room).
 */
import { COL, TOP_W, BOT_W, text, textWidth, frame } from '../gfx';
import { textRaw, fitRaw } from '../gfx';
import { app, drawTopBg, drawBotBg, drawHeader, drawHint, button, curInput, type Screen } from '../ui';
import { Input } from '../input';
import { online, type DmThread } from '../online';
import { keyboard } from '../keyboard';
import { skipDecode } from '../../tetrio/net/ribbon';

type Tab = 'qp' | 'room' | 'dm';
const QP_ROOM = 'X-QP';
const CHAT_SKIPS = ['game.replay.enter', 'game.replay.end', 'game.match.score', 'game.replay', 'game.replay.board'];

interface Line { who: string; content: string; color: number }

export class ChatScreen implements Screen {
  name = 'chat';
  /** online.ts skips the "DM from" toast while this screen is open */
  readonly isChat = true;
  private tab: Tab = 'qp';
  /** we joined the Quick Play room only to read its chat: leave it again on exit */
  private joinedQp = false;
  private dmSel = 0;
  private dmOpen: DmThread | null = null;
  private scroll = 0;

  constructor() {
    // other players' games and the scoreboard are not needed to chat (they cost frames)
    for (const c of CHAT_SKIPS) skipDecode.add(c);
    const room = online.client?.room;
    if (room && room.id !== QP_ROOM) this.tab = 'room';
    else this.openQp();
  }

  onDestroy(): void {
    this.leaveQpIfOurs();
    if (!online.gameconn?.inGame) for (const c of CHAT_SKIPS) skipDecode.delete(c);
  }

  private openQp(): void {
    const c = online.client;
    if (!c) return;
    if (!c.room) { c.joinRoom(QP_ROOM); this.joinedQp = true; }
  }

  private leaveQpIfOurs(): void {
    const c = online.client;
    if (this.joinedQp && c?.room?.id === QP_ROOM && !online.gameconn?.inGame) c.leaveRoom();
    this.joinedQp = false;
  }

  private setTab(t: Tab): void {
    if (t === this.tab) return;
    if (this.tab === 'qp' && t !== 'qp') this.leaveQpIfOurs();
    this.tab = t;
    this.scroll = 0;
    if (t === 'qp') this.openQp();
  }

  private friends(): { id: string; username: string; unread: number }[] {
    const list = new Map<string, { id: string; username: string; unread: number }>();
    for (const f of online.friends()) list.set(f.id, { ...f, unread: online.dms.get(f.id)?.unread ?? 0 });
    for (const t of online.dms.values()) if (!list.has(t.id)) list.set(t.id, { id: t.id, username: t.username, unread: t.unread });
    return [...list.values()].sort((a, b) => b.unread - a.unread || a.username.localeCompare(b.username));
  }

  private async openDm(id: string, username: string): Promise<void> {
    const t = online.thread(id, username);
    t.unread = 0;
    this.dmOpen = t;
    this.scroll = 0;
    try { await online.loadDms(id); } catch (e) { app.toast(`could not load messages: ${String(e).slice(0, 40)}`, COL.bad); }
  }

  private async write(): Promise<void> {
    const msg = (await keyboard('message', '', false, 200))?.trim();
    if (!msg) return;
    if (this.tab === 'dm') { if (this.dmOpen) online.sendDm(this.dmOpen.id, msg); }
    else if (this.canTalkInRoom()) online.client?.sendChat(msg);
  }

  private canTalkInRoom(): boolean {
    const room = online.client?.room;
    if (!room) return false;
    return this.tab === 'qp' ? room.id === QP_ROOM : room.id !== QP_ROOM;
  }

  update(inp: Input): void {
    if (!online.connected) { app.pop(); return; }
    if (inp.pressed('B')) {
      if (this.tab === 'dm' && this.dmOpen) { this.dmOpen = null; return; }
      app.pop();
      return;
    }
    if (inp.pressed('L')) this.setTab(this.tab === 'dm' ? 'room' : this.tab === 'room' ? 'qp' : 'dm');
    if (inp.pressed('R')) this.setTab(this.tab === 'qp' ? 'room' : this.tab === 'room' ? 'dm' : 'qp');
    if (inp.pressed('X') || inp.pressed('A') && (this.tab !== 'dm' || this.dmOpen)) void this.write();
    if (this.tab === 'dm' && !this.dmOpen) {
      const fr = this.friends();
      if (inp.pressed('DDOWN')) this.dmSel = Math.min(fr.length - 1, this.dmSel + 1);
      if (inp.pressed('DUP')) this.dmSel = Math.max(0, this.dmSel - 1);
      if (inp.pressed('A') && fr[this.dmSel]) void this.openDm(fr[this.dmSel].id, fr[this.dmSel].username);
    } else {
      if (inp.pressed('DUP')) this.scroll++;
      if (inp.pressed('DDOWN')) this.scroll = Math.max(0, this.scroll - 1);
    }
  }

  /** the messages of the current channel, oldest first */
  private lines(): Line[] {
    if (this.tab === 'dm') {
      if (!this.dmOpen) return [];
      const me = online.username;
      return this.dmOpen.msgs.map((m) => ({ who: m.mine ? me : this.dmOpen!.username, content: m.content, color: m.mine ? COL.accent2 : COL.text }));
    }
    if (!this.canTalkInRoom()) return [];
    const chat = online.client?.chat ?? [];
    // Quick Play has hundreds of players: hide the join / leave notices there, keep real messages
    const shown = this.tab === 'qp' ? chat.filter((m) => !m.system) : chat;
    return shown.map((m) => m.system
      ? { who: '', content: `${m.user?.username ? `${m.user.username} ` : ''}${m.content}`, color: COL.dim }
      : { who: m.user?.username ?? '?', content: m.content, color: COL.text });
  }

  drawTop(): void {
    drawTopBg();
    const titles: Record<Tab, string> = { qp: 'QUICK PLAY CHAT', room: 'ROOM CHAT', dm: this.dmOpen ? `MESSAGES · ${this.dmOpen.username}` : 'MESSAGES' };
    drawHeader(titles[this.tab], COL.accent2);
    frame(8, 30, TOP_W - 16, 186, 0x0b0918e0, COL.border);
    const lines = this.lines();
    const w = TOP_W - 32;
    let y = 210;
    let skip = this.scroll;
    if (!lines.length) {
      const why = this.tab === 'dm' ? (this.dmOpen ? 'no messages yet: press A to write' : 'pick a friend on the bottom screen')
        : this.tab === 'room' ? (online.client?.room && online.client.room.id !== QP_ROOM ? 'no messages yet' : 'you are not in a room (MULTIPLAYER > CUSTOM GAME / ROOM LISTING)')
          : online.client?.room && online.client.room.id !== QP_ROOM ? 'leave your room to read the Quick Play chat' : 'no messages yet';
      text(why, TOP_W / 2, 110, 0.45, COL.dim, 1, w);
    }
    for (let i = lines.length - 1; i >= 0 && y > 34; i--) {
      if (skip > 0) { skip--; continue; }
      const l = lines[i];
      const s = l.who ? `${l.who}: ${l.content}` : l.content;
      const n = Math.max(1, Math.ceil(textWidth(s, 0.42) / w));
      y -= n * 13;
      if (y < 34) break;
      textRaw(s, 16, y, 0.42, l.color, 0, w);
    }
    drawHint('L/R channel · A/X write · up/down scroll · B back', 0);
  }

  drawBottom(): void {
    drawBotBg();
    const inp = curInput;
    const tabs: [Tab, string][] = [['qp', 'QUICK PLAY'], ['room', 'ROOM'], ['dm', 'MESSAGES']];
    tabs.forEach(([t, label], i) => {
      const unread = t === 'dm' ? [...online.dms.values()].reduce((a, d) => a + d.unread, 0) : 0;
      if (button(4 + i * 105, 4, 101, 30, unread ? `${label} (${unread})` : label, inp, { size: 0.38, active: this.tab === t, color: this.tab === t ? COL.accent2 : COL.faint })) this.setTab(t);
    });
    if (this.tab === 'dm' && !this.dmOpen) {
      const fr = this.friends();
      if (!fr.length) text('no friends yet: add some on tetr.io', BOT_W / 2, 100, 0.42, COL.dim, 1);
      const top = Math.max(0, Math.min(this.dmSel - 3, fr.length - 7));
      fr.slice(top, top + 7).forEach((f, k) => {
        const i = top + k;
        if (button(8, 40 + k * 24, BOT_W - 16, 22, '', inp, { active: i === this.dmSel, color: i === this.dmSel ? COL.accent2 : COL.faint })) { this.dmSel = i; void this.openDm(f.id, f.username); }
        textRaw(fitRaw(f.username, BOT_W - 90, 0.42), 16, 44 + k * 24, 0.42, COL.text);
        if (f.unread) text(`${f.unread} new`, BOT_W - 16, 44 + k * 24, 0.4, COL.warn, 2);
      });
      drawHint('up/down + A: open · B back');
      return;
    }
    const canWrite = this.tab === 'dm' ? !!this.dmOpen : this.canTalkInRoom();
    if (button(20, 60, BOT_W - 40, 50, 'WRITE', inp, { size: 0.6, color: COL.good, disabled: !canWrite })) void this.write();
    if (this.tab === 'dm' && this.dmOpen && button(20, 120, BOT_W - 40, 34, 'BACK TO FRIENDS', inp, { size: 0.42 })) this.dmOpen = null;
    if (this.tab === 'qp') {
      const n = online.client?.room?.id === QP_ROOM ? online.client.room.players?.length ?? 0 : 0;
      if (n) text(`${n} players in Quick Play`, BOT_W / 2, 175, 0.4, COL.dim, 1);
    }
    drawHint('L/R channel · B back');
  }
}
