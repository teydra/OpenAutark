// The last step on one unsent task before it leaves this device: a round takes it to the PC. It reads the entry again under
// the tabs' common lock, since another tab may have sent it or taken it into its field meanwhile.
// Owns: that step on the outbox. Never: the storage itself (line-outbox.ts), the field (line-input.ts), or when to send (line-engine.ts).

import { withPickedLock } from '../lib/local-file-store.ts';
import { isAgreedId } from './line-base.ts';
import type { PendingLine } from './line-delivery.ts';
import type { LineOutbox } from './line-outbox.ts';

export interface EntryDeps { queue: LineOutbox; id(): string }

/** Right before the PC gets it: from here on its answer may be lost, so its words stay as they are. Undefined: it is gone,
 *  or waits for the person again. Changed words are no longer what the bubble may send, too, so they go under an id of their own. */
export function claim({ queue, id }: EntryDeps, entry: PendingLine): Promise<PendingLine | undefined> {
  return withPickedLock(async () => {
    const now = await queue.get(entry.id);
    if (!now || now.refused || now.tried) return now?.refused ? undefined : now;
    const { edited, ...rest } = now;
    const renamed = !!edited && isAgreedId(now.id);
    const next: PendingLine = { ...rest, id: renamed ? id() : now.id, tried: true };
    try {
      await queue.change([next], [now.id]);
    } catch (error) {
      if (renamed) throw error; // the next try would take yet another id
    }
    await queue.list();
    return next;
  });
}
