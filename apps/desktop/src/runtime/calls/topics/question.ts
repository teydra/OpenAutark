// One private, question-only visit in a running meeting. The card IS this seat: a normal
// 'listening' seat would subscribe to speech and start the gate; 'in' can even make us lead.
// Owns: one bounded wait and its recipient. Never: grants entry, changes chat membership,
// opens a microphone, takes over an existing agent seat, or ends the call.

import { randomUUID } from 'node:crypto';
import { callRecord } from '../../../shared/model/call.ts';
import type { RoomAnswer, RoomTopic } from '../../../shared/model/room-topics.ts';
import type { RuntimeServices } from '../../contracts.ts';
import { whileHere } from '../../devices/removed-here.ts';
import { realTimers, type Timers } from '../../flow/timers.ts';
import { KvRepo } from '../../store/kv.ts';
import { callHub } from '../live/hub-of.ts';

export interface Question { room: string; callId: string; personId: string; question: string }
type Card = NonNullable<RoomTopic['question']>;
interface Guest extends Question { agentId: string; runId: string }
type Result = { state: 'answered'; text: string } | { state: 'unavailable' | 'denied' | 'busy' | 'alreadyAsked' | 'timeout' | 'stopped' };

type Presence = { conversationId: string; callId: string; people: { id: string; kind: string }[] }[];
export interface QuestionDoor {
  confirmedPresence(s: RuntimeServices, agentId: string, signal: AbortSignal, callId: string): Promise<Presence>;
  roomPresence(s: RuntimeServices, agentId: string): Presence;
  requestRoom(s: RuntimeServices, room: string, callId: string, agentId: string): RoomAnswer;
  waitForRoom(s: RuntimeServices, room: string, callId: string, agentId: string, signal: AbortSignal): Promise<RoomAnswer>;
  roomApproved(s: RuntimeServices, room: string, callId: string, agentId: string): boolean;
}

interface Visit {
  room: string;
  callId: string;
  card?: Card;
  valid(): boolean;
  finish(result: Result): void;
}

// Local to the holder. Neither the question nor its answer goes into the room history.
// Keep only the last running call's no-repeat marks per room/person across turn retries.
const visits = new WeakMap<RuntimeServices, Map<string, Visit>>();
const NS = 'room-questions';
const LIMIT_MS = 90_000;
interface Asked { callId: string; agents: string[]; busy?: boolean }

function current(s: RuntimeServices, room: string, callId: string, personId: string) {
  const visit = visits.get(s)?.get(personId);
  if (visit?.room === room && visit.callId === callId && visit.card && visit.valid()) return visit;
}

/** The recipient comes from the authenticated connection, never a field of the request. */
export function roomQuestion(s: RuntimeServices, room: string, callId: string, personId: string): Card | undefined {
  const card = current(s, room, callId, personId)?.card;
  return card && { ...card };
}

/** Undefined means Busy for this person for this running call. First device wins. */
export function replyQuestion(s: RuntimeServices, room: string, callId: string, personId: string, requestId: string, text?: string): boolean {
  if (!requestId || (text !== undefined && (typeof text !== 'string' || !text.trim() || text.length > 2000))) return false;
  const visit = current(s, room, callId, personId);
  if (!visit || visit.card?.id !== requestId) return false;
  visit.finish(text === undefined ? { state: 'busy' } : { state: 'answered', text: text.trim() });
  return true;
}

/** One deadline, including any wait at the door. No retry or model round trip on a change. */
export async function askQuestion(s: RuntimeServices, guest: Guest, signal: AbortSignal, door: QuestionDoor, timers: Timers = realTimers): Promise<Result> {
  const { room, callId, personId, agentId, runId } = guest;
  const args = [s, room, callId, agentId] as const;
  const hub = callHub(s);
  if (signal.aborted) return { state: 'stopped' };
  const stay = whileHere(s.db);
  if (!hub || stay.aborted) return { state: 'unavailable' };
  const deadline = s.clock.now() + LIMIT_MS;
  const live = visits.get(s) ?? new Map<string, Visit>();
  visits.set(s, live);
  const kv = new KvRepo(s.db);
  const key = JSON.stringify([room, personId]);
  const admission = new AbortController();
  const off: Array<() => void> = [];
  let done = false;
  let admitted = false;
  let resolve!: (result: Result) => void;
  const result = new Promise<Result>((yes) => { resolve = yes; });
  let timer: unknown;

  function finish(out: Result) {
    if (done) return;
    done = true;
    if (live.get(personId) === visit) live.delete(personId);
    for (const unsubscribe of off) unsubscribe();
    timers.clear(timer);
    admission.abort();
    resolve(out);
  }
  function present(rooms: Presence) {
    return rooms.some((item) => item.conversationId === room && item.callId === callId
      && item.people.some((who) => who.kind === 'person' && who.id === personId));
  }
  async function confirmed() {
    const rooms = await Promise.race([door.confirmedPresence(s, agentId, admission.signal, callId), result]);
    return Array.isArray(rooms) && present(rooms);
  }
  function valid(): boolean {
    if (done) return false;
    if (s.clock.now() >= deadline) { finish({ state: 'timeout' }); return false; }
    try {
      const call = hub?.byChat(room);
      const agent = s.org.get(agentId);
      const seat = call?.agents.find((one) => one.agentId === agentId);
      if (agent && agent.archivedAt === undefined && agent.status !== 'paused'
        && call?.callId === callId && call.state === 'running'
        && !(seat?.role === 'out' && seat.by === 'person')
        && present(door.roomPresence(s, agentId))
        && (!admitted || door.roomApproved(...args))) return true;
    } catch { /* a missing source is not permission */ }
    finish({ state: 'unavailable' });
    return false;
  }

  const visit: Visit = {
    room, callId, valid,
    finish(out) {
      if (out.state === 'busy') kv.set(NS, key, { callId, agents: [], busy: true }, s.clock.now());
      finish(out);
    },
  };
  if (!valid()) return result;
  if (live.has(personId)) return { state: 'busy' };
  const last = kv.get<Asked>(NS, key);
  const asked: Asked = last?.callId === callId ? last : { callId, agents: [] };
  if (asked.busy) return { state: 'busy' };
  if (asked.agents.includes(agentId)) return { state: 'alreadyAsked' };
  live.set(personId, visit);

  const stop = () => finish({ state: 'stopped' });
  try {
    const removed = () => finish({ state: 'unavailable' });
    stay.addEventListener('abort', removed, { once: true });
    off.push(() => stay.removeEventListener('abort', removed));
    off.push(s.bus.on('conversation.removed', ({ id }) => { if (id === room) removed(); }));
    signal.addEventListener('abort', stop, { once: true });
    off.push(() => signal.removeEventListener('abort', stop));
    off.push(s.bus.on('run.upserted', (run) => { if (run.id === runId && run.status !== 'running') stop(); }));
    off.push(s.bus.on('agent.upserted', ({ id }) => { if (id === agentId) valid(); }));
    off.push(s.bus.on('agent.removed', ({ id }) => { if (id === agentId) stop(); }));
    off.push(s.bus.on('conversation.upserted', ({ id }) => { if (id === room) valid(); }));
    off.push(s.bus.on('message.updated', (line) => { if (line.conversationId === room && callRecord(line)?.id === callId) valid(); }));
    off.push(s.bus.on('numbers.changed', valid));
    off.push(s.bus.on('person.upserted', valid));
    off.push(s.bus.on('device.upserted', (d) => { if (d.status !== 'online') valid(); }));
    off.push(hub.onChange((call) => {
      if (call.conversationId === room && (call.callId !== callId || call.state !== 'running' || hub.byChat(room)?.callId !== callId
        || call.agents.some((a) => a.agentId === agentId && a.by === 'person' && a.role === 'out'))) finish({ state: 'unavailable' });
    }));
    timer = timers.set(() => finish({ state: 'timeout' }), LIMIT_MS);
    // A synced participant may have left while offline. Confirm before knocking, never poll.
    if (!await confirmed() || !valid()) { finish({ state: 'unavailable' }); return result; }
    kv.set(NS, key, { callId, agents: [...asked.agents, agentId] }, s.clock.now());
    let state = door.requestRoom(...args);
    if (!done && state === 'pending') {
      const decision = await Promise.race([door.waitForRoom(...args, admission.signal), result]);
      if (typeof decision !== 'string') return decision;
      state = decision;
      if (!done && state === 'approved' && !await confirmed()) { finish({ state: 'unavailable' }); return result; }
    }
    if (!done && state === 'approved') {
      admitted = true;
      if (valid()) visit.card = { id: randomUUID(), name: s.org.get(agentId)!.name, text: guest.question };
    } else finish({ state: 'denied' });
  } catch {
    finish({ state: 'unavailable' });
  }
  return result;
}
