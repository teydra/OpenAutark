// A meeting on another person's PC has no local calls.state. Its row in calls.live is visible even before joining.
// A fresh calls.peers reply proves this window has its own live leg (call-peer.ts): its audio is live, or another member
// is listed. Alone with the agents it keeps its seat, so they still can look (runtime/calls/linked-look.ts).
// Owns: that proof through refreshes of one seat. Never: grants an agent a look or opens a device.

import { signal } from '@preact/signals';
import type { CallPeer } from '../../../shared/model/call.ts';
import { isMeeting } from '../../../shared/model/meeting.ts';
import { conversationMap } from '../../lib/chat-map.ts';
import { pickedScope } from '../../lib/local-file-store.ts';
import { can, sessionConnection } from '../../lib/session.ts';
import { recordKey } from '../composer/record-take.ts';

interface Seat {
  conversationId: string; callId: string; link: number; author: string; scope: string; me: string;
}

const seats = signal<ReadonlyMap<string, Seat>>(new Map());

export function leaveSeat(callId: string): void {
  if (!seats.peek().has(callId)) return;
  const next = new Map(seats.peek());
  next.delete(callId);
  seats.value = next;
}

/** Capture the link and chat before asking. Only the newest request of a still active watcher may answer. */
export function checkingSeat(conversationId: string, callId: string) {
  const link = sessionConnection(), author = recordKey(conversationId), scope = pickedScope();
  return (me: string, peers: readonly CallPeer[], audio?: boolean) => {
    if (!me || !author || !scope || !(audio || peers.some((peer) => !peer.agent && peer.id && peer.id !== me))
      || link !== sessionConnection() || author !== recordKey(conversationId) || scope !== pickedScope()) {
      leaveSeat(callId);
      return;
    }
    const before = seats.peek().get(callId);
    if (before?.conversationId === conversationId && before.link === link && before.author === author && before.scope === scope && before.me === me) return;
    seats.value = new Map(seats.peek()).set(callId, { conversationId, callId, link, author, scope, me });
  };
}

/** The seat this window holds in the call, whatever chat is open: only its window can show something there. */
export const seatOf = (callId: string): Seat | undefined => seats.peek().get(callId);

/** Object identity matters: leaving and rejoining the very same call cannot revive a permission prompt. */
export function memberSeat(conversationId: string, callId: string): Seat | undefined {
  const seat = seats.value.get(callId);
  const chat = conversationMap.value.get(conversationId);
  return seat?.conversationId === conversationId && chat && chat.archivedAt === undefined && isMeeting(chat.settings)
    && can('calls.peers') && seat.link === sessionConnection() && seat.author === recordKey(conversationId)
    && seat.scope === pickedScope() ? seat : undefined;
}
