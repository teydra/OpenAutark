// Private offers, entry requests and questions are not chat messages. The shell follows them once for the page;
// the bar, meeting cards and stage read the same answer. A different link, viewer or call retires that answer.
// Owns: this live view and its replies. Never: saves them, grants entry, opens audio or starts a meeting.

import { computed, effect, signal, untracked } from '@preact/signals';
import type { ConversationSettings } from '../../shared/model/chat.ts';
import { isMeeting } from '../../shared/model/meeting.ts';
import { roomEntry, roomMatching, type RoomAction, type RoomTopic } from '../../shared/model/room-topics.ts';
import { conversationMap } from '../lib/chat-map.ts';
import { rpc } from '../lib/rpc.ts';
import { negotiated, session, sessionConfirmed } from '../lib/session.ts';
import { iosStoreTextOnly } from '../lib/store-text-only.ts';

type Room = { id: string; settings: ConversationSettings };
type Live = { conversationId: string; callId: string; state: string };
const topics = signal<readonly RoomTopic[]>([]);
let refresh: (() => void) | undefined;

export function useRoomTopics(): readonly RoomTopic[] { return topics.value; }

export function roomTopic(list: readonly RoomTopic[], id: string, callId: string | undefined): RoomTopic | undefined {
  return list.find((one) => one.conversationId === id && one.callId === callId);
}

/** Nobody can admit the first person to an empty room. Approval while running is only for that very call. */
export function roomDoor(chat: Room, callId: string | undefined, list: readonly RoomTopic[]): 'Join' | 'Request' | 'Pending' | 'Denied' | 'Checking' {
  if (!callId) return 'Join';
  const topic = roomTopic(list, chat.id, callId);
  if (!topic) return roomEntry(chat) === 'ask' ? 'Checking' : 'Join';
  if (topic.state === 'denied') return 'Denied';
  if (topic.state === 'pending') return 'Pending';
  if (topic.state === 'ready' && (topic.entry === 'ask' || roomEntry(chat) === 'ask')) return 'Request';
  return 'Join';
}

/** The live list includes the other devices' meetings. The holder's own state can arrive before that list. */
export function watchRoomTopics(calls: () => readonly Live[]): () => void {
  if (iosStoreTextOnly()) return () => {};
  // Changes to the roster, clock or last line must not start another read.
  const key = computed(() => {
    const rooms = new Set<string>();
    for (const call of calls()) {
      if (call.state !== 'running') continue;
      const chat = conversationMap.value.get(call.conversationId);
      if (chat && chat.archivedAt === undefined && isMeeting(chat.settings)) {
        rooms.add(JSON.stringify([chat.id, call.callId, chat.chatRef, roomEntry(chat), roomMatching(chat)]));
      }
    }
    return [...rooms].sort().join('\n');
  });
  return effect(() => {
    const viewer = negotiated.value;
    if (rpc.status.value !== 'open' || !viewer || viewer !== session.value || !key.value) return;
    // Even an owner can be connected to an older PC that does not know these methods yet.
    const methods = viewer.allowedMethods;
    if (!methods.includes('calls.roomTopics') || !methods.includes('calls.roomReply') || !methods.includes('calls.start')) return;
    let active = true;
    let reading = false;
    let again = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = async () => {
      if (!active) return;
      clearTimeout(timer);
      if (reading) { again = true; return; }
      reading = true;
      try {
        const answer = await rpc.call('calls.roomTopics', {});
        if (!active || again) return;
        const live = calls();
        const next: RoomTopic[] = [];
        for (const topic of answer) {
          const chat = conversationMap.peek().get(topic.conversationId);
          if (!chat || chat.archivedAt !== undefined || !isMeeting(chat.settings)) continue;
          if (!live.some((call) => call.state === 'running' && call.callId === topic.callId && call.conversationId === topic.conversationId)) continue;
          next.push(topic.offer && !roomMatching(chat) ? { ...topic, offer: undefined } : topic);
        }
        if (JSON.stringify(next) !== JSON.stringify(topics.peek())) topics.value = next;
      } catch {
        if (active) topics.value = [];
      } finally {
        reading = false;
        if (active) {
          if (again) { again = false; void read(); }
          else timer = setTimeout(read, 5000);
        }
      }
    };
    refresh = read;
    untracked(() => { void read(); });
    return () => {
      active = false;
      clearTimeout(timer);
      refresh = undefined;
      topics.value = [];
    };
  });
}

/** Never queue a private reply for another connection or send one from a retired card. */
export async function replyToRoom(topic: RoomTopic, action: RoomAction, requestId?: string, text?: string): Promise<void> {
  const update = refresh;
  if (!update || !sessionConfirmed() || rpc.status.peek() !== 'open' || !topics.peek().includes(topic)) {
    throw new Error('The meeting changed. Please check again.');
  }
  const viewer = negotiated.peek();
  const { conversationId, callId } = topic;
  try {
    const answer = await rpc.call('calls.roomReply', {
      conversationId, callId, action, ...(requestId !== undefined ? { requestId } : {}), ...(text !== undefined ? { text } : {}),
    });
    if (answer.state === 'denied') throw new Error('This request was not approved.');
  } catch (error) {
    if (viewer === negotiated.peek()) throw error;
  } finally { update(); }
}
