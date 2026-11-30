// The people of the company and the PCs their panes live on (pane.targets, shared/model/pane.ts), for the three-dots
// menu's "Open on" and "Share with" (share-tab.ts): a liveList (lib/use-load.ts, Einfach-Runde 2 point 15) of the shown
// menus – one pane.targets when the first one shows, again after a reconnect and when a PC or a person comes, changes or
// goes ('device.*', 'person.*') while one shows; a burst of events asks once more after the answer in flight; no polling.
// Where this connection has no pane.targets (a person's device, a phone without it) the list stays empty and the menu has
// no such rows.
// Owns: that list. Never: opens or shares a tab, draws anything.

import type { PanePerson } from '../../shared/model/pane.ts';
import { liveList } from '../lib/use-load.ts';

/** Kept current while a menu that shows it holds it (nothing where this connection has no pane.targets). */
export const paneTargetsLoad = liveList<'pane.targets', PanePerson>({ method: 'pane.targets', reread: ['device.upserted', 'person.upserted', 'person.removed'] });

/** Every person of the company with their PCs, me first (as pane.targets gives them). */
export const paneTargets = paneTargetsLoad.items;
