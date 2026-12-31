// One switch per device, on by default: "Agents may work on this device" (Settings; 17.12.2026 it replaced the per-PC
// security option otherPcs). Off, no agent runs anything on that device or reaches into it – no commands, screen, files
// or phone control –, while the person still chats and puts things in. Its flag is the devices list's `commOnly`
// (runtime/numbers setCommOnly, RPC devices.commOnly – the person's alone; it travels with the list, so each device and
// the legend know it; the companies of one PC share this PC's: agents-off.ts). This file is the one check each door asks:
// - a tool call (tools/placement.ts place): refused when the device it would run on – this one, or another PC, a call
//   forwarded from a linked PC too – has agents off, naming that device;
// - a linked PC's file request or file it sends here (sync/paths.ts gate, receive-file.ts begin): refuseAgentsOff;
// - an agent's turn (agents/dispatcher.ts pump): none starts on this device while agents are off here, its wakes wait;
// - an agent's place (org/service.ts): a device with agents off is refused as the device a move puts it on and as a new
//   home, and no agent is made on one (it would run there).
// 23.12.2026: a device that was removed from the company counts as one with agents off, for itself (removed-here.ts).
// Owns: the check and its words. Never: sets the flag or moves an agent.

import type { Db } from '../db/database.ts';
import type { Agent } from '../../shared/model/org.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { removedHere } from './removed-here.ts';
import { DevicesRepo } from './repo.ts';

interface Named { name: string; n?: number; self: boolean }

/** The device with row id `ref` (none or '': this device) when agents are off there, else undefined. */
export function commOnlyDevice(db: Db, ref?: string): Named | undefined {
  try {
    const repo = new DevicesRepo(db);
    const record = ref ? repo.get(ref) : repo.self();
    return record && (record.commOnly || (record.self && removedHere(db))) ? { name: record.name, ...(record.n !== undefined ? { n: record.n } : {}), self: record.self } : undefined;
  } catch {
    return undefined;
  }
}

/** Where a phone's agents are switched on again, as an agent is told (22.12.2026: the phone holds its own switch; Google Play's app and older ones have none). */
export const PHONE_SWITCH = "its person switches that on the phone itself, in Autark's Settings › Devices (an app without that switch: on the PC, Settings › Devices)";

/** Whether agents are off on this device. */
export const commOnlyHere = (db: Db): boolean => commOnlyDevice(db) !== undefined;

/** "Pixel (3)" – a device by its name and number as the legend says it. */
const named = (device: Named): string => `${device.name}${device.n !== undefined ? ` (${device.n})` : ''}`;

/** Why no tool runs on the device with row id `ref` (none: this device), or undefined when agents may work there. */
export function toolRefusal(db: Db, ref?: string): string | undefined {
  const device = commOnlyDevice(db, ref);
  if (!device) return undefined;
  if (device.self && removedHere(db)) return `This device, ${named(device)}, was removed from the company, so agents may not work on it. Nothing ran here.`;
  return device.self
    ? `Agents may not work on this device, ${named(device)}: its switch "Agents may work on this device" is off (Settings). Nothing ran here.`
    : `${named(device)} has agents off: nothing runs there for an agent – another PC from devices.list takes the call.`;
}

/** Throws 'forbidden' with toolRefusal's text when agents are off on this device (a linked PC's agent reaching in). */
export function refuseAgentsOff(db: Db): void {
  const refused = toolRefusal(db);
  if (refused) throw new WorkforceError('forbidden', refused);
}

type Place = Pick<Agent, 'name' | 'deviceId' | 'homes'>;

/**
 * Why `after` cannot stand: the device a move puts the agent on, or a home it gains, has agents off. `before`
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
    if (device) return `${named(device)} has agents off: no agent runs there, so ${after.name} cannot ${moved && ref === runsOn(after) ? 'run' : 'be at home'} there – another device from devices.list can.`;
  }
  return undefined;
}
