/** CONFIG: handling, controls (button remap), video, account/network. */
import { COL, text, textS, TOP_W, THEMES, BLOCK_SKINS, PALETTES, applyTheme, applyBlockSkin, applyPalette, applyLowDetail, T, PIECE_COL, batch, glass, gloss, frost, onGloss, roundRect } from '../gfx';
import { Menu, app, drawTopBg, drawHeader, drawHint, type MenuItem, type Screen } from '../ui';
import { Input, KEY_LABEL, BINDABLE, has, type KeyName } from '../input';
import { config, GAME_ACTIONS, ACTION_LABEL, HANDLING_LIMITS, defaultBinds, defaultConfig, type GameAction, type IxsMode } from '../config';
import { online } from '../online';
import { LANGS, applyLanguage } from '../i18n';

const round1 = (v: number) => Math.round(v * 10) / 10;

function numItem(key: 'arr' | 'das' | 'dcd' | 'sdf', label: string, sub: string, onChange: () => void): MenuItem {
  const lim = HANDLING_LIMITS[key];
  return {
    label,
    sub,
    value: () => {
      const v = config.cfg.handling[key];
      if (key === 'sdf') return v >= 41 ? 'INSTANT' : `${v}X`;
      return `${v.toFixed(1)}F (${Math.round((v * 1000) / 60)}ms)`;
    },
    adjust: (dir, big) => {
      const h = config.cfg.handling;
      h[key] = round1(Math.min(lim.max, Math.max(lim.min, h[key] + dir * (big ? lim.big : lim.step))));
      onChange();
    },
  };
}

function boolItem(label: string, sub: string, get: () => boolean, set: (v: boolean) => void, onChange?: () => void): MenuItem {
  return {
    label, sub,
    value: () => (get() ? 'ON' : 'OFF'),
    action: () => { set(!get()); onChange?.(); },
    adjust: () => { set(!get()); onChange?.(); },
  };
}

function ixsItem(key: 'irs' | 'ihs', label: string, sub: string, onChange: () => void): MenuItem {
  const modes: IxsMode[] = ['off', 'tap', 'hold'];
  const cycle = (dir: number) => {
    const h = config.cfg.handling;
    h[key] = modes[(modes.indexOf(h[key]) + dir + modes.length) % modes.length];
    onChange();
  };
  return { label, sub, value: () => config.cfg.handling[key].toUpperCase(), action: () => cycle(1), adjust: (d) => cycle(d) };
}

export function handlingMenu(): Menu {
  let changed = false;
  const mark = () => { changed = true; };
  return new Menu({
    title: 'HANDLING',
    color: COL.config,
    hint: 'Left/Right adjust · L/R big step · B save & back',
    items: [
      numItem('arr', 'ARR', 'Automatic Repeat Rate: how fast pieces move once auto-shift kicks in (0 = instant).', mark),
      numItem('das', 'DAS', 'Delayed Auto Shift: how long you hold left/right before the piece auto-shifts.', mark),
      numItem('dcd', 'DCD', 'DAS Cut Delay: pauses auto-shift after a rotation or new piece.', mark),
      numItem('sdf', 'SDF', 'Soft Drop Factor: soft drop speed multiplier (41 = instant).', mark),
      boolItem('Prevent accidental hard drops', 'Safelock: blocks a hard drop right after a piece locks by itself.', () => config.cfg.handling.safelock, (v) => { config.cfg.handling.safelock = v; }, mark),
      boolItem('Cancel DAS on direction change', 'When pressing the opposite direction, restart DAS.', () => config.cfg.handling.cancel, (v) => { config.cfg.handling.cancel = v; }, mark),
      boolItem('Allow 20G soft drop', 'Lets instant soft drop work even at high gravity.', () => config.cfg.handling.may20g, (v) => { config.cfg.handling.may20g = v; }, mark),
      ixsItem('irs', 'Initial Rotation (IRS)', 'Rotate the next piece as it spawns if a rotate key is pressed/held.', mark),
      ixsItem('ihs', 'Initial Hold (IHS)', 'Hold the next piece as it spawns if hold is pressed/held.', mark),
      {
        label: 'Reset to defaults', color: COL.bad,
        action: () => { config.cfg.handling = defaultConfig().handling; mark(); app.toast('handling reset', COL.warn); },
      },
    ],
    onBack: () => {
      config.save();
      app.pop();
      if (changed) void online.applyHandling();
    },
  });
}

/** Controls: pick an action, then press the button to bind. */
class BindCapture implements Screen {
  name = 'bind';
  private armedAt = 0;
  private frames = 0;
  constructor(private action: GameAction, private add: boolean) {}
  update(inp: Input): void {
    this.frames++;
    if (this.frames < 3) return; // ignore the A press that opened us
    if (inp.pressed('START')) { app.pop(); return; }
    const k = inp.firstPressed();
    if (!k) return;
    const binds = config.cfg.binds;
    if (this.add) {
      if (!binds[this.action].includes(k)) binds[this.action].push(k);
    } else {
      binds[this.action] = [k];
    }
    // a button may only trigger one action: remove it from the others
    for (const a of GAME_ACTIONS) if (a !== this.action) binds[a] = binds[a].filter((x) => x !== k);
    config.save();
    app.toast(`${ACTION_LABEL[this.action]} → ${KEY_LABEL[k]}`, COL.good);
    app.pop();
  }
  drawTop(): void {
    drawTopBg();
    drawHeader('CONTROLS', COL.config);
    text(ACTION_LABEL[this.action], TOP_W / 2, 70, 0.9, COL.accent, 1);
    text(this.add ? 'Press a button to ADD to this action' : 'Press a button to bind', TOP_W / 2, 120, 0.55, COL.text, 1);
    text('(D-Pad, Circle Pad, C-Stick, A/B/X/Y, L/R, ZL/ZR, SELECT)', TOP_W / 2, 150, 0.42, COL.dim, 1);
    drawHint('START cancel', 0);
  }
  drawBottom(): void {
    const b = (globalThis as any).N3DS;
    b.clear(1, COL.bg);
    text('waiting for input…', 160, 110, 0.6, COL.warn, 1);
  }
}

export function controlsMenu(): Menu {
  const items = (): MenuItem[] => [
    ...GAME_ACTIONS.map((a): MenuItem => ({
      label: ACTION_LABEL[a],
      sub: 'A: rebind (replace)   Y: add another button   X: clear',
      value: () => config.cfg.binds[a].map((k) => KEY_LABEL[k] ?? k).join(', ') || '—',
      action: () => app.push(new BindCapture(a, false)),
    })),
    { label: 'Reset controls to defaults', color: COL.bad, action: () => { config.cfg.binds = defaultBinds(); config.save(); app.toast('controls reset', COL.warn); } },
  ];
  return new Menu({
    title: 'CONTROLS',
    color: COL.config,
    hint: 'A rebind · Y add button · X clear · B back · START = pause (fixed)',
    items,
    rowH: 30,
    onBack: () => { config.save(); app.pop(); },
    onUpdate: (inp, sel) => {
      const idx = items().indexOf(sel as MenuItem);
      const a = GAME_ACTIONS.find((x) => ACTION_LABEL[x] === (sel?.label as string));
      if (!a) return;
      if (inp.pressed('Y')) app.push(new BindCapture(a, true));
      if (inp.pressed('X')) { config.cfg.binds[a] = []; config.save(); }
      void idx;
    },
  });
}

const LOW_MODES: ('auto' | 'on' | 'off')[] = ['auto', 'on', 'off'];

/** everything set for the least work per frame (old 3DS/2DS) */
export function applyPerformancePreset(): void {
  const v = config.cfg.video;
  v.theme = 'speed'; v.blockSkin = 'flat'; v.lowDetail = 'on';
  v.grid = false; v.shake = false; v.actionText = false; v.qpOpponents = false;
  applyTheme(v.theme); applyBlockSkin(v.blockSkin); applyLowDetail(v.lowDetail);
  config.save();
}

export function videoMenu(): Menu {
  const v = config.cfg.video;
  const save = () => config.save();
  return new Menu({
    title: 'VIDEO',
    color: COL.config,
    items: [
      boolItem('Ghost piece', 'Show where the piece will land.', () => v.ghost, (x) => { v.ghost = x; }, save),
      { label: 'PERFORMANCE PRESET', sub: 'least lag: Speed theme, Flat blocks, low detail, no grid / bounce / popups, no Quick Play opponents', color: COL.good, action: () => { applyPerformancePreset(); app.toast('performance preset applied', COL.good); } },
      boolItem('Board grid', 'Faint grid lines on the board.', () => v.grid, (x) => { v.grid = x; }, save),
      {
        label: 'Low detail',
        sub: 'Flat panels, no text shadows or grid: smoother on the original 3DS/2DS. AUTO turns it on there.',
        value: () => (v.lowDetail ?? 'auto').toUpperCase(),
        action: () => { v.lowDetail = LOW_MODES[(LOW_MODES.indexOf(v.lowDetail ?? 'auto') + 1) % 3]; applyLowDetail(v.lowDetail); save(); },
        adjust: (d: number) => { v.lowDetail = LOW_MODES[(LOW_MODES.indexOf(v.lowDetail ?? 'auto') + 3 + (d > 0 ? 1 : -1)) % 3]; applyLowDetail(v.lowDetail); save(); },
      },
      boolItem('Opponent boards', 'Draw opponents on the bottom screen in multiplayer.', () => v.opponentBoard, (x) => { v.opponentBoard = x; }, save),
      boolItem('Show FPS', 'Frame rate counter in the corner of the bottom screen.', () => v.showFps, (x) => { v.showFps = x; }, save),
      boolItem('Quick Play opponents', 'Follow 3 other climbers in Quick Play. Off = less lag.', () => v.qpOpponents, (x) => { v.qpOpponents = x; }, save),
      boolItem('Board bounce', 'Small shake on hard drop.', () => v.shake, (x) => { v.shake = x; }, save),
      boolItem('Action text', 'Show T-SPIN / QUAD / COMBO popups.', () => v.actionText, (x) => { v.actionText = x; }, save),
    ],
    onBack: () => { config.save(); app.pop(); },
  });
}

// sample stack for the skins preview (rows top->bottom, letters = piece colors)
const PREVIEW = [
  '..........',
  '....tt....',
  '...ttt..o.',
  'z.....oooo',
  'zz.jj.oooi',
  'lzsjjsslli',
  'lzssjjslli',
  'llsgjjjlgi',
];

function cycle<T extends { id: string }>(list: T[], cur: string, dir: number): T {
  const i = Math.max(0, list.findIndex((x) => x.id === cur));
  return list[(i + dir + list.length) % list.length];
}

export function skinsMenu(): Menu {
  const v = config.cfg.video;
  const save = () => config.save();
  return new Menu({
    title: 'SKINS',
    color: COL.accent,
    hint: 'Left/Right or A to change · B save & back',
    items: [
      {
        label: 'Menu theme', sub: () => THEMES.find((t) => t.id === v.theme)?.desc ?? '',
        value: () => THEMES.find((t) => t.id === v.theme)?.name ?? v.theme,
        action: () => { v.theme = cycle(THEMES, v.theme, 1).id; applyTheme(v.theme); save(); },
        adjust: (d) => { v.theme = cycle(THEMES, v.theme, d).id; applyTheme(v.theme); save(); },
      },
      {
        label: 'Block skin', sub: () => BLOCK_SKINS.find((t) => t.id === v.blockSkin)?.desc ?? '',
        value: () => BLOCK_SKINS.find((t) => t.id === v.blockSkin)?.name ?? v.blockSkin,
        action: () => { v.blockSkin = cycle(BLOCK_SKINS, v.blockSkin, 1).id; applyBlockSkin(v.blockSkin); save(); },
        adjust: (d) => { v.blockSkin = cycle(BLOCK_SKINS, v.blockSkin, d).id; applyBlockSkin(v.blockSkin); save(); },
      },
      {
        label: 'Color palette', sub: 'colors of the 7 pieces and garbage',
        value: () => PALETTES.find((t) => t.id === v.palette)?.name ?? v.palette,
        action: () => { v.palette = cycle(PALETTES, v.palette, 1).id; applyPalette(v.palette); save(); },
        adjust: (d) => { v.palette = cycle(PALETTES, v.palette, d).id; applyPalette(v.palette); save(); },
      },
      {
        label: 'PERFORMANCE PRESET', sub: 'least lag: Speed theme, Flat blocks, low detail, no grid / bounce / popups, no Quick Play opponents', color: COL.good,
        action: () => { applyPerformancePreset(); app.toast('performance preset applied', COL.good); },
      },
      {
        label: 'Reset (Dark)', color: COL.bad,
        action: () => { v.theme = 'dark'; v.blockSkin = 'classic'; v.palette = 'guideline'; applyTheme('dark'); applyBlockSkin('classic'); applyPalette('guideline'); save(); app.toast('skins reset', COL.warn); },
      },
    ],
    onBack: () => { save(); app.pop(); },
    drawTopExtra: (sel) => {
      glass(14, 40, TOP_W - 28, 172, 14);
      // mini board
      const cs = 11, bx = 30, by = 52;
      roundRect(bx - 3, by - 3, 10 * cs + 6, PREVIEW.length * cs + 6, 4, T.boardRim);
      roundRect(bx - 1, by - 1, 10 * cs + 2, PREVIEW.length * cs + 2, 3, T.boardBg);
      // plain loops: spreading a string ([...row]) throws 'out of memory' in QuickJS on the 3DS
      for (let r = 0; r < PREVIEW.length; r++) {
        const row = PREVIEW[r];
        for (let c = 0; c < row.length; c++) {
          const ch = row.charAt(c);
          if (ch !== '.') batch.cell(bx + c * cs, by + r * cs, cs, PIECE_COL[ch]);
        }
      }
      // the 7 pieces big, in a row under the board
      ['i', 'o', 't', 's', 'z', 'l', 'j'].forEach((k, i) => batch.cell(bx + i * 16, by + PREVIEW.length * cs + 14, 14, PIECE_COL[k]));
      batch.flush();
      // theme sample
      const rx = 166;
      const lab = sel ? (typeof sel.label === 'function' ? sel.label() : sel.label) : '';
      textS(lab, rx, 50, 0.55, COL.text);
      const val = sel?.value?.() ?? '';
      textS(val, rx, 70, 0.75, COL.text);
      const sub = sel?.sub ? (typeof sel.sub === 'function' ? sel.sub() : sel.sub) : '';
      if (sub) text(sub, rx, 98, 0.4, COL.dim, 0, TOP_W - rx - 24);
      gloss(rx, 140, 96, 24, COL.accent);
      textS('BUTTON', rx + 48, 144, 0.45, onGloss(), 1);
      frost(rx + 104, 140, 96, 24, 12);
      text('OPTION', rx + 152, 144, 0.45, COL.ink, 1);
      text('< > to change', rx, 176, 0.4, COL.dim);
    },
  });
}

export function configMenu(): Menu {
  return new Menu({
    title: 'CONFIG',
    color: COL.config,
    items: [
      {
        label: 'Language', sub: 'app language (Auto follows the console)', color: COL.accent,
        value: () => LANGS.find((l) => l.id === config.cfg.lang)?.name ?? 'Auto',
        action: () => { config.cfg.lang = cycle(LANGS, config.cfg.lang, 1).id; applyLanguage(config.cfg.lang); config.save(); },
        adjust: (d) => { config.cfg.lang = cycle(LANGS, config.cfg.lang, d).id; applyLanguage(config.cfg.lang); config.save(); },
      },
      { label: 'HANDLING', sub: 'DAS, ARR, DCD, SDF and other handling settings', color: COL.config, action: () => app.push(handlingMenu()) },
      { label: 'CONTROLS', sub: 'remap every action to any button', color: COL.config, action: () => app.push(controlsMenu()) },
      { label: 'SKINS', sub: 'menu theme, block skin and color palette', color: COL.accent, action: () => app.push(skinsMenu()) },
      { label: 'VIDEO', sub: 'ghost, grid, opponent boards, effects', color: COL.config, action: () => app.push(videoMenu()) },
      boolItem('Remember login', 'Keep the session token on the SD card so you do not have to type your password again.', () => config.cfg.account.remember, (x) => { config.cfg.account.remember = x; }, () => config.save()),
      boolItem('Submit records to TETR.IO', 'Send your finished 40 LINES / BLITZ games to your TETR.IO profile (needs a logged-in account). Records are always saved on the SD card too.', () => config.cfg.net.submitRecords, (x) => { config.cfg.net.submitRecords = x; }, () => config.save()),
      boolItem('Verify TLS certificates', 'Leave ON. Only turn off if connecting fails with a certificate error.', () => config.cfg.net.tlsVerify, (x) => { config.cfg.net.tlsVerify = x; (globalThis as any).N3DS.setTlsVerify(x); }, () => config.save()),
    ],
    onBack: () => { config.save(); app.pop(); },
  });
}

export { has, BINDABLE };
export type { KeyName };
