// Headless smoke test of romfs/app.js under desktop QuickJS-ng (same engine as the 3DS build).
// Usage: qjs --std tools/qjs-harness.js
// Stubs the native N3DS API (no graphics, no network) and scripts some input:
// boot -> "Play offline" -> SOLO -> 40 LINES, then mashes hard drop/moves for a while.
/* global std */
let t = 0;
const calls = { text: 0, rect: 0, rects: 0 };
const files = {};
globalThis.N3DS = {
  platform: 'qjs-test', isNew3DS: false, dataDir: '/sd/3ds/tetrio3ds',
  now: () => t,
  log: (s) => print(s),
  exit: () => { print('EXIT called'); },
  wifi: () => 1, systemLanguage: () => 1,
  random: (n) => { const b = new Uint8Array(n); for (let i = 0; i < n; i++) b[i] = (Math.random() * 256) | 0; return b.buffer; },
  aesCbcEncrypt: (k, iv, d) => new ArrayBuffer(16),
  readFile: (p) => files[p] ?? null,
  writeFile: (p, s) => { files[p] = s; return true; },
  keyboard: () => {},
  setTlsVerify: () => {},
  screen: () => {}, clear: () => {},
  rect: () => { calls.rect++; }, rectv: () => {}, circle: () => {}, roundRect: () => { calls.rect++; }, image: () => {}, imageSize: () => [292, 64],
  rects: (a, n) => { calls.rects += n; },
  text: () => { calls.text++; }, textWidth: (s, sz) => String(s).length * 30 * sz * 0.5,
  netOpen: () => { throw new Error('no network in harness'); },
  netPoll: () => -1, netError: () => 'n/a', netSend: () => {}, netRecv: () => null, netClose: () => {},
};

std.loadScript('romfs/app.js');

const K = { A: 1, B: 2, SELECT: 4, START: 8, DRIGHT: 16, DLEFT: 32, DUP: 64, DDOWN: 128 };
let held = 0;
function frame(press = 0) {
  const prev = held;
  held = press;
  const down = held & ~prev, up = prev & ~held;
  t += 1000 / 60;
  globalThis.__frame(down, held, up, 0, 0, false);
}
function tap(k, n = 1) { for (let i = 0; i < n; i++) { frame(k); frame(0); } }

frame(0); frame(0);
// login menu: items = Log in, Play as guest, Play offline, Exit  -> move down twice, A
tap(K.DDOWN, 2); tap(K.A);
// home: MULTIPLAYER(disabled), SOLO -> down, A
tap(K.DDOWN); tap(K.A);
// solo: 40 LINES -> A
tap(K.A);
// wait countdown
for (let i = 0; i < 100; i++) frame(0);
const t0 = Date.now();
const pattern = [K.DLEFT, 0, K.A, 0, K.DUP, 0, K.DRIGHT, K.DRIGHT, 0, K.DUP, 0, K.B, 0, K.DUP, 0];
for (let i = 0; i < 3000; i++) frame(pattern[i % pattern.length]);
print(`ran 3000 frames in ${Date.now() - t0}ms; draw calls text=${calls.text} rect=${calls.rect} batched=${calls.rects}`);
for (const l of globalThis.__logLines.slice(-10)) print(l);
