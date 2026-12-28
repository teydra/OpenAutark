// A tap to ask is not a tap to join. Decisions arrive on this device and others by the same private poll.
// Owns: the stage's Join button, offers, knocks and private answers. Never: opens the mic on approval,
// sends a question to meeting chat or carries an answer over to a different question.

import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import type { ConversationSummary } from '../../shared/model/chat.ts';
import { roomMatching, type RoomRequest, type RoomTopic } from '../../shared/model/room-topics.ts';
import { demo } from '../calls/call-live-store.ts';
import { can } from '../lib/session.ts';
import { toastError } from '../lib/toasts.ts';
import { Icon, Spinner } from '../lib/ui.tsx';
import { joinMeeting } from './open-meeting.ts';
import { replyToRoom, roomDoor, roomTopic, useRoomTopics } from './room-topics.ts';

function useRoomAction() {
  const [busy, setBusy] = useState(false);
  const run = async (send: () => Promise<void>, failure = 'Reply not sent') => {
    if (busy) return;
    setBusy(true);
    try { await send(); } catch (error) { toastError(error, failure); } finally { setBusy(false); }
  };
  return { busy, run };
}

export function RoomJoin({ chat, callId, children }: { chat: ConversationSummary; callId?: string; children: ComponentChildren }) {
  const topics = useRoomTopics();
  const topic = roomTopic(topics, chat.id, callId);
  const door = demo ? 'Join' : roomDoor(chat, callId, topics);
  const { busy, run } = useRoomAction();
  const ask = door === 'Request' && !!topic && can('calls.roomReply');
  const enter = () => {
    if (door === 'Join') void run(() => joinMeeting(chat.id, callId), 'Meeting not joined');
    else if (ask && topic) void run(() => replyToRoom(topic, 'request'), 'Request not sent');
  };
  return (
    <>
      {topic?.offer && !demo && roomMatching(chat) && topic.state !== 'inside' && can('calls.roomReply') && (
        <div class="meeting-asks">
          <div class="call-knock">
            <span class="call-knock-text"><span class="meeting-not-in"><strong>Private suggestion:</strong> {topic.offer}</span></span>
            <button type="button" class="button ghost small" disabled={busy} onClick={() => void run(() => replyToRoom(topic, 'decline'))}>Decline</button>
          </div>
        </div>
      )}
      <div class="meeting-join-row">
        <button type="button" class="meeting-join" disabled={busy || (!ask && door !== 'Join')} aria-busy={busy || undefined} onClick={enter}>
          {busy || door === 'Checking' ? <Spinner size={16} /> : door === 'Join' && <Icon name="phone" size={18} />}
          <span aria-live="polite">{door}</span>
        </button>
        {children}
      </div>
    </>
  );
}

/** Only mounted while joined here. The other linked devices may see a different running call. */
export function RoomResponses({ conversationId, callId }: { conversationId: string; callId: string }) {
  const topic = roomTopic(useRoomTopics(), conversationId, callId);
  if (demo || topic?.state !== 'inside' || !can('calls.roomReply')) return null;
  const { question } = topic;
  return (
    <>
      {question && <Question key={question.id} topic={topic} question={question} />}
      {topic.requests.map((request) => <Request key={request.requestId} topic={topic} request={request} />)}
    </>
  );
}

function Request({ topic, request }: { topic: RoomTopic; request: RoomRequest }) {
  const { busy, run } = useRoomAction();
  const decide = (action: 'allow' | 'deny') => void run(() => replyToRoom(topic, action, request.requestId));
  return (
    <div class="call-knock" role="group" aria-label={`${request.name} wants to join`}>
      <span class="call-knock-text">
        <span class="meeting-not-in"><strong>{request.name}</strong>{request.kind === 'agent' && ' (AI)'} wants to join</span>
      </span>
      <span class="call-knock-actions">
        <button type="button" class="button primary small" disabled={busy} onClick={() => decide('allow')}>Let in</button>
        <button type="button" class="button ghost small" disabled={busy} onClick={() => decide('deny')}>Decline</button>
      </span>
    </div>
  );
}

function Question({ topic, question }: { topic: RoomTopic; question: NonNullable<RoomTopic['question']> }) {
  const { busy, run } = useRoomAction();
  const [draft, setDraft] = useState('');
  const text = draft.trim();
  const answer = () => {
    if (text && text.length <= 2000) void run(() => replyToRoom(topic, 'answer', question.id, text));
  };
  return (
    <div class="call-knock" role="group" aria-label="Private question">
      <span class="call-knock-text" role="status">
        <span class="meeting-not-in"><strong>{question.name}</strong> asks privately: {question.text}</span>
      </span>
      <textarea class="input" rows={2} maxLength={2000} autoComplete="off" disabled={busy} aria-label={`Private reply to ${question.name}`}
        value={draft} onInput={(event) => setDraft(event.currentTarget.value)} />
      <small class="call-knock-text" id="room-busy-note">Busy stops agent questions for the rest of this call.</small>
      <span class="call-knock-actions">
        <button type="button" class="button primary small" disabled={busy || !text || text.length > 2000} onClick={answer}>Answer</button>
        <button type="button" class="button ghost small" aria-describedby="room-busy-note" disabled={busy}
          onClick={() => void run(() => replyToRoom(topic, 'busy', question.id))}>Busy</button>
      </span>
    </div>
  );
}
