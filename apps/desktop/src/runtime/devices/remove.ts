// Removing a device from the company, the one way for Settings › Devices (rpc/handlers/devices.ts) and for an agent
// (remove-tool.ts). A device with a key leaves everywhere, by the company's signed removal, which also ends a phone's tokens
// here; a browser without a key only loses its token here. 23.12.2026: every device of the company may remove every other one,
// whoever it belongs to – the people of a company trust each other (company/rules.ts mayRemove).
// Owns: which rows go together, and by which way each goes. Never: decides who may remove (rules.ts), or removes this
// device (company/remove-self.ts).

import type { Device } from '../../shared/model/devices.ts';

/** What removing needs of the runtime. */
export interface RemovalWays {
  list(): Device[];
  /** The key of a listed device, if it has one. */
  keyOf(deviceId: string): string | undefined;
  /** The company's signed removal of the device with this key. */
  everywhere(key: string): void;
  /** A phone or browser without a key: its access to this PC. */
  phone(deviceId: string): Promise<void>;
  /** A PC without a key: its link to this PC. */
  pc(deviceId: string): void;
}

/** A device of this company, as its people see it: it has the company's number. A PC of another company linked here has none. */
export const ofCompany = (device: Pick<Device, 'n'>): boolean => device.n !== undefined;

/**
 * The PC inside this phone's app (caps.onPhone, 22.12.2026) goes with it: a lost phone holds both. That PC says it of itself, so
 * it counts only for a PC of the phone's own person – the claim can cost nobody but the device that makes it.
 */
function insideOf(device: Device, list: readonly Device[]): Device[] {
  if (device.kind !== 'phone') return [];
  return list.filter((entry) => entry.kind === 'pc' && !entry.self && entry.status !== 'revoked' && entry.caps?.onPhone === device.id && entry.user === device.user);
}

/** Removes `device`, and the PC inside a phone before it. Returns what went. */
export async function removeDevice(device: Device, ways: RemovalWays): Promise<Device[]> {
  const gone = [...insideOf(device, ways.list()), device];
  for (const entry of gone) {
    const key = ways.keyOf(entry.id);
    if (key) ways.everywhere(key);
    else if (entry.kind === 'phone' || entry.kind === 'browser') await ways.phone(entry.id);
    else ways.pc(entry.id);
  }
  return gone;
}
