// The holder owns requests for this call only. A topic suggestion, an admission,
// a seat in a call, and a membership in the chat are four different things.
// Owns: private reads, decisions and wakeups. Never: joins or rings anyone.

import { randomUUID } from 'node:crypto';
import { WorkforceError } from '../../../shared/errors.ts';
import { roomMatching, type RoomAnswer, type RoomReply, type RoomTopic } from '../../../shared/model/room-topics.ts';
import type { RuntimeServices } from '../../contracts.ts';
import type { CallLog } from '../call-log.ts';
import { quiet } from '../call-row.ts';
import { forgetRoom, granted, grantRoom } from './admission.ts';
import { currentRoom, type Current } from './current.ts';
import { dismiss, stopOffers, suggestion } from './offers.ts';
import { replyQuestion, roomQuestion } from './question.ts';

export { roomSpeech, flushRoomSpeech } from './offers.ts';

type Kind = 'agent' | 'person';
interface Knock {
  id: string;
  kind: Kind;
  requestId: string;
  until: number;
  denied?: true;
  notify: Set<(answer: RoomAnswer) => void>;
}
const queues = new WeakMap<object, Map<string, Map<string, Knock>>>();
const key = (kind: Kind, id: string) => kind + ':' + id;
const WAIT = 90_000;
const refused = (): never => { throw new WorkforceError('forbidden', 'That meeting choice is not available.'); };

function finish(knock: Knock, state: RoomAnswer): void {
  for (const tell of knock.notify) tell(state);
  knock.notify.clear();
}

function clearRoom(s: RuntimeServices, chat: string, call: string): void {
  stopOffers(s, call);
  forgetRoom(s, chat, call);
  const rooms = queues.get(s), queue = rooms?.get(call);
  rooms?.delete(call);
  if (queue) for (const knock of queue.values()) finish(knock, 'denied');
}

export function watchRooms(s: RuntimeServices, log: CallLog): () => void {
  const end = log.onEnd((chat, call) => clearRoom(s, chat, call));
  const change = s.bus.on('conversation.upserted', room => {
    if (!roomMatching(room)) for (const c of log.running()) if (c.conversationId === room.id) stopOffers(s, c.callId, false);
  });
  const remove = s.bus.on('conversation.removed', ({ id }) => {
    for (const c of log.running()) if (c.conversationId === id) clearRoom(s, id, c.callId);
  });
  return () => {
    end(); change(); remove();
    for (const c of log.running()) clearRoom(s, c.conversationId, c.callId);
  };
}

function pending(s: RuntimeServices, room: Current) {
  const rooms = queues.get(s) ?? new Map<string, Map<string, Knock>>();
  queues.set(s, rooms);
  const queue = rooms.get(room.call) ?? new Map<string, Knock>();
  rooms.set(room.call, queue);
  for (const [k, item] of queue) {
    if (!room.who(item.kind, item.id) || room.entry === 'open' || (!item.denied && item.until <= s.clock.now())) {
      queue.delete(k);
      finish(item, 'denied');
    }
  }
  return queue;
}

function request(s: RuntimeServices, room: Current, kind: Kind, id: string): RoomAnswer {
  if (!room.who(kind, id)) return 'denied';
  dismiss(s, room, kind, id);
  if (room.entry === 'open' || room.inside(kind, id) || (kind === 'person' && id === room.starter)
    || granted(s, room.chat, room.call, kind, id)) return 'approved';
  const queue = pending(s, room), k = key(kind, id), old = queue.get(k);
  if (old) return old.denied ? 'denied' : 'pending';
  if (!room.host || queue.size >= 128) return 'denied';
  queue.set(k, { id, kind, requestId: randomUUID(), until: s.clock.now() + WAIT, notify: new Set() });
  return 'pending';
}

export function topicFor(s: RuntimeServices, chat: string, call: string, person: string, pc?: string): RoomTopic | undefined {
  const room = currentRoom(s, chat, call);
  if (!room?.who('person', person)) return;
  const queue = pending(s, room), own = queue.get(key('person', person));
  const inside = room.inside('person', person);
  const approved = room.entry === 'ask' && (person === room.starter || granted(s, chat, call, 'person', person));
  const state = inside ? 'inside' : approved ? 'approved' : own ? own.denied ? 'denied' : 'pending' : 'ready';
  if (state !== 'ready') dismiss(s, room, 'person', person);
  const offer = state === 'ready' && suggestion(s, room, 'person', person);
  const question = inside && roomQuestion(s, chat, call, person);
  const requests = person !== room.host || !room.canApprove(pc) || !inside ? [] : [...queue.values()].flatMap(({ kind, id, requestId, denied }) => {
    const who = room.who(kind, id);
    return !who || denied ? [] : [{ kind, requestId, name: who.name }];
  });
  return { conversationId: chat, callId: call, state, entry: room.entry, requests,
    ...(offer ? { offer } : {}), ...(question ? { question } : {}) };
}

export function replyFor(s: RuntimeServices, chat: string, call: string, person: string, reply: RoomReply, pc?: string): RoomAnswer {
  const room = currentRoom(s, chat, call);
  if (!room || !room.who('person', person)) return refused();
  const { action, requestId, text } = reply;
  if (action === 'request') return request(s, room, 'person', person);
  if (action === 'decline') {
    if (!suggestion(s, room, 'person', person)) return refused();
    dismiss(s, room, 'person', person);
    return 'approved';
  }
  if (!requestId || !room.inside('person', person)) return refused();
  if (action === 'answer' || action === 'busy') {
    if (action === 'answer' && (!text?.trim() || text.length > 2000)) return refused();
    return replyQuestion(s, chat, call, person, requestId, action === 'answer' ? text!.trim() : undefined) ? 'approved' : refused();
  }
  if (room.host !== person || !room.canApprove(pc) || (action !== 'allow' && action !== 'deny')) return refused();
  const queue = pending(s, room);
  const item = [...queue.values()].find(k => k.requestId === requestId && !k.denied);
  if (!item) return refused();
  if (action === 'allow') {
    grantRoom(s, chat, call, item.kind, item.id);
    queue.delete(key(item.kind, item.id));
  } else item.denied = true;
  finish(item, action === 'allow' ? 'approved' : 'denied');
  return 'approved';
}

export function roomApproved(s: RuntimeServices, chat: string, call: string, agent: string): boolean {
  const room = currentRoom(s, chat, call);
  return !!room?.who('agent', agent) && (room.entry === 'open' || granted(s, chat, call, 'agent', agent));
}

export function requestRoom(s: RuntimeServices, chat: string, call: string, agent: string): RoomAnswer {
  const room = currentRoom(s, chat, call);
  return room ? request(s, room, 'agent', agent) : 'denied';
}

export function waitForRoom(s: RuntimeServices, chat: string, call: string, agent: string, signal: AbortSignal): Promise<RoomAnswer> {
  const room = currentRoom(s, chat, call);
  if (!room?.who('agent', agent) || signal.aborted) return Promise.resolve('denied');
  if (roomApproved(s, chat, call, agent)) return Promise.resolve('approved');
  const queue = pending(s, room), k = key('agent', agent), item = queue.get(k);
  if (!item || item.denied) return Promise.resolve('denied');
  return new Promise(resolve => {
    const tell = (state: RoomAnswer) => {
      clearTimeout(timer);
      signal.removeEventListener('abort', cancel);
      item.notify.delete(tell);
      resolve(state);
    };
    const cancel = () => {
      tell('denied');
      if (!item.notify.size && queue.get(k) === item) queue.delete(k);
    };
    const timer = setTimeout(cancel, Math.max(0, item.until - s.clock.now()));
    item.notify.add(tell);
    signal.addEventListener('abort', cancel, { once: true });
  });
}

export function hasAgentOffer(s: RuntimeServices, chat: string, call: string, agent: string): boolean {
  const room = quiet(() => currentRoom(s, chat, call), undefined);
  return !!room?.who('agent', agent) && !room.inside('agent', agent) && !!suggestion(s, room, 'agent', agent);
}

export function replyRoomAgent(s: RuntimeServices, chat: string, call: string, agent: string, action: 'request' | 'decline'): RoomAnswer {
  if (!hasAgentOffer(s, chat, call, agent)) return 'denied';
  const room = currentRoom(s, chat, call)!;
  dismiss(s, room, 'agent', agent);
  return action === 'request' ? request(s, room, 'agent', agent) : 'approved';
}
