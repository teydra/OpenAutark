// Whether a finger that came down on the chat list is still on the screen: the list holds still under it (MessageList.tsx).
// 21.12.2026 (2.1.88): a lift is seen where it ends – on the page, and on the line the finger came down on, since a line
// drawn again under the finger leaves the list and takes its touchend with it. Should both be lost, the next touch anywhere
// lists the fingers still down. A finger elsewhere (the composer) never holds the list.
// Owns: that one flag. Never: scrolling (MessageList.tsx).

type TouchLike = { identifier: number; target?: EventTarget | null };
type TouchEventLike = Event & { touches: ArrayLike<TouchLike>; changedTouches: ArrayLike<TouchLike> };

const TYPES = ['touchstart', 'touchend', 'touchcancel'] as const;

/** Watches the fingers that came down on `list`; `change` hears when the first comes down and when the last is lifted. */
export function fingerHold(list: EventTarget, page: EventTarget, change: (held: boolean) => void): { stop: () => void } {
  const down = new Set<number>();
  const lines = new Set<EventTarget>();
  const passive = { passive: true } as const;
  const capture = { passive: true, capture: true } as const;
  const forget = () => {
    for (const line of lines) {
      line.removeEventListener('touchend', update);
      line.removeEventListener('touchcancel', update);
    }
    lines.clear();
  };
  /** Keeps only the fingers still on the screen. */
  function update(event: Event) {
    if (!down.size) return;
    const still = new Set(Array.from((event as TouchEventLike).touches, (touch) => touch.identifier));
    for (const id of down) if (!still.has(id)) down.delete(id);
    if (down.size) return;
    forget();
    change(false);
  }
  const start = (event: Event) => {
    const held = down.size > 0;
    for (const touch of Array.from((event as TouchEventLike).changedTouches)) {
      down.add(touch.identifier);
      const line = touch.target;
      if (line && line !== list && !lines.has(line)) {
        lines.add(line);
        line.addEventListener('touchend', update, passive);
        line.addEventListener('touchcancel', update, passive);
      }
    }
    if (!held && down.size) change(true);
  };
  list.addEventListener('touchstart', start, passive);
  for (const type of TYPES) page.addEventListener(type, update, capture);
  return {
    stop: () => {
      list.removeEventListener('touchstart', start);
      for (const type of TYPES) page.removeEventListener(type, update, { capture: true });
      forget();
      down.clear();
    },
  };
}
