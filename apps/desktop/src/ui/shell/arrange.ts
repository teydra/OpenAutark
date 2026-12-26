// Arranging the entries of a bar by hand, for whichever list stands in it: the app's own destinations (rail-order.ts) and
// the plugins' dashboards (plugins/BarIcon.tsx). An entry is dragged onto another and takes its place; the drop marker – a
// line on the side it lands – is drawn on the target itself, so nothing moves while dragging. Without a mouse Alt+Arrow
// up/down on a focused entry does it, or Move up and Move down in its right-click menu. Entries of one list only land on
// each other: every list has its own drag state.
// Owns: the drag state and these ways to move. Never: what an order means or where it is saved (`move`), or any markup.

import { signal } from '@preact/signals';
import { os } from '../lib/platform.ts';
import type { MenuItem } from '../lib/popover.tsx';

export interface Arranged<K extends string> {
  /** Where `key` shows the drop marker while another is dragged over it: the side the dragged one lands on. */
  dropSide(key: K): 'before' | 'after' | null;
  isDragged(key: K): boolean;
  /** The drag props of one entry (none where this session cannot arrange). */
  drag(key: K): Record<string, unknown>;
  /** Alt+Arrow up/down on a focused entry moves it. */
  onKey(key: K, event: KeyboardEvent): void;
  /** One step towards the start (-1) or the end (1) and that way's menu entry. */
  moves(key: K, sideways?: boolean): MenuItem[];
}

const ALT = os === 'mac' ? '⌥' : 'Alt+';

export function arrange<K extends string>(list: {
  /** The entries as they stand, from first to last. */
  order: () => readonly K[];
  /** `key` takes the place of `to`. */
  move: (key: K, to: K) => void;
  allowed: () => boolean;
  /** The entry's button, for the keyboard focus after a move. */
  button: (key: K) => string;
}): Arranged<K> {
  const dragged = signal<K | null>(null);
  /** The entry the dragged one would land on (its drop marker). */
  const target = signal<K | null>(null);
  const end = (): void => { dragged.value = null; target.value = null; };

  /** One step; nothing at the end it would leave. The keyboard focus stays on the moved entry once the bar has redrawn. */
  const step = (key: K, by: -1 | 1): void => {
    const order = list.order();
    const at = order.indexOf(key);
    const to = at < 0 ? undefined : order[at + by];
    if (to === undefined) return;
    list.move(key, to);
    requestAnimationFrame(() => document.querySelector<HTMLElement>(list.button(key))?.focus({ preventScroll: true }));
  };

  return {
    dropSide(key) {
      const from = dragged.value;
      if (!from || target.value !== key || from === key) return null;
      const order = list.order();
      return order.indexOf(from) > order.indexOf(key) ? 'before' : 'after';
    },
    isDragged: (key) => dragged.value === key,
    drag(key) {
      if (!list.allowed()) return {};
      return {
        draggable: true,
        onDragStart: (event: DragEvent) => {
          dragged.value = key;
          if (event.dataTransfer) { event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', key); }
        },
        onDragOver: (event: DragEvent) => {
          const from = dragged.peek();
          if (!from || from === key) return;
          event.preventDefault();
          if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
          if (target.peek() !== key) target.value = key;
        },
        onDragLeave: (event: DragEvent) => {
          const item = event.currentTarget as HTMLElement;
          if (!item.contains(event.relatedTarget as Node | null) && target.peek() === key) target.value = null;
        },
        onDrop: (event: DragEvent) => {
          const from = dragged.peek();
          end();
          if (!from || from === key) return;
          event.preventDefault();
          list.move(from, key);
        },
        onDragEnd: end,
      };
    },
    onKey(key, event) {
      if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || !list.allowed()) return;
      const by = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0;
      if (!by) return;
      event.preventDefault();
      step(key, by);
    },
    moves(key, sideways = false) {
      const order = list.order();
      const at = order.indexOf(key);
      const [first, last] = [{ disabled: at <= 0, onSelect: () => step(key, -1) }, { disabled: at < 0 || at >= order.length - 1, onSelect: () => step(key, 1) }];
      return sideways
        ? [{ label: 'Move left', icon: 'arrow-left', ...first }, { label: 'Move right', icon: 'arrow-right', ...last }]
        : [{ label: 'Move up', icon: 'arrow-up', hint: `${ALT}↑`, ...first }, { label: 'Move down', icon: 'arrow-down', hint: `${ALT}↓`, ...last }];
    },
  };
}
