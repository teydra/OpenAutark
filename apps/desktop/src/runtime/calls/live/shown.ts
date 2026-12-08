// Calls: what the devices show, on the call's live state (CallLiveState.shares) – a copy of the call log's legs, the one
// place a share lives and what call.look reads, so a screen learns when the PC holds its share no longer. Read again
// after calls.share and after each change of the call's row (a device left or came in), there once the log is through
// with its change (it writes the row in the middle of moving the legs).
// Owns: that copy. Never: sets or ends a share (call-members.ts).

import { callRecord } from '../../../shared/model/call.ts';
import type { RuntimeServices } from '../../contracts.ts';
import type { CallLive, CallSource } from './hub.ts';

/** Takes the call's shares into its live state; the screens hear it at once when they changed. */
export function readShown(hub: CallLive, log: CallSource, callId: string): void {
  const entry = hub.entry(callId);
  if (!entry || entry.closing) return; // hung up: the log has let its legs go already
  const shares = log.shares(callId);
  if (JSON.stringify(shares) === JSON.stringify(entry.state.shares ?? [])) return;
  entry.state = { ...entry.state, shares };
  hub.touch(entry, true);
}

/** Reads them again whenever a call's row changed; returns the undo. */
export function watchShown(services: RuntimeServices, hub: CallLive, log: CallSource): () => void {
  return services.bus.on('message.updated', (message) => {
    const record = callRecord(message);
    if (record) queueMicrotask(() => readShown(hub, log, record.id));
  });
}
