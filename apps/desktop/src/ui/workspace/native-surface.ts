// Where a personal tab's native view sits (main's WebContentsView over the app's page): exactly on
// its slot element (the whole pixels inside it, so it never covers an edge beside it), and hidden
// whenever something of the app's own would lie over it – an open dialog, a popover or menu, a toast
// over the slot, a hidden window; for a chat area's page also the global pane (in full view, or the phone's
// pushed one) or the chat's details floating over it – or while `shown` is false (blank tab, a message over the
// page). The status line never hides a page: its lines lie beside the pane and under a chat's open area
// (header.css), and where one still reaches a page (full view, the phone) the page stays – a to-do's line can last
// for hours. B-080 (live: a press on the grip's centre selected text in the page): a column-resize grip on the slot's
// edge keeps its pointer – the page begins where the grip ends. 3.1.240 (live on Windows: a call started from a chat header
// showed only a strip of its card under the page): the call bar (`.global-call-bar`, calls/CallPill.tsx) claims its room
// the same way – the small pill pushes the page's top edge below it, the open panel (more than half the slot) hides the page
// until it is minimised; before, the page's native view painted over it. Geometry follows ResizeObserver, DOM mutations, window resizes, visibility changes
// and the end of an animation or transition (a sheet sliding in moves the slot without resizing it) –
// never a timer loop – and is sent to main only when it changed. Main shows one tab per space, so
// 'hide' names its tab and the other surface's page stays. Unmounting hides the view.
// Owns: that placement loop. Never: draws anything or talks to the page.

import type { RefObject } from 'preact';
import { useEffect } from 'preact/hooks';
import type { WorkspaceBrowserApi, WorkspaceBrowserCommand } from '../../shared/api/workspace-browser.ts';

/** What may lie over a slot: anywhere popovers and toasts; over a chat area also the global pane (the phone's too) and the chat's details. */
const OVER = '.popover, .toast';
/** The call bar: it lies over a slot as a card of the window (calls.css); its room is taken from the page, see clearOf. */
const CALL_BAR = '.global-call-bar';
const OVER_CHAT = `${OVER}, .global-pane, .phone-pane, .chat-panel, .chat-panel-scrim`;

interface Box { left: number; right: number; top: number; bottom: number; width: number }

/**
 * Where the page sits on its slot: the whole pixels inside it (never past it: a sheet's 1 px edge beside it stays
 * visible). B-080: a column-resize grip on the slot's left or right edge keeps its pointer – the page begins where the
 * grip ends (full view's hidden grip has no width and is skipped).
 */
export function pageBounds(rect: Box, grips: readonly Box[]): { x: number; y: number; width: number; height: number } {
  let x0 = Math.ceil(rect.left - 0.01);
  let x1 = Math.floor(rect.right + 0.01);
  const top = Math.ceil(rect.top - 0.01);
  for (const g of grips) {
    if (!g.width || g.bottom <= rect.top || g.top >= rect.bottom) continue;
    if (g.left <= x0 && g.right > x0) x0 = Math.ceil(g.right);
    if (g.right >= x1 && g.left < x1) x1 = Math.floor(g.left);
  }
  return { x: x0, y: top, width: Math.max(1, x1 - x0), height: Math.max(1, Math.floor(rect.bottom + 0.01) - top) };
}

/**
 * Room for boxes that lie over the page (the call bar): a box taking less than half of the page's height pushes the page's
 * top edge below it (the pill stays whole, the page stays usable); one taking more – the open panel – leaves no useful
 * page, so it returns null and the caller hides the view. A box beside the page, or over its 1 px edge, changes nothing.
 */
export function clearOf(bounds: { x: number; y: number; width: number; height: number }, boxes: readonly Box[]): { x: number; y: number; width: number; height: number } | null {
  let { y, height } = bounds;
  const left = bounds.x;
  const right = bounds.x + bounds.width;
  const bottom = bounds.y + bounds.height;
  for (const box of boxes) {
    if (box.width <= 0 || box.right <= left + 1 || box.left >= right - 1 || box.bottom <= y + 1 || box.top >= bottom - 1) continue;
    const top = Math.ceil(box.bottom + 8);
    if (top - y > height / 2) return null;
    height -= top - y;
    y = top;
  }
  return { ...bounds, y, height };
}

export function useNativeSurface(slot: RefObject<HTMLElement>, id: string, native: WorkspaceBrowserApi | undefined, shown: boolean): void {
  useEffect(() => {
    const element = slot.current;
    if (!element || !native || !shown) return;
    let frame = 0;
    let last = '';
    const over = element.closest('.global-pane, .phone-pane') ? OVER : OVER_CHAT;
    const update = () => {
      frame = 0;
      const rect = element.getBoundingClientRect();
      const floating = document.querySelectorAll(over); // B-044: the status notes hide no page (they last)
      const covered = document.querySelector('dialog[open]') !== null || [...floating].some((item) => {
        if (item.contains(element)) return false;
        const box = item.getBoundingClientRect(); // 1 px of slack: a pane or panel right beside the slot does not cover it
        return box.width > 0 && box.height > 0 && box.left < rect.right - 1 && box.right > rect.left + 1 && box.top < rect.bottom - 1 && box.bottom > rect.top + 1;
      });
      const show = !covered && document.visibilityState === 'visible' && rect.width > 0 && rect.height > 0;
      const placed = pageBounds(rect, [...document.querySelectorAll('.column-resize')].map((grip) => grip.getBoundingClientRect())); // B-080: grips keep their pointer
      const bounds = clearOf(placed, [...document.querySelectorAll(CALL_BAR)].map((bar) => bar.getBoundingClientRect())); // 3.1.240: the call bar keeps its room
      const next: WorkspaceBrowserCommand = show && bounds ? { action: 'show', id, bounds } : { action: 'hide', id };
      const key = JSON.stringify(next);
      if (key === last) return;
      last = key;
      void native.command(next).catch(() => {});
    };
    const queue = () => { if (!frame) frame = requestAnimationFrame(update); };
    const resize = new ResizeObserver(queue);
    resize.observe(element);
    const mutations = new MutationObserver(queue);
    mutations.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['open'] });
    const onResize = () => { last = ''; queue(); };
    window.addEventListener('resize', onResize);
    document.addEventListener('visibilitychange', onResize);
    document.addEventListener('animationend', queue, true);
    document.addEventListener('transitionend', queue, true);
    queue();
    return () => {
      if (frame) cancelAnimationFrame(frame);
      resize.disconnect(); mutations.disconnect();
      window.removeEventListener('resize', onResize); document.removeEventListener('visibilitychange', onResize);
      document.removeEventListener('animationend', queue, true); document.removeEventListener('transitionend', queue, true);
      void native.command({ action: 'hide', id }).catch(() => {});
    };
  }, [id, native, shown]);
}
