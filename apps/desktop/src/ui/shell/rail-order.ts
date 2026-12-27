// Feedback 20031F6D (owner 21.11.2026, "die sachen würde ich gerne selber drag and drop anordnen wie ich will"): the
// rail's destinations are arranged by the person: by drag, with Alt+Arrow up/down, or in the right-click menu (arrange.ts;
// Move up, Move down, Reset order). Each change saves settings.preferences.navOrder at once (lib/store.ts
// updatePreferences, optimistic) – kept across restarts and synced to the person's PCs; the phone tabs take the same order.
// Only a session that may change settings arranges; any other sees the saved order as it is.
// Owns: the destinations' order as it stands and is saved, and their menu. Never: the order rule (nav-order.ts), the ways
// to move an entry (arrange.ts) or the rail's markup.

import { computed } from '@preact/signals';
import { iosStoreTextOnly } from '../lib/store-text-only.ts';
import type { MenuSection } from '../lib/popover.tsx';
import { can } from '../lib/session.ts';
import { preferences, updatePreferences } from '../lib/store.ts';
import { toastError } from '../lib/toasts.ts';
import { arrange } from './arrange.ts';
import { DEFAULT_NAV_ORDER, dropNav, isDefaultNav, navToSave, orderNav } from './nav-order.ts';
import type { RailKey } from './nav-order.ts';

/** The rail's (and the phone tabs') destinations in the person's order. */
export const navOrder = computed<RailKey[]>(() => orderNav(DEFAULT_NAV_ORDER, preferences.value.navOrder).filter((key) => key !== 'calls' || !iosStoreTextOnly())); // the iPhone Store build has no calls

/** This session may arrange the rail (the order lives in settings). */
function canArrange(): boolean {
  return can('settings.update');
}

function save(order: readonly RailKey[]): void {
  updatePreferences({ navOrder: navToSave(DEFAULT_NAV_ORDER, order) }).catch((error: unknown) => toastError(error, 'Could not save the order'));
}

const by = arrange<RailKey>({
  order: () => navOrder.value,
  move: (key, to) => { const next = dropNav(navOrder.peek(), key, to); if (next) save(next); },
  allowed: canArrange,
  button: (key) => `.rail [data-nav="${key}"] button`,
});

export const { dropSide, isDragged, drag: navDrag, onKey: onNavKey } = by;

/** A destination's right-click menu: Move up, Move down, Reset order (empty where this session cannot arrange). */
export function navMenu(key: RailKey): MenuSection[] {
  if (!canArrange()) return [];
  return [
    { items: by.moves(key) },
    { items: [
      { label: 'Reset order', icon: 'arrow-counter-clockwise', disabled: isDefaultNav(DEFAULT_NAV_ORDER, navOrder.peek()), onSelect: () => save(DEFAULT_NAV_ORDER) },
    ] },
  ];
}
