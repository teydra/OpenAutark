// A PC that is held here (heard.ts) has no link with this one: the link it had ends the moment it is held, nothing is dialed
// and its own dial is closed like any unknown one's, without a word that it was removed – it was not. The moment it is let go
// this PC dials it: a PC whose dial was refused has stopped asking (devices/mesh-retry.ts), so the first step is ours.
// A held phone's link needs nothing here: its scope is asked anew whenever the list changes (devices/phones/link.ts rescope).
// Either way the open windows get the device anew, so Settings › Devices shows at once that it waits, for whom, or no longer does.
// Owns: ending and making those links, and that word to the windows. Never: decides who is held (origin.ts), changes a row, or tells the held one anything.

import type { Bus } from '../bus.ts';
import type { DeviceMesh } from '../devices/mesh.ts';
import type { Numbers } from '../numbers/types.ts';
import { tiesHere, tieText } from './heard.ts';
import { liveDevice } from './rules.ts';

export interface HeldLinksDeps {
  bus: Pick<Bus, 'on'>;
  numbers(): Numbers | undefined;
  mesh: Pick<DeviceMesh, 'unlink' | 'linked' | 'emit'>;
}

/** Follows the holds from now on; the answer ends it. */
export function followHolds(deps: HeldLinksDeps): () => void {
  let held = new Map<string, { id: string; pc: boolean; why: string }>(); // by key: its row here, and what is shown of its hold
  return deps.bus.on('numbers.changed', ({ list }) => {
    const numbers = deps.numbers();
    if (!numbers || list !== 'devices') return;
    const was = held;
    const ties = tiesHere(numbers);
    held = new Map(numbers.devices({ withRemoved: true })
      .filter((entry) => entry.key && entry.ref !== undefined && entry.removedAt === undefined && numbers.held?.(entry))
      .map((entry) => [entry.key!, { id: entry.ref!, pc: entry.kind === 'pc', why: tieText(ties.get(entry.key!)) }]));
    for (const [key, { id, pc, why }] of held) {
      if (was.get(key)?.why === why) continue;
      if (pc && !was.has(key)) deps.mesh.unlink(id);
      deps.mesh.emit(id);
    }
    for (const [key, { id, pc }] of was) {
      if (held.has(key) || !liveDevice(numbers, key)) continue; // still held, or removed
      if (pc) deps.mesh.linked(id, 'joiner');
      deps.mesh.emit(id);
    }
  });
}
