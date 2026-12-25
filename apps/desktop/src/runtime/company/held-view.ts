// A device that is held here (heard.ts) as a person sees it, and Keep. It came into the company after another device was
// removed, maybe through it, so it waits: no link, no key, no sync. Settings › Devices says since when and for whom it
// waits; a person who knows it presses Keep, one who does not removes it. Keep is a decision made on this PC, the same as an
// Accept: it holds here at once, and the others hear it from here (index.ts letIn). Who may is rules.ts mayKeep.
// Owns: what the page says of a held device, and the checks before Keep. Never: decides who is held (origin.ts), or lets go by itself.

import { WorkforceError } from '../../shared/errors.ts';
import type { DeviceHold } from '../../shared/model/devices.ts';
import type { Numbers } from '../numbers/types.ts';
import { tiesHere } from './heard.ts';
import { heldDevice, listedDevice, mayKeep } from './rules.ts';

/** What a person reads of the device with this key while it is held here; undefined: it is not held. */
export function holdOf(numbers: Numbers | undefined, selfKey: string, key: string): DeviceHold | undefined {
  const tie = numbers && tiesHere(numbers).get(key);
  const device = tie && heldDevice(numbers, key);
  if (!device) return undefined;
  const name = (one: string): string | undefined => numbers!.deviceByKey(one)?.name;
  const of = name(tie.of);
  return {
    ...(of ? { of } : {}),
    waits: tie.waits.map(name).filter((one): one is string => Boolean(one)),
    keep: mayKeep(numbers!, selfKey, device) === undefined,
  };
}

/** Keep: this PC lets the device with this key go, for good. One that is not held any more is let go already. */
export function keepHeld(numbers: Numbers | undefined, selfKey: string, key: string | undefined, letIn: (key: string) => void): void {
  const device = numbers && listedDevice(numbers, key);
  if (!device) throw new WorkforceError('not_found', 'Device not found.');
  if (!heldDevice(numbers, key)) return;
  const refusal = mayKeep(numbers, selfKey, device);
  if (refusal) throw new WorkforceError('forbidden', refusal);
  letIn(device.key!);
}
