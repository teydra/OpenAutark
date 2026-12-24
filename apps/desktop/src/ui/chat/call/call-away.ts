// Whether a call whose row says "running" is one this page can no longer vouch for. Only the PC that runs a call writes its
// end, so with that PC off the row says running until it is back. Two signs: this page's link to its PC is down
// (call-link.ts), or the link is up and that PC does not list the call (runtime/calls/ring.ts goesOn: its PC does not answer
// there). The rows then say "Connection lost" and their start, with no clock, live dot or device.
// A call's row and the list arrive one after the other, at its start as at its end, so a call counts as gone only once the
// list has been without it for SETTLE_MS, and never in its first START_MS.
// Owns: this rule and the settled list. Never: ends a call, writes its row or decides what is offered (call-notices.ts).

import { computed, effect, signal } from '@preact/signals';
import { callState, type CallRecord } from '../../../shared/model/call.ts';
import { callLinkLost } from './call-link.ts';
import { callsLoaded, liveCalls } from './call-notices.ts';

export const SETTLE_MS = 3_000;
const START_MS = 10_000;

/** The listed calls' ids as one text: the list itself comes anew with every line said in a call. */
const listed = computed(() => (callsLoaded.value ? liveCalls.value.map((call) => call.callId).sort().join(' ') : undefined));
/** The same, SETTLE_MS after its last change (undefined until the PC answered). */
const settled = signal<string | undefined>(undefined);
effect(() => {
  const ids = listed.value;
  if (ids === undefined) return undefined;
  const timer = setTimeout(() => { settled.value = ids; }, SETTLE_MS);
  return () => clearTimeout(timer);
});

const holds = (ids: string | undefined, callId: string): boolean => ids === undefined || ids.split(' ').includes(callId);

/** `lost` of a call's item, chat-list line and Calls row (call-card-model.ts itemHead). */
export function callLost(callId: string, record: Pick<CallRecord, 'startedAt' | 'endedAt' | 'ring'>, now: number): boolean {
  if (callLinkLost.value) return true;
  const gone = !holds(settled.value, callId) && !holds(listed.value, callId); // read first: a chat-list row has no clock, it is drawn again only by what it read
  return gone && callState(record, now) === 'running' && now - record.startedAt >= START_MS;
}
