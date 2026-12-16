// Owns: the desktop sidebar's bubble handle, pointer capture and visibility state from main.
// Never: places the native floating window or decides which PC owns it.

import type { ComponentChildren } from 'preact';
import { signal } from '@preact/signals';
import { useBubbleHandle } from '../lib/bubble-handle.ts';
import type { BubbleHandleState } from '../../shared/api/desktop.ts';
import { HOME_SNAP, MARK_PATHS } from '../../shared/brand/autark-mark.ts';
import type { HeaderCell } from '../lib/header-model.ts';
import { bridge as desktop } from '../lib/platform.ts';

export const desktopBubble = signal<BubbleHandleState>({ available: false, out: false });

if (desktop?.bubbleState && desktop.onBubbleState) {
  let newer = false;
  desktop.onBubbleState((state) => { newer = true; desktopBubble.value = state; });
  void desktop.bubbleState().then((state) => { if (!newer) desktopBubble.value = state; }).catch(() => {});
}

/** The sidebar's lead (shell/Sidebar.tsx): the bubble icon, then `beside` (the sidebar toggle) – both left of the title. */
export function desktopBubbleLead(beside: ComponentChildren): HeaderCell {
  return { id: 'bubble', slot: <span class="sidebar-lead-pair"><DesktopBubbleHandle /><span class="frame-header-cell" data-cell="sidebar-toggle">{beside}</span></span> };
}

export function DesktopBubbleHandle() {
  const { out } = desktopBubble.value;
  const send = desktop?.bubbleHandle;
  const handle = useBubbleHandle(desktop?.bubbleHome, (x, y, home) => {
    let pulling = false;
    return {
      move(nx, ny) {
        if (pulling) send?.('move');
        else if (Math.hypot(nx - x, ny - y) >= 5) { pulling = true; send?.('pull'); }
      },
      finish(at) {
        if (!pulling) return false;
        const center = home();
        send?.(at && center && Math.hypot(at.x - center.x, at.y - center.y) <= HOME_SNAP ? 'park' : 'drop');
        return true;
      },
    };
  }, () => send?.('press'));
  return (
    <button {...handle} type="button" class={`desktop-bubble-handle${out ? ' out' : ''}`}
      aria-label="Show or move the floating Autark bubble" title="Click to show the bubble, drag to move it"
    >
      <svg width="22" height="22" viewBox="0 0 512 512" aria-hidden="true">
        {MARK_PATHS.map((d) => <path fill="currentColor" d={d} />)}
      </svg>
    </button>
  );
}
