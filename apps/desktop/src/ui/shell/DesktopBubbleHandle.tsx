// Owns: the desktop sidebar's bubble handle, pointer capture and visibility state from main.
// Never: places the native floating window or decides which PC owns it.

import type { ComponentChildren } from 'preact';
import { signal } from '@preact/signals';
import { useEffect, useRef } from 'preact/hooks';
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
  const drag = useRef<{ id: number; x: number; y: number; pulling: boolean } | undefined>(undefined);
  const swept = useRef(false);
  const send = desktop?.bubbleHandle;
  const finish = (event?: PointerEvent) => {
    const active = drag.current;
    if (!active || (event && active.id !== event.pointerId)) return;
    drag.current = undefined;
    swept.current = active.pulling;
    if (!active.pulling) return;
    // Owner 26.11.2026: lifted on the icon's own place the bubble clicks in (park); anywhere else it stays where it is (drop).
    const rect = event && (event.currentTarget as HTMLElement | null)?.getBoundingClientRect();
    const home = rect && Math.hypot(event.clientX - (rect.left + rect.width / 2), event.clientY - (rect.top + rect.height / 2)) <= HOME_SNAP;
    send?.(home ? 'park' : 'drop');
  };
  useEffect(() => () => finish(), []);
  // 15.12.2026: main knows where this icon is, so the floating dot snaps onto it and a drop there puts it away.
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const report = desktop?.bubbleHome;
    if (!report) return;
    let last = '';
    const tell = () => {
      const rect = button.current?.getBoundingClientRect();
      const at = rect && rect.width > 0 ? { x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height / 2) } : null;
      const key = JSON.stringify(at);
      if (key !== last) { last = key; report(at); }
    };
    tell();
    const timer = setInterval(tell, 1000);
    window.addEventListener('resize', tell);
    return () => { clearInterval(timer); window.removeEventListener('resize', tell); report(null); };
  }, []);
  return (
    <button ref={button} type="button" class={`desktop-bubble-handle${out ? ' out' : ''}`}
      aria-label="Show or move the floating Autark bubble" title="Click to show the bubble, drag to move it"
      onPointerDown={(event) => {
        if (event.button !== 0 || !event.isPrimary) return;
        swept.current = false;
        drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, pulling: false };
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={(event) => {
        const active = drag.current;
        if (!active || active.id !== event.pointerId) return;
        if (active.pulling) send?.('move');
        else if (Math.hypot(event.clientX - active.x, event.clientY - active.y) >= 5) {
          active.pulling = true;
          send?.('pull');
        }
      }}
      onPointerUp={finish} onPointerCancel={finish} onLostPointerCapture={finish}
      onClick={(event) => {
        if (event.detail === 0 || !swept.current) send?.('press');
        swept.current = false;
      }}>
      <svg width="22" height="22" viewBox="0 0 512 512" aria-hidden="true">
        {MARK_PATHS.map((d) => <path fill="currentColor" d={d} />)}
      </svg>
    </button>
  );
}
