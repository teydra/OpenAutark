// The people of the company and the PCs their panes live on (pane.targets, shared/model/pane.ts), for the three-dots
// menu's "Open on" and "Share with" (share-tab.ts), a sharedLoad (lib/use-load.ts) of the shown menus: one pane.targets
// when the first one shows, again after a reconnect and when a PC or a person comes, changes or goes ('device.*',
// 'person.*') while one shows; no polling. A burst of events asks once more after the answer in flight, not once per
// event. Where this connection has no pane.targets (a person's device, a phone without it) the list stays empty and the
// menu has no such rows.
// Owns: that list. Never: opens or shares a tab, draws anything.

import { signal } from '@preact/signals';
import type { PanePerson } from '../../shared/model/pane.ts';
import { rpc } from '../lib/rpc.ts';
import { runOnOpen, sharedLoad } from '../lib/use-load.ts';

/** Every person of the company with their PCs, me first (as pane.targets gives them). */
export const paneTargets = signal<PanePerson[]>([]);
let asking = false;
let again = false;

function refresh(): void {
  if (asking) { again = true; return; }
  asking = true;
  rpc.call('pane.targets').then((list) => { paneTargets.value = list; }, () => undefined).finally(() => {
    asking = false;
    if (again) { again = false; refresh(); }
  });
}

/** Keeps paneTargets current while a menu that shows it holds it (nothing where this connection has no pane.targets). */
export const paneTargetsLoad = sharedLoad('pane.targets', () => {
  const offs = (['device.upserted', 'device.removed', 'person.upserted', 'person.removed'] as const).map((event) => rpc.on(event, refresh));
  offs.push(runOnOpen(refresh, rpc.onOpen));
  return () => { for (const off of offs) off(); };
});
