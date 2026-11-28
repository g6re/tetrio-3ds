/** 3DS buttons (libctru KEY_* bits) + per-frame input state with menu auto-repeat. */

export const KEY = {
  A: 1 << 0, B: 1 << 1, SELECT: 1 << 2, START: 1 << 3,
  DRIGHT: 1 << 4, DLEFT: 1 << 5, DUP: 1 << 6, DDOWN: 1 << 7,
  R: 1 << 8, L: 1 << 9, X: 1 << 10, Y: 1 << 11,
  ZL: 1 << 14, ZR: 1 << 15, TOUCH: 1 << 20,
  CSTICK_RIGHT: 1 << 24, CSTICK_LEFT: 1 << 25, CSTICK_UP: 1 << 26, CSTICK_DOWN: 1 << 27,
  CPAD_RIGHT: 1 << 28, CPAD_LEFT: 1 << 29, CPAD_UP: 1 << 30, CPAD_DOWN: 2 ** 31,
} as const;
export type KeyName = keyof typeof KEY;

/** Buttons the player may bind (excludes START, reserved for pause/menu). */
export const BINDABLE: KeyName[] = [
  'A', 'B', 'X', 'Y', 'L', 'R', 'ZL', 'ZR', 'SELECT',
  'DUP', 'DDOWN', 'DLEFT', 'DRIGHT',
  'CPAD_UP', 'CPAD_DOWN', 'CPAD_LEFT', 'CPAD_RIGHT',
  'CSTICK_UP', 'CSTICK_DOWN', 'CSTICK_LEFT', 'CSTICK_RIGHT',
];

export const KEY_LABEL: Record<string, string> = {
  A: 'A', B: 'B', X: 'X', Y: 'Y', L: 'L', R: 'R', ZL: 'ZL', ZR: 'ZR', SELECT: 'SELECT', START: 'START',
  DUP: 'D-Up', DDOWN: 'D-Down', DLEFT: 'D-Left', DRIGHT: 'D-Right',
  CPAD_UP: 'Pad-Up', CPAD_DOWN: 'Pad-Down', CPAD_LEFT: 'Pad-Left', CPAD_RIGHT: 'Pad-Right',
  CSTICK_UP: 'C-Up', CSTICK_DOWN: 'C-Down', CSTICK_LEFT: 'C-Left', CSTICK_RIGHT: 'C-Right',
};

export function has(mask: number, k: KeyName): boolean {
  // unsigned-safe test (CPAD_DOWN is bit 31)
  return Math.floor(mask / KEY[k]) % 2 === 1;
}

export class Input {
  down = 0;
  held = 0;
  up = 0;
  tx = 0;
  ty = 0;
  touching = false;
  /** touch began this frame */
  tapped = false;
  /** touch released this frame (at last touch position) */
  released = false;
  private wasTouching = false;
  private lastTx = 0;
  private lastTy = 0;
  private repeatKey = 0;
  private repeatAt = 0;
  private repeatFired = 0;
  /** keys that auto-repeat this frame (menu navigation) */
  repeat = 0;

  update(down: number, held: number, up: number, tx: number, ty: number, touching: boolean, now: number): void {
    this.down = down; this.held = held; this.up = up;
    this.tapped = touching && !this.wasTouching;
    this.released = !touching && this.wasTouching;
    if (touching) { this.tx = tx; this.ty = ty; this.lastTx = tx; this.lastTy = ty; }
    else { this.tx = this.lastTx; this.ty = this.lastTy; }
    this.touching = touching;
    this.wasTouching = touching;

    // menu auto-repeat for directions
    const dirs: KeyName[] = ['DUP', 'DDOWN', 'DLEFT', 'DRIGHT', 'CPAD_UP', 'CPAD_DOWN', 'CPAD_LEFT', 'CPAD_RIGHT', 'L', 'R'];
    this.repeat = 0;
    let cur = 0;
    for (const k of dirs) if (has(held, k)) { cur = KEY[k]; break; }
    if (cur && has(down, keyOf(cur))) {
      this.repeatKey = cur; this.repeatAt = now + 280; this.repeatFired = 0;
      this.repeat = cur;
    } else if (cur && cur === this.repeatKey && now >= this.repeatAt) {
      this.repeat = cur;
      this.repeatFired++;
      this.repeatAt = now + (this.repeatFired > 8 ? 40 : 85);
    } else if (!cur) {
      this.repeatKey = 0;
    }
  }

  pressed(k: KeyName): boolean { return has(this.down, k); }
  isHeld(k: KeyName): boolean { return has(this.held, k); }
  /** navigation press including auto-repeat */
  nav(k: 'up' | 'down' | 'left' | 'right'): boolean {
    const m = { up: ['DUP', 'CPAD_UP'], down: ['DDOWN', 'CPAD_DOWN'], left: ['DLEFT', 'CPAD_LEFT'], right: ['DRIGHT', 'CPAD_RIGHT'] }[k] as KeyName[];
    return m.some((n) => this.repeat === KEY[n]);
  }
  navL(): boolean { return this.repeat === KEY.L; }
  navR(): boolean { return this.repeat === KEY.R; }
  /** tap released inside rect */
  tapIn(x: number, y: number, w: number, h: number): boolean {
    return this.released && this.tx >= x && this.tx < x + w && this.ty >= y && this.ty < y + h;
  }
  touchIn(x: number, y: number, w: number, h: number): boolean {
    return this.touching && this.tx >= x && this.tx < x + w && this.ty >= y && this.ty < y + h;
  }
  /** first pressed bindable button this frame */
  firstPressed(): KeyName | null {
    for (const k of BINDABLE) if (has(this.down, k)) return k;
    return null;
  }
}

function keyOf(bit: number): KeyName {
  for (const [k, v] of Object.entries(KEY)) if (v === bit) return k as KeyName;
  return 'A';
}
