// A PC that is held here (heard.ts) has no link with this one: the link it had ends the moment it is held, nothing is dialed
// and its own dial is closed like any unknown one's, without a word that it was removed – it was not. The moment it is let go
// this PC dials it: a PC whose dial was refused has stopped asking (devices/mesh-retry.ts), so the first step is ours.
// A held phone needs nothing here: its scope is asked anew whenever the list changes (devices/phones/link.ts rescope).
// Owns: ending and making those links. Never: decides who is held (origin.ts), changes a row, or tells the held one anything.

import type { Bus } from '../bus.ts';
import type { DeviceMesh } from '../devices/mesh.ts';
import type { Numbers } from '../numbers/types.ts';
import { liveDevice } from './rules.ts';

export interface HeldLinksDeps {
  bus: Pick<Bus, 'on'>;
  numbers(): Numbers | undefined;
  mesh: Pick<DeviceMesh, 'unlink' | 'linked'>;
}

/** Follows the holds from now on; the answer ends it. */
export function followHolds(deps: HeldLinksDeps): () => void {
  let held = new Map<string, string>(); // key → the id of its row on the link
  return deps.bus.on('numbers.changed', ({ list }) => {
    const numbers = deps.numbers();
    if (!numbers || list !== 'devices') return;
    const was = held;
    held = new Map(numbers.devices({ withRemoved: true })
      .filter((entry) => entry.kind === 'pc' && entry.ref !== undefined && entry.removedAt === undefined && numbers.held?.(entry))
      .map((entry) => [entry.key, entry.ref!]));
    for (const [key, id] of held) if (!was.has(key)) deps.mesh.unlink(id);
    for (const [key, id] of was) if (!held.has(key) && liveDevice(numbers, key)) deps.mesh.linked(id, 'joiner'); // let go, not removed
  });
}
