// Calls: what is shown and who sees it, on the call's live state (CallLiveState.shares): the call log's legs for this PC's
// devices, what they receive from the others and the agents' choices (seen.ts) – so a screen learns when the PC holds its
// share no longer, and who watches it. Read again after calls.share, calls.videos and a choice, after each change of the
// call's row (a device left or came in), there once the log is through with its change (it writes the row in the middle of
// moving the legs), and when an agent that watches leaves.
// Owns: that copy, and how long a choice lasts without a look. Never: sets or ends a share (call-members.ts), or who may look.

import { callRecord } from '../../../shared/model/call.ts';
import type { RuntimeServices } from '../../contracts.ts';
import type { Timers } from '../../flow/timers.ts';
import type { LiveLegs } from '../call-peer.ts';
import type { CallLive, CallSource } from './hub.ts';
import type { Live } from './live-wiring.ts';
import { refreshFocus } from './voice-focus.ts';
import { choose, hasChoices, SEEN_IDLE_MS, sharesNow } from './seen.ts';

/** Takes the call's shares into its live state; the screens hear it at once when they changed. */
export function readShown(services: RuntimeServices, hub: CallLive, log: CallSource & Partial<LiveLegs>, callId: string): void {
  const entry = hub.entry(callId);
  if (!entry || entry.closing) return; // hung up: the log has let its legs go already
  const shares = sharesNow(services, log, entry);
  refreshFocus(entry, shares);
  if (JSON.stringify(shares) === JSON.stringify(entry.state.shares ?? [])) return;
  entry.state = { ...entry.state, shares };
  hub.touch(entry, true);
}

/**
 * Sets an agent's choice. One that no look renews for SEEN_IDLE_MS ends by itself: nobody goes on reading that an agent
 * sees them because it forgot to stop.
 */
export function sight(services: RuntimeServices, hub: CallLive, log: CallSource, timers: Timers): Pick<Live, 'see' | 'stop'> {
  const idle = new Map<string, unknown>();
  const see = (callId: string, agentId: string, sources: readonly string[], away: readonly string[] = []): void => {
    const key = `${callId} ${agentId}`;
    timers.clear(idle.get(key));
    idle.delete(key);
    const entry = hub.entry(callId);
    if (!entry) return;
    choose(entry, agentId, sources, away);
    readShown(services, hub, log, callId);
    if (sources.length || away.length) idle.set(key, timers.set(() => see(callId, agentId, []), SEEN_IDLE_MS));
  };
  return { see, stop: () => { for (const timer of idle.values()) timers.clear(timer); idle.clear(); } };
}

/** Reads them again whenever a call's row changed, or its state while an agent watches; returns the undo. */
export function watchShown(services: RuntimeServices, hub: CallLive, log: CallSource): () => void {
  const offRow = services.bus.on('message.updated', (message) => {
    const record = callRecord(message);
    if (record) queueMicrotask(() => readShown(services, hub, log, record.id));
  });
  const offState = hub.onChange((state) => {
    const entry = hub.entry(state.callId);
    if (entry && hasChoices(entry)) readShown(services, hub, log, state.callId);
  });
  return () => { offRow(); offState(); };
}
