// Whether the person is at this device with this window before them: what "read" asks (chat/ChatView.tsx).
// A PC's window can stand open day and night while its person sits at another PC. So there a visible page is not enough:
// the window has the focus and had a hand on it (mouse, keys, wheel, a finger) in the last minute – the same minute after
// which the phones get their copy of a notice at once (runtime/compose/services.ts atPc). The focus alone proves nobody:
// Windows gives it to the next window when one closes, an agent's too. A phone's page is visible only while somebody
// has it open (its display goes dark by itself): there, visible is enough.
// An agent uses the same mouse and keys (computer use), so this PC's own window asks the runtime whose input it was
// before it counts (runtime/computer/injected.ts knows it for every company on this PC). A browser cannot ask that: the
// runtime it reaches may be another PC's.
// Owns: that answer, and telling when they are back. Never: what counts as read, input outside this window.

import { isPhoneApp } from '../pwa/native.ts';
import { platform } from './platform.ts';
import { rpc } from './rpc.ts';

/** After this long without a hand on the window, nobody is taken to sit at it. */
export const HAND_MS = 60_000;
/** While the person is at it, the runtime is asked this often at most whose input it is. */
export const ASK_EVERY_MS = 10_000;
/** After an agent's input, this long none is taken for the person's: a glide is many moves, and each would ask. */
export const AGENT_PAUSE_MS = 2_000;

const HAND_EVENTS = ['pointermove', 'pointerdown', 'keydown', 'wheel'] as const;

export interface AtDevicePage {
  win: Pick<Window, 'addEventListener'>;
  doc: Pick<Document, 'visibilityState' | 'hasFocus' | 'addEventListener'>;
  now(): number;
  /** A phone or tablet: the app, or a browser there. */
  phone(): boolean;
  /** Whether the input this window got just now was an agent's. Absent: this page cannot know. */
  agentInput?(): Promise<boolean>;
}

export class AtDevice {
  private readonly page: AtDevicePage;
  private hand = -Infinity;
  private x: number | undefined;
  private y: number | undefined;
  private asking = false;
  private askAgain = -Infinity;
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
    const { doc, now, agentInput } = this.page;
    // Over a window that is not in front the mouse may only pass by; a click or a key is meant for it.
    if ((event.type === 'pointermove' || event.type === 'wheel') && !doc.hasFocus()) return;
    const at = now();
    if (!agentInput) { this.handAt(at); return; }
    if (this.asking || at < this.askAgain) return;
    this.asking = true;
    void agentInput().catch(() => false).then((agents) => { // no answer: taken for the person's
      this.asking = false;
      this.askAgain = now() + (agents ? AGENT_PAUSE_MS : ASK_EVERY_MS);
      if (!agents) this.handAt(at);
    });
  }

  private handAt(at: number): void {
    const was = this.here();
    this.hand = at;
    if (!was && this.here()) this.tell();
  }

  private tell(): void {
    for (const fn of [...this.waiting]) fn();
  }
}

let device: AtDevice | undefined;

/** This window's own. main.tsx starts it before the first view, so the click that opens the first chat counts. */
export function atDevice(): AtDevice {
  if (device) return device;
  const coarse = platform === 'pwa' ? matchMedia('(pointer: coarse)') : undefined;
  return device = new AtDevice({
    win: window, doc: document, now: () => performance.now(),
    phone: () => isPhoneApp() || coarse?.matches === true,
    ...(platform === 'desktop' ? { agentInput: async () => (await rpc.call('computer.agentInput', { at: Date.now() })).agent } : {}),
  });
}
