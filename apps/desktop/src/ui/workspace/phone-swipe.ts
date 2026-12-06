// B-078 ("schnell zur Seite wischen"): on the phone, a sideways swipe in a chat switches between its messages and its
// area (the chat's tabs) – the same as the header's Chat tabs cell (lib/shell-state.ts setChatArea): towards the left
// opens the area, towards the right goes back to the messages. A swipe counts only when it starts at least EDGE_PX from
// both screen edges (the system's own Back gesture keeps the edges), is clearly sideways and long enough, and does not
// start in a text field, in something that scrolls sideways itself, or on a surface that turns a finger into input of its
// own (the mirrored PC browser or screen, role="application" – a sideways drag there scrolls the PC page or moves its
// slider, it never closes the area). One passive listener set on the phone frame's main
// element (shell/MobileShell.tsx); no animation of its own, so nothing else moves.
// F30 (owner 16.11.2026: "auf dem Handy … zur Seite schweifen", to reply): a swipe towards the right that starts on a
// message while the messages show replies to that message (chatSwipe) – the composer's reply quote and its field's
// focus are the feedback. With the area open the same swipe still goes back to the messages; a swipe towards the left
// still opens the area; a start on a status line, a task card or empty room is no reply.
// 17.11.2026 (the owner: copying text on the phone): a touch that selects text – a long press that began a selection, or a drag of its handles – is never a
// swipe: with a selection at the start or the end of the touch the gesture does nothing, so extending a selection sideways cannot reply or switch the area.
// R10 (the owner: "zur Seite schweifen", like other messengers): while such a reply swipe is under way the message
// follows the finger (replyPull: up to SWIPE_PX one to one, then damped, at most PULL_MAX_PX) and a reply arrow fades in
// where it came from – full and in the accent colour once a release would reply ("armed"); on release or cancel it slides
// back. Only on a message the reply would really take (`pull.can`), only once the move is clearly sideways (the first
// LOCK_PX decide: a vertical start stays a scroll for the whole touch). The message's own element carries the state as
// data-reply-pull and three CSS variables (phone-swipe.css); nothing else moves.
// Owns: the gesture and its thresholds. Never: what the area shows, or swipes outside a chat.

/** 24 dp from each edge stays the system's (CSS pixels are dp in a phone's browser). */
export const EDGE_PX = 24;
/** How far the finger travels sideways before it counts. */
export const SWIPE_PX = 64;

/** How far a message follows the finger at most. */
export const PULL_MAX_PX = 88;
/** How far the finger travels before the touch is decided as sideways (a pull) or not (a scroll). */
export const LOCK_PX = 8;

export type SwipeTurn = 'area' | 'messages' | null;

/** How far a message on its way to a reply follows the finger (pure): 0 unless the move is clearly towards the right;
 *  one to one up to SWIPE_PX (where a release replies), then damped, at most PULL_MAX_PX. */
export function replyPull(start: { x: number; y: number }, now: { x: number; y: number }): number {
  const dx = now.x - start.x;
  const dy = now.y - start.y;
  if (dx <= 0 || dx < 2 * Math.abs(dy)) return 0;
  return dx <= SWIPE_PX ? dx : Math.min(PULL_MAX_PX, SWIPE_PX + (dx - SWIPE_PX) / 3);
}

/** How a touch's first LOCK_PX decide it (pure): undecided below them, 'x' when clearly towards the right, else 'none' for the touch. */
export function pullLock(start: { x: number; y: number }, now: { x: number; y: number }): 'x' | 'none' | undefined {
  const dx = now.x - start.x;
  const dy = now.y - start.y;
  if (Math.abs(dx) < LOCK_PX && Math.abs(dy) < LOCK_PX) return undefined;
  return dx > 0 && dx >= 2 * Math.abs(dy) ? 'x' : 'none';
}

/** The arrow's picture, the same file the app's Icon draws (lib/icons.tsx). */
const REPLY_ICON = 'url("icons/arrow-bend-up-left.svg")';

/** Shows a message `px` on its way to a reply (0 takes it back). */
export function showPull(element: HTMLElement, px: number): void {
  if (px <= 0) {
    element.removeAttribute('data-reply-pull');
    for (const name of ['--reply-pull', '--reply-pull-p', '--reply-icon']) element.style.removeProperty(name);
    return;
  }
  element.setAttribute('data-reply-pull', px >= SWIPE_PX ? 'armed' : 'on');
  element.style.setProperty('--reply-pull', `${Math.round(px)}px`);
  element.style.setProperty('--reply-pull-p', (Math.min(1, px / SWIPE_PX)).toFixed(2));
  element.style.setProperty('--reply-icon', REPLY_ICON);
}

/** Which messages a reply swipe may pull (those it would reply to: the area closed, a message this connection may answer). */
export interface PullCheck { can(chatId: string, messageId: string): boolean }

/** What a finished touch means (pure): the area, the messages, or nothing. */
export function swipeTurn(start: { x: number; y: number }, end: { x: number; y: number }, width: number): SwipeTurn {
  if (start.x < EDGE_PX || start.x > width - EDGE_PX) return null;
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  if (Math.abs(dx) < SWIPE_PX || Math.abs(dx) < 2 * Math.abs(dy)) return null;
  return dx < 0 ? 'area' : 'messages';
}

/** What a finished sideways swipe does in a chat (pure): towards the right on a message while the area is closed it
 *  replies to that message; otherwise it is the area or the messages. */
export function chatSwipe(to: Exclude<SwipeTurn, null>, messageId: string | undefined, areaOpen: boolean): Exclude<SwipeTurn, null> | 'reply' {
  return to === 'messages' && messageId && !areaOpen ? 'reply' : to;
}

/** The message a touch starts on: a text message's row (`article.message`), not a status line or a task card. */
export const SWIPED_MESSAGE = 'article.message[data-message-id]';

/** True while the page has selected text (a long press or a drag of the selection handles made it): then a sideways move is the selection's. */
export function hasSelection(): boolean {
  try { return (getSelection()?.toString() ?? '') !== ''; } catch { return false; }
}

/** Elements whose sideways moves are their own: fields, touch surfaces of the PC browser/screen, `.no-swipe`. */
export const OWNS_SIDEWAYS = 'input, textarea, select, [contenteditable="true"], [role="application"], .browser-touch, .no-swipe';

/** True when the touch starts where a sideways move belongs to the element (OWNS_SIDEWAYS, sideways scrollers). */
export function ownsSideways(target: EventTarget | null): boolean {
  for (let node = target as HTMLElement | null; node && node !== document.body; node = node.parentElement) {
    if (node.matches?.(OWNS_SIDEWAYS)) return true;
    if (node.scrollWidth > node.clientWidth + 1) {
      const overflow = getComputedStyle(node).overflowX;
      if (overflow === 'auto' || overflow === 'scroll') return true;
    }
  }
  return false;
}

/**
 * Listens on `root`; `chat()` names the open chat (undefined outside one), `turn` switches – with the message the touch
 * started on (SWIPED_MESSAGE), when it started on one; `pull` names the messages that follow the finger on their way to a
 * reply (none without it). Returns the stop.
 */
export function watchChatSwipe(root: HTMLElement, chat: () => string | undefined, turn: (chatId: string, to: Exclude<SwipeTurn, null>, messageId?: string) => void, pull?: PullCheck): () => void {
  let start: { x: number; y: number; messageId?: string; element?: HTMLElement; lock?: 'x' | 'none' } | undefined;
  const release = () => {
    if (start?.element) showPull(start.element, 0);
  };
  const down = (event: TouchEvent) => {
    release();
    const message = (event.target as Element | null)?.closest?.(SWIPED_MESSAGE) as HTMLElement | null | undefined;
    const on = message?.getAttribute('data-message-id') ?? undefined;
    const id = chat();
    const x = event.touches[0]?.clientX ?? 0;
    const inside = x >= EDGE_PX && x <= window.innerWidth - EDGE_PX; // the system's Back edge never pulls (swipeTurn ignores it too)
    start = event.touches.length === 1 && id && !hasSelection() && !ownsSideways(event.target)
      ? { x, y: event.touches[0].clientY, ...(on ? { messageId: on } : {}), ...(on && message && inside && pull?.can(id, on) ? { element: message } : {}) }
      : undefined;
  };
  const move = (event: TouchEvent) => {
    const from = start;
    const touch = event.touches[0];
    if (!from?.element || !touch || event.touches.length !== 1) return;
    const now = { x: touch.clientX, y: touch.clientY };
    from.lock ??= pullLock(from, now);
    if (from.lock !== 'x' || hasSelection()) { showPull(from.element, 0); return; }
    showPull(from.element, replyPull(from, now));
  };
  const up = (event: TouchEvent) => {
    release();
    const from = start;
    start = undefined;
    const id = chat();
    const touch = event.changedTouches[0];
    if (!from || !id || !touch || hasSelection()) return; // a touch that selected text is no swipe
    const to = swipeTurn(from, { x: touch.clientX, y: touch.clientY }, window.innerWidth);
    if (to) turn(id, to, from.messageId);
  };
  const cancel = () => { release(); start = undefined; };
  root.addEventListener('touchstart', down, { passive: true });
  root.addEventListener('touchmove', move, { passive: true });
  root.addEventListener('touchend', up, { passive: true });
  root.addEventListener('touchcancel', cancel, { passive: true });
  return () => {
    release();
    root.removeEventListener('touchstart', down);
    root.removeEventListener('touchmove', move);
    root.removeEventListener('touchend', up);
    root.removeEventListener('touchcancel', cancel);
  };
}
