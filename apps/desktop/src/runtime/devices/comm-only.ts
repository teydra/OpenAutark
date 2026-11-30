// Communication only (identity-sync §3.2, P9 30.11.2026): a device of the company people only talk on – no tools, no
// computer use, no agent runs or moves there. The flag is the devices list's (runtime/numbers setCommOnly, RPC
// devices.commOnly; it travels with the list); this file is the one check each door asks:
// - a tool call (tools/placement.ts place): refused when the device it would run on – another PC or this one, a call from
//   a linked PC too – is communication only, naming that device;
// - an agent's turn (agents/dispatcher.ts pump): none starts on this device while it is communication only, its wakes wait;
// - an agent's place (org/service.ts): a communication-only device is refused as the device a move puts it on and as a new
//   home, and no agent is made on one (it would run there);
// - the flag itself (company/index.ts setCommOnly): refused while an agent is at home there (agent-homes.ts atHomeOn).
// Owns: the check and its words. Never: sets the flag, moves an agent, or throws (a database it cannot read checks nothing).

import type { Db } from '../db/database.ts';
import type { Agent } from '../../shared/model/org.ts';
import { DevicesRepo } from './repo.ts';

interface Named { name: string; n?: number; self: boolean }

/** The device with row id `ref` (none or '': this device) when it is communication only, else undefined. */
export function commOnlyDevice(db: Db, ref?: string): Named | undefined {
  try {
    const repo = new DevicesRepo(db);
    const record = ref ? repo.get(ref) : repo.self();
    return record?.commOnly ? { name: record.name, ...(record.n !== undefined ? { n: record.n } : {}), self: record.self } : undefined;
  } catch {
    return undefined;
  }
}

/** Whether this device is communication only. */
export const commOnlyHere = (db: Db): boolean => commOnlyDevice(db) !== undefined;

/** "Pixel (3)" – a device by its name and number as the legend says it. */
const named = (device: Named): string => `${device.name}${device.n !== undefined ? ` (${device.n})` : ''}`;

/** Why no tool runs on the device with row id `ref` (none: this device), or undefined when tools run there. */
export function toolRefusal(db: Db, ref?: string): string | undefined {
  const device = commOnlyDevice(db, ref);
  if (!device) return undefined;
  return device.self
    ? `This device, ${named(device)}, is communication only: no tools, computer use or agent turns run here (Settings › Devices).`
    : `${named(device)} is communication only: no tools or computer use run there – another PC from devices.list takes the call.`;
}

type Place = Pick<Agent, 'name' | 'deviceId' | 'homes'>;

/**
 * Why `after` cannot stand: the device a move puts the agent on, or a home it gains, is communication only. `before`
 * undefined: a new agent (it runs where it is made – this device). A place it already had is not asked again, so an edit
 * of something else never fails on it (STATUS.md names such an agent: root/status-devices.ts).
 */
export function placeRefusal(db: Db, before: Place | undefined, after: Place): string | undefined {
  let self = '';
  try { self = new DevicesRepo(db).self()?.id ?? ''; } catch { return undefined; }
  const runsOn = (agent: Place) => agent.deviceId || self;
  const moved = !before || runsOn(before) !== runsOn(after);
  const gained = (after.homes ?? []).filter((ref) => !(before?.homes ?? []).includes(ref));
  for (const ref of [...(moved ? [runsOn(after)] : []), ...gained]) {
    const device = commOnlyDevice(db, ref);
    if (device) return `${named(device)} is communication only: no agent runs there, so ${after.name} cannot ${moved && ref === runsOn(after) ? 'run' : 'be at home'} there – another device from devices.list can.`;
  }
  return undefined;
}
