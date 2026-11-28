/** Promise wrapper around the system software keyboard (runs between frames). */
declare const N3DS: any;
import { tr } from './i18n';

let pending: ((v: string | null) => void) | null = null;

(globalThis as any).__kbdResult = (v: string | null) => {
  const p = pending;
  pending = null;
  p?.(v);
};

export function keyboard(hint: string, initial = '', password = false, maxLength = 100): Promise<string | null> {
  if (pending) return Promise.resolve(null);
  return new Promise((resolve) => {
    pending = resolve;
    N3DS.keyboard(tr(hint), initial, password, maxLength);
  });
}
