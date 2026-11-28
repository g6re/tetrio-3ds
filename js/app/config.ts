/** Persistent settings on the SD card: handling, button binds, video, account, personal bests. */
import type { KeyName } from './input';

declare const N3DS: any;

export const GAME_ACTIONS = ['moveLeft', 'moveRight', 'softDrop', 'hardDrop', 'rotateCW', 'rotateCCW', 'rotate180', 'hold', 'retry'] as const;
export type GameAction = (typeof GAME_ACTIONS)[number];

export const ACTION_LABEL: Record<GameAction, string> = {
  moveLeft: 'Move left', moveRight: 'Move right', softDrop: 'Soft drop', hardDrop: 'Hard drop',
  rotateCW: 'Rotate CW', rotateCCW: 'Rotate CCW', rotate180: 'Rotate 180', hold: 'Hold', retry: 'Retry (solo)',
};

/** TETR.IO wire values for initial rotation / hold. */
export type IxsMode = 'off' | 'tap' | 'hold';

export interface Handling {
  arr: number; das: number; dcd: number; sdf: number;
  safelock: boolean; cancel: boolean; may20g: boolean;
  irs: IxsMode; ihs: IxsMode;
}

export interface Config {
  version: number;
  /** 'auto' follows the console language */
  lang: string;
  handling: Handling;
  binds: Record<GameAction, KeyName[]>;
  video: { ghost: boolean; grid: boolean; opponentBoard: boolean; qpOpponents: boolean; lowDetail: 'auto' | 'on' | 'off'; showFps: boolean; shake: boolean; actionText: boolean; theme: string; blockSkin: string; palette: string };
  account: { username: string; token: string; userid: string; remember: boolean };
  /** experimentalOnline: let this client PLAY online games (currently rejected by the server anticheat) */
  net: { tlsVerify: boolean; experimentalOnline: boolean; submitRecords: boolean };
  pb: { '40l'?: number; blitz?: number; arcade?: Record<string, number> };
}

export const HANDLING_LIMITS = {
  arr: { min: 0, max: 5, step: 0.1, big: 1, unit: 'F' },
  das: { min: 1, max: 20, step: 0.1, big: 1, unit: 'F' },
  dcd: { min: 0, max: 20, step: 0.1, big: 1, unit: 'F' },
  sdf: { min: 5, max: 41, step: 1, big: 5, unit: 'X' },
} as const;

export function defaultBinds(): Record<GameAction, KeyName[]> {
  return {
    moveLeft: ['DLEFT', 'CPAD_LEFT'],
    moveRight: ['DRIGHT', 'CPAD_RIGHT'],
    softDrop: ['DDOWN', 'CPAD_DOWN'],
    hardDrop: ['DUP', 'CPAD_UP'],
    rotateCW: ['A'],
    rotateCCW: ['B', 'Y'],
    rotate180: ['X'],
    hold: ['L', 'R', 'ZL', 'ZR'],
    retry: ['SELECT'],
  };
}

export function defaultConfig(): Config {
  return {
    version: 1,
    lang: 'auto',
    handling: { arr: 2, das: 10, dcd: 2, sdf: 6, safelock: true, cancel: false, may20g: true, irs: 'tap', ihs: 'tap' },
    binds: defaultBinds(),
    video: { ghost: true, grid: true, opponentBoard: true, qpOpponents: false, lowDetail: 'auto', showFps: false, shake: true, actionText: true, theme: 'dark', blockSkin: 'classic', palette: 'guideline' },
    account: { username: '', token: '', userid: '', remember: true },
    net: { tlsVerify: true, experimentalOnline: false, submitRecords: true },
    pb: {},
  };
}

const PATH = () => `${N3DS.dataDir}/config.json`;

function clamp(v: unknown, lo: number, hi: number, def: number): number {
  const n = typeof v === 'number' && Number.isFinite(v) ? v : def;
  return Math.min(hi, Math.max(lo, n));
}

export class ConfigStore {
  cfg: Config = defaultConfig();

  load(): void {
    try {
      const raw = N3DS.readFile(PATH());
      if (!raw) {
        // first run on an original 3DS / 2DS (no 804 MHz mode): start with the lightest look
        if (!N3DS.isNew3DS) Object.assign(this.cfg.video, { theme: 'speed', blockSkin: 'flat', grid: false });
        return;
      }
      const j = JSON.parse(raw);
      const d = defaultConfig();
      const h = j.handling ?? {};
      d.handling = {
        arr: clamp(h.arr, 0, 5, 2), das: clamp(h.das, 1, 20, 10), dcd: clamp(h.dcd, 0, 20, 2), sdf: clamp(h.sdf, 5, 41, 6),
        safelock: h.safelock ?? true, cancel: h.cancel ?? false, may20g: h.may20g ?? true,
        irs: ['off', 'tap', 'hold'].includes(h.irs) ? h.irs : 'tap',
        ihs: ['off', 'tap', 'hold'].includes(h.ihs) ? h.ihs : 'tap',
      };
      if (j.binds) for (const a of Object.keys(d.binds) as GameAction[]) if (Array.isArray(j.binds[a])) d.binds[a] = j.binds[a];
      d.video = { ...d.video, ...(j.video ?? {}) };
      d.account = { ...d.account, ...(j.account ?? {}) };
      d.net = { ...d.net, ...(j.net ?? {}) };
      d.pb = { ...(j.pb ?? {}) };
      if (['auto', 'en', 'es'].includes(j.lang)) d.lang = j.lang;
      this.cfg = d;
    } catch (e) {
      console.warn('config load failed', e);
    }
  }

  save(): void {
    const out: Config = JSON.parse(JSON.stringify(this.cfg));
    if (!out.account.remember) out.account.token = '';
    if (!N3DS.writeFile(PATH(), JSON.stringify(out, null, 1))) console.warn('config save failed');
  }

  /** handling object for server.authorize / the engine */
  wireHandling(): Handling { return { ...this.cfg.handling }; }
}

export const config = new ConfigStore();
