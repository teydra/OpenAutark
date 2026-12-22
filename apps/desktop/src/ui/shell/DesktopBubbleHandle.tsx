// Owns: the desktop sidebar's bubble handle, pointer capture and visibility state from main.
// Never: places the native floating window or decides which PC owns it.

import { signal } from '@preact/signals';
import { useBubbleHandle } from '../lib/bubble-handle.ts';
import type { BubbleHandleState, BubbleWhy } from '../../shared/api/desktop.ts';
import { HOME_SNAP, MARK_PATHS } from '../../shared/brand/autark-mark.ts';
import { bridge as desktop } from '../lib/platform.ts';
import { pushToast } from '../lib/toasts.ts';

export const desktopBubble = signal<BubbleHandleState>({ available: false, out: false });

/** Why the bubble does not come here, with what helps: at the icon, after a click on it, and in Settings. */
export const BUBBLE_WHY: Record<BubbleWhy, string> = {
  other: 'Another company\'s Autark has the bubble and didn\'t answer. Restart Autark there, then click the icon again.',
  failed: 'The bubble didn\'t open. Autark keeps trying; if it stays away, restart Autark.',
  first: 'On this disk only the company you started first can show the bubble.',
};
let asked = false; // clicked or pulled here: the reason also comes as a notice

if (desktop?.bubbleState && desktop.onBubbleState) {
  let newer = false;
  desktop.onBubbleState((state) => {
    newer = true;
    desktopBubble.value = state;
    if (state.why && asked) pushToast({ title: 'The bubble can\'t come here', body: BUBBLE_WHY[state.why] });
    if (state.why || state.out) asked = false;
  });
  void desktop.bubbleState().then((state) => { if (!newer) desktopBubble.value = state; }).catch(() => {});
}

export function DesktopBubbleHandle() {
  const { out, why } = desktopBubble.value;
  const send = desktop?.bubbleHandle;
  const handle = useBubbleHandle(desktop?.bubbleHome, (x, y, home) => {
    let pulling = false;
    return {
      move(nx, ny) {
        if (pulling) send?.('move');
        else if (Math.hypot(nx - x, ny - y) >= 5) { pulling = asked = true; send?.('pull'); }
      },
      finish(at) {
        if (!pulling) return false;
        const center = home();
        send?.(at && center && Math.hypot(at.x - center.x, at.y - center.y) <= HOME_SNAP ? 'park' : 'drop');
        return true;
      },
    };
  }, () => { asked = !out; send?.('press'); });
  return (
    <button {...handle} type="button" class={`desktop-bubble-handle${out ? ' out' : ''}`}
      aria-label="Show or move the floating Autark bubble" title={why ? BUBBLE_WHY[why] : out ? 'The bubble is out on your screen. Click to see where, drag to pull it here' : 'Click to show the bubble, drag to move it'}
    >
      <svg width="22" height="22" viewBox="0 0 512 512" aria-hidden="true">
        {MARK_PATHS.map((d) => <path fill="currentColor" d={d} />)}
      </svg>
    </button>
  );
}
