// The PCs and phones this PC knows (devices.list): ONE list for every view that names a device – Settings › Devices, the
// security page's "this PC", the settings search, the remote web tab's PC name, the team rows, the agent page, the live
// bar, the agent's browser, the new-tab page's Files cells (team/runs-on.ts and workspace/linked-pcs.ts filter it). A
// liveList (use-load.ts, Einfach-Runde 2 point 15): read while at least one shown view holds it, again after a reconnect,
// kept current by 'device.upserted' (a removed device arrives as revoked), let go with the last view. No polling. A
// session without devices.list (a phone) keeps it empty. A phone renamed shows its new name in every view at once.
// Owns: that list and when it loads. Never: decides which device a view shows, or draws anything.

import type { Device } from '../../shared/model/devices.ts';
import { liveList } from './use-load.ts';

export const deviceList = liveList<'devices.list', Device>({ method: 'devices.list', upsert: ['device.upserted'] });

/** Every device this PC knows, as devices.list gives them (in place on a change). */
export const devices = deviceList.items;
/** Holds the list until the returned release (views use useDevices). */
export const holdDevices = deviceList.hold;
/** The view shows devices (while `wanted`); returns the list. */
export const useDevices = deviceList.use;
/** The name of the PC this app's runtime runs on; a rename shows at once. */
/** This PC is an employee's: the company's money, limit and history are not shown on it (the runtime refuses them). */
export const useMemberPc = (): boolean => useDevices().find((device) => device.self)?.member === true;
export const useThisPc = (): string | undefined => useDevices().find((device) => device.self)?.name;
