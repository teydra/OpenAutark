// A device that is held here (heard.ts) as a person sees it, and Keep. It came into the company after another device was
// removed, maybe through it, so it waits: no link, no key, no sync. Settings › Devices says since when and for whom it
// waits; a person who knows it presses Keep, one who does not removes it. Keep is a decision made on this PC, the same as an
// Accept: it holds here at once, and the others hear it from here (index.ts letIn). Who may is rules.ts mayKeep.
// 28.12.2026: the same line and button ask about a device two removals speak against each other for (asks.ts), also one that is out.
// Owns: what the page says of a held device, and the checks before Keep. Never: decides who is held (origin.ts), or lets go by itself.

import { WorkforceError } from '../../shared/errors.ts';
import type { DeviceHold } from '../../shared/model/devices.ts';
import type { Numbers } from '../numbers/types.ts';
import type { Ask } from './asks.ts';
import { contestsHere, tiesHere } from './heard.ts';
import type { Tie } from './origin.ts';
import { heldDevice, listedDevice, mayKeep, userOfKey } from './rules.ts';

/** After whose removal the device with this key waits here, and for whose word; undefined where it does not, or where a person is asked about it. */
const waitsAfter = (numbers: Numbers, key: string): Pick<Tie, 'of' | 'waits'> | undefined => {
  const of = contestsHere(numbers).get(key)?.along;
  return tiesHere(numbers).get(key) ?? (of === undefined ? undefined : { of, waits: [] });
};

/** What a person reads of the device with this key while it is held here, or while they are asked about it (`ask`); undefined: neither. */
export function holdOf(numbers: Numbers | undefined, selfKey: string, key: string, ask?: () => Ask | undefined): DeviceHold | undefined {
  const name = (one: string): string | undefined => numbers!.deviceByKey(one)?.name;
  const tie = numbers && waitsAfter(numbers, key);
  const device = tie && heldDevice(numbers, key);
  if (!device) {
    const asked = numbers && ask?.();
    const row = asked && numbers.deviceByKey(key);
    const by = row && name(asked!.by);
    const other = by && asked!.other ? name(asked!.other) : undefined;
    const out = row && listedDevice(numbers!, asked!.against)?.name;
    return row ? { waits: [], keep: userOfKey(numbers!, selfKey) !== undefined, pair: { ...(by ? { by } : {}), ...(other ? { other } : {}), ...(out ? { out } : {}) } } : undefined;
  }
  const of = name(tie.of);
  return {
    ...(of ? { of } : {}),
    waits: tie.waits.map(name).filter((one): one is string => Boolean(one)),
    keep: mayKeep(numbers!, selfKey, device) === undefined,
  };
}

/** Keep: this PC lets the device with this key go, for good. One that is not held any more is let go already. */
export function keepHeld(numbers: Numbers | undefined, selfKey: string, key: string | undefined, letIn: (key: string) => void, asked = false): void {
  const device = numbers && (asked && key ? numbers.deviceByKey(key) : listedDevice(numbers, key));
  if (!device) throw new WorkforceError('not_found', 'Device not found.');
  if (!asked && !heldDevice(numbers, key)) return;
  // a question is answered by whoever sits at this PC, for this PC (asks.ts): else nobody could where the CEO has no other one
  const refusal = asked ? (userOfKey(numbers, selfKey) === undefined ? 'This device belongs to nobody yet.' : undefined) : mayKeep(numbers, selfKey, device);
  if (refusal) throw new WorkforceError('forbidden', refusal);
  letIn(device.key!);
}
