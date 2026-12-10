// When the message list reaches for older lines by itself (task 21.1.67, 10.12.2026). The list widens when the person scrolls
// near its top (MessageList.tsx onScroll). That needs a scroll: after a long call, the newest rows are its lines, which fold
// into the call's one item (message-rows.ts) or show nowhere while that item is older than the window – the list then
// holds one card or none, cannot scroll, and the older lines stayed out of reach. A task's room had the same gap before its
// start message. Owns: that one decision. Never: loads, scrolls or reads the DOM (MessageList.tsx measures and widens).

/** How near the top (px) counts as "at the top": the list widens to older lines from there. */
export const NEAR_TOP = 240;

export interface FillView {
  /** Older lines exist: some loaded ones are not rendered, or the chat's history has not ended. */
  older: boolean;
  /** A page is loading, or the chat itself is. */
  busy: boolean;
  /** The rendered rows are taller than the box: the person can scroll. */
  overflows: boolean;
  /** The view is near the top and the person left the bottom: a scroll up already asked, and the widening added no height. */
  stuckAtTop: boolean;
}

/** Whether the list widens by itself: older lines exist, nothing loads, and no scroll can reach them. */
export const fillsOlder = (view: FillView): boolean => view.older && !view.busy && (!view.overflows || view.stuckAtTop);
