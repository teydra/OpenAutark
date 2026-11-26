// The PCs and phones this PC knows (devices.list) for the views that name where something runs or opens – the team
// rows, the agent page, the live bar, the agent's browser, the new-tab page's Files cells: one list for all of them
// (team/runs-on.ts and workspace/linked-pcs.ts filter it), a sharedLoad (use-load.ts) – read while at least one shown
// view uses it, again after a reconnect, kept current by 'device.upserted' / 'device.removed', let go with the last
// view. No polling. A session without devices.list (a phone) keeps it empty.
// Owns: that list and when it loads. Never: decides which device a view shows, or draws anything.

import { signal } from '@preact/signals';
import type { Device } from '../../shared/model/devices.ts';
import { rpc } from './rpc.ts';
import { removeById, upsertById } from './store.ts';
import { runOnOpen, sharedLoad } from './use-load.ts';

/** Every device this PC knows, as devices.list gives them (in place on a change). */
export const devices = signal<Device[]>([]);

const shared = sharedLoad('devices.list', () => {
  const offs = [
    rpc.on('device.upserted', (device) => upsertById(devices, device)),
    rpc.on('device.removed', ({ id }) => removeById(devices, id)),
    runOnOpen(() => {
      let alive = true;
      rpc.call('devices.list').then((list) => { if (alive) devices.value = list; }, () => undefined);
      return () => { alive = false; };
    }, rpc.onOpen),
  ];
  return () => { for (const off of offs) off(); };
});

/** Holds the list until the returned release (tests; views use useDevices). */
export const holdDevices = shared.hold;
/** The view shows devices (while `wanted`). */
export const useDevices = shared.use;
