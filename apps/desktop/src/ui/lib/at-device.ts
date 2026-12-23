// Whether the person is at this device with this window before them: what "read" asks (chat/ChatView.tsx).
// A PC's window can stand open day and night while its person sits at another PC. So there a visible page is not enough:
// the window has the focus and had a hand on it (mouse, keys, wheel, a finger) in the last minute – the same minute after
// which the phones get their copy of a notice at once (runtime/compose/services.ts atPc). The focus alone proves nobody:
// Windows gives it to the next window when one closes, an agent's too. A phone's page is visible only while somebody
// has it open (its display goes dark by itself): there, visible is enough.
// Not seen: an agent's mouse that moves over this window while it has the focus.
// Owns: that answer, and telling when they are back. Never: what counts as read, RPC, input outside this window.

import { isPhoneApp } from '../pwa/native.ts';
import { platform } from './platform.ts';

/** After this long without a hand on the window, nobody is taken to sit at it. */
export const HAND_MS = 60_000;

const HAND_EVENTS = ['pointermove', 'pointerdown', 'keydown', 'wheel'] as const;

export interface AtDevicePage {
  win: Pick<Window, 'addEventListener'>;
  doc: Pick<Document, 'visibilityState' | 'hasFocus' | 'addEventListener'>;
  now(): number;
  /** A phone or tablet: the app, or a browser there. */
  phone(): boolean;
}

export class AtDevice {
  private readonly page: AtDevicePage;
  private hand = -Infinity;
  private x: number | undefined;
  private y: number | undefined;
  private readonly waiting = new Set<() => void>();

  constructor(page: AtDevicePage) {
    this.page = page;
    for (const type of HAND_EVENTS) page.win.addEventListener(type, (event) => this.touched(event), { capture: true, passive: true });
    const back = () => { if (this.here()) this.tell(); };
    page.win.addEventListener('focus', back);
    page.doc.addEventListener('visibilitychange', back);
  }

  here(): boolean {
    const { doc } = this.page;
    if (doc.visibilityState !== 'visible') return false;
    return this.page.phone() || (doc.hasFocus() && this.page.now() - this.hand < HAND_MS);
  }

  /** Runs `fn` now if the person is here, and each time they come back; returns the stop. */
  whenHere(fn: () => void): () => void {
    this.waiting.add(fn);
    if (this.here()) fn();
    return () => { this.waiting.delete(fn); };
  }

  private touched(event: Event): void {
    if (event.type === 'pointermove') {
      // The browser may report a move when the page shifts under a still mouse, as a new line does:
      // only another place on the screen is a hand.
      const { screenX, screenY } = event as PointerEvent;
      const moved = this.x !== undefined && (this.x !== screenX || this.y !== screenY);
      this.x = screenX;
      this.y = screenY;
      if (!moved) return;
    }
    const was = this.here();
    this.hand = this.page.now();
    if (!was && this.here()) this.tell();
  }

  private tell(): void {
    for (const fn of [...this.waiting]) fn();
  }
}

let device: AtDevice | undefined;

/** This window's own. main.tsx starts it before the first view, so the click that opens the first chat counts. */
export function atDevice(): AtDevice {
  return device ??= new AtDevice({
    win: window, doc: document, now: () => performance.now(),
    phone: () => isPhoneApp() || (platform === 'pwa' && matchMedia('(pointer: coarse)').matches),
  });
}
