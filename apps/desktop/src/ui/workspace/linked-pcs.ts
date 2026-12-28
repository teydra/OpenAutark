// The person's other PCs a file, folder or media tab can be opened on (B-081): the linked CEO PCs – the ones whose
// files.path answers this PC (devices/sync/paths.ts) – with their names and whether they are online, out of the one
// device list the showing views hold (lib/devices.ts useDevices). The new-tab page's Files cells and a missing path's
// note read it.
// Owns: which devices count as linked CEO PCs, a PC's name for a path tab, and asking a PC for its data folder. Never:
// loads a list, opens a tab or draws anything.

import { computed } from '@preact/signals';
import type { Device } from '../../shared/model/devices.ts';
import type { RootInfo } from '../../shared/model/system.ts';
import { devices } from '../lib/devices.ts';
import { people } from '../lib/people.ts';
import { rpc } from '../lib/rpc.ts';

/** Whether the company has another CEO: then a PC is the person's own only when its row says so (devices/sync/home.ts ownRow). */
// (the CEO a linked PC lists as its employer is not another CEO beside this person)
const severalCeos = computed(() => people.value.some((person) => person.id !== 'human' && !person.fromEmployer && person.role === 'ceo' && person.status !== 'revoked'));

/** Another PC of the person's own: no phone, not this one, not an employee's PC, the employer's or another CEO's, still linked. `several`: the company has another CEO. */
export function isOwnPc(device: Device, self?: Device, several = false): boolean {
  if (device.user === undefined || self?.user === undefined ? several : device.user !== self.user) return false;
  return device.kind === 'pc' && !device.self && !device.personId && device.joinedAs !== 'employee' && device.status !== 'revoked' && device.status !== 'pairing';
}

/** The person's own linked PCs, in the order devices.list gives them. */
export const linkedPcs = computed<Device[]>(() => {
  const self = devices.value.find((device) => device.self);
  return devices.value.filter((device) => isOwnPc(device, self, severalCeos.value));
});

/** The name of linked PC `id` for a line ("not found on Tower"); 'another PC' while the list does not know it. */
export function pcName(id: string): string {
  return linkedPcs.value.find((pc) => pc.id === id)?.name ?? 'another PC';
}

/** The PCs the new-tab page's Files row offers a cell for. */
export const rootPcs = (): Device[] => linkedPcs.value;

/** That PC's data folder, workspace and map, asked there (system.root with `device`). */
export function pcRoot(device: string): Promise<RootInfo> {
  return rpc.call('system.root', { device });
}
