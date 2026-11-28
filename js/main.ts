/** tetrio-3ds entry: installs runtime shims, then drives the app from the native frame loop. */
import './shims/globals';
import './shims/net';
import { pollNet } from './shims/net';
import { Input, KEY } from './app/input';
import { app, setCurInput } from './app/ui';
import { config } from './app/config';
import { online } from './app/online';
import { LoginScreen, homeMenu, startSolo, autotestQuickPlay, startArcade, autotestChat } from './app/screens/menus';
import { warmupOfficialCore } from './tetrio/official/host';
import { skinsMenu, handlingMenu } from './app/screens/config';
import { COL, applyTheme, applyBlockSkin, applyPalette, applyLowDetail } from './app/gfx';
import { applyLanguage } from './app/i18n';

declare const N3DS: any;

config.load();
applyLanguage(config.cfg.lang);
applyTheme(config.cfg.video.theme);
applyLowDetail(config.cfg.video.lowDetail ?? 'auto');
applyBlockSkin(config.cfg.video.blockSkin);
applyPalette(config.cfg.video.palette);
N3DS.setTlsVerify?.(config.cfg.net.tlsVerify);
app.status = 'offline';
app.statusColor = COL.faint;

online.on('disconnected', () => {
  // drop back to HOME; the user can reconnect from there
  app.reset(homeMenu());
});

const input = new Input();

// --- demo autoplay (screenshots): rotate / shift / hard-drop each piece by a fixed pattern ---
let demoHeld: (() => number) | null = null;
let demoPrev = 0;
function startDemo(): void {
  const plan: [number, number][] = [[0, -4], [1, 4], [0, -1], [2, 2], [0, 0], [3, -3], [1, 3], [0, -2], [0, 4], [1, 1], [2, -4], [0, 2], [3, 0], [0, -3], [1, 5]];
  const seq: number[] = [];
  for (let k = 0; k < 4; k++) for (const [rot, dx] of plan) {
    for (let r = 0; r < rot; r++) seq.push(KEY.A, 0, 0);
    for (let m = 0; m < Math.abs(dx); m++) seq.push(dx < 0 ? KEY.DLEFT : KEY.DRIGHT, 0);
    seq.push(0, 0, KEY.DUP, 0, 0, 0, 0, 0, 0, 0);
  }
  let i = 0, wait = 110; // wait out READY/GO
  demoHeld = () => (wait-- > 0 ? 0 : i < seq.length ? seq[i++] : 0);
}
let last = N3DS.now();
let started = false;

(globalThis as any).__frame = (down: number, held: number, up: number, tx: number, ty: number, touching: boolean): boolean => {
  const now = N3DS.now();
  const dt = Math.min(100, now - last);
  last = now;
  if (!started) { started = true; app.push(new LoginScreen()); }
  (globalThis as any).__runTimers();
  pollNet();
  if (app.profiling) app.prof.net += N3DS.now() - now;
  if (demoHeld) {
    // demo mode: scripted button presses go through the normal input path
    const h = demoHeld();
    down = h & ~demoPrev; up = demoPrev & ~h; held = h; demoPrev = h;
  }
  input.update(down, held, up, tx, ty, touching, now);
  setCurInput(input);
  app.frame(input, dt);
  return true;
};

console.log(`tetrio-3ds started (${N3DS.platform}${N3DS.isNew3DS ? ', new3ds' : ''})`);

// debug handle for test harnesses
(globalThis as any).__dbg = { app, online, config };

// Screenshot / preview mode (dev only): put one of skins | game | home | handling | demo in
// <dataDir>/autotest.txt to open that screen at boot (demo plays a scripted 40 LINES run).
const auto = String(N3DS.readFile(`${N3DS.dataDir}/autotest.txt`) ?? '').trim();
// the official game core is large; load it while the title screen is up, not when a game starts
app.toast('loading game engine…', COL.accent2, 5000);
setTimeout(() => { try { warmupOfficialCore(); } catch (e) { console.error('core load failed', e); } }, 400);

if (auto === 'chat') setTimeout(() => void autotestChat(), 500);
else if (auto.startsWith('arcade:')) setTimeout(() => { app.reset(homeMenu()); startArcade(auto.slice(7)); startDemo(); }, 300);
else if (auto === 'qpidle') { app.profiling = true; setTimeout(() => void autotestQuickPlay(), 500); }
else if (auto === 'skins' || auto === 'game' || auto === 'home' || auto === 'handling' || auto === 'demo') {
  // emulator previews / screenshots: open a screen directly
  setTimeout(() => {
    app.reset(homeMenu());
    if (auto === 'skins') app.push(skinsMenu());
    else if (auto === 'handling') app.push(handlingMenu());
    else if (auto === 'game' || auto === 'demo') startSolo('40l');
    if (auto === 'demo') { startDemo(); app.profiling = true; }
  }, 300);
}
