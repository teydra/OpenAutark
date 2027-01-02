// A private suggestion belongs on this person's card and status line, not in the meeting chat, a guest link or a push.
// Owns: what the person outside a meeting sees and chooses. Never: joins on receipt, approval or opening the room.

import { useState } from 'preact/hooks';
import type { LiveCall } from '../../shared/model/call.ts';
import type { ConversationSummary } from '../../shared/model/chat.ts';
import { isMeeting } from '../../shared/model/meeting.ts';
import { roomEntry, roomMatching, type RoomTopic } from '../../shared/model/room-topics.ts';
import { demo } from '../calls/call-live-store.ts';
import { conversationMap } from '../lib/store.ts';
import { toastError } from '../lib/toasts.ts';
import { NOTICE_PRIORITY, type Notice } from '../shell/notices.ts';
import { meetingName, openMeeting } from './open-meeting.ts';
import { replyToRoom, roomDoor, roomTopic, useRoomTopics } from './room-topics.ts';

function decline(topic: RoomTopic): Promise<void> {
  return replyToRoom(topic, 'decline').catch((error: unknown) => toastError(error, 'Offer not declined'));
}

/** Instead of a second generic Join line, let the recipient review the reason and the current entry rule. */
export function roomNotice(call: LiveCall): Notice | undefined {
  const chat = conversationMap.value.get(call.conversationId);
  if (!chat || !isMeeting(chat.settings)) return;
  const topic = roomTopic(useRoomTopics(), chat.id, call.callId);
  const offer = roomMatching(chat) && topic?.offer;
  if (!offer && roomEntry(chat) !== 'ask' && topic?.entry !== 'ask') return;
  const title = meetingName(chat);
  const note = topic?.state === 'inside' ? 'On another device' : topic?.state === 'approved' ? 'You can join'
    : topic?.state === 'pending' ? 'Request pending' : topic?.state === 'denied' ? 'Request denied' : undefined;
  return {
    id: `call-on:${call.callId}`, tone: 'info', priority: offer ? NOTICE_PRIORITY.voice : NOTICE_PRIORITY.call,
    whole: !!offer, // what it is about decides, so never cut
    text: offer ? `${note ?? 'Private suggestion'} · ${title}: ${offer}` : `${title} · ${note ?? 'Approval required'}`,
    actions: [
      { label: 'Open', primary: true, run: () => openMeeting(chat.id) },
      ...(offer && topic ? [{ label: 'Decline', run: () => decline(topic) }] : []),
    ],
  };
}

/** A meeting's regular card also holds the offer when other notices have filled the status line. */
export function RoomOffer({ chat, callId }: { chat: ConversationSummary; callId?: string }) {
  const topic = roomTopic(useRoomTopics(), chat.id, callId);
  const [busy, setBusy] = useState(false);
  if (!topic?.offer || !roomMatching(chat)) return null;
  return (
    <span class="meeting-link">
      <span class="meeting-link-words"><strong>Private suggestion</strong>{topic.offer}</span>
      <button type="button" class="meeting-invite" disabled={busy} onClick={() => {
        setBusy(true);
        void decline(topic).finally(() => setBusy(false));
      }}>Decline</button>
    </span>
  );
}

export function RoomEntryButton({ chat, callId, joined }: { chat: ConversationSummary; callId?: string; joined: boolean }) {
  const list = useRoomTopics();
  const [busy, setBusy] = useState(false);
  const label = joined ? 'Open' : demo ? 'Join' : roomDoor(chat, callId, list);
  const tap = () => {
    if (label === 'Request') {
      const topic = roomTopic(list, chat.id, callId);
      if (!topic) return;
      setBusy(true);
      void replyToRoom(topic, 'request').catch((error: unknown) => toastError(error, 'Entry not requested')).finally(() => setBusy(false));
    } else openMeeting(chat.id, { join: label === 'Join', callId });
  };
  return (
    <button type="button" class="calls-pill join" aria-label={`${label} ${meetingName(chat)}`} onClick={tap}
      disabled={busy || (label !== 'Open' && label !== 'Join' && label !== 'Request')}>{label}</button>
  );
}
