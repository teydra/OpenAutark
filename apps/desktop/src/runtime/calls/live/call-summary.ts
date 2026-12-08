// A call's summary on its call row (DESIGN calls §2.7): who was in, who only listened, the stops, the voice engine and
// what it cost – written once, when the call ends. Split out of hub.ts (its size limit, 08.12.2026).
// Owns: that summary. Never: when a call ends (hub.ts) or the row's shape (call-row.ts).

import type { CallSummary } from '../../../shared/model/call-live.ts';
import type { RuntimeServices } from '../../contracts.ts';
import { callRowId, writeCallRow } from '../call-row.ts';
import type { LiveEntry } from './hub.ts';

export function writeCallSummary(s: RuntimeServices, entry: LiveEntry, nameOf: (agentId: string) => string): void {
  const names = (ids: Iterable<string>) => [...ids].map(nameOf);
  const summary: CallSummary = {
    in: names(entry.inEver), listened: names([...entry.listened].filter((id) => !entry.inEver.has(id))), stops: [...entry.stops],
    ...(entry.state.voice ? { engine: entry.state.voice.engine } : {}), ...(entry.state.voice?.costUsd !== undefined ? { costUsd: entry.state.voice.costUsd } : {}),
  };
  try {
    const rowId = callRowId(s, entry.state.conversationId, entry.state.callId);
    if (rowId) writeCallRow(s, rowId, (record) => ({ ...record, summary: { ...record.summary, ...summary } })); // the end's text and verdicts may be there first
  } catch (error) {
    s.log.warn('call summary not written', { callId: entry.state.callId, error: String(error) });
  }
}
