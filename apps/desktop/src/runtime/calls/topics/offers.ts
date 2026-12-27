// Short windows of consenting speech, held only until the next decision. Never
// let an old answer address a different meeting, a new audience or a withdrawn speaker.
// Owns: batching and private offers on the holder. Never: transcription or admission.

import type { RoomSpeech } from './speech-line.ts';
import type { RuntimeServices } from '../../contracts.ts';
import { quiet } from '../call-row.ts';
import { offerAgent, OFFER_LIFE } from './agent-offer.ts';
import { currentRoom, type Current } from './current.ts';
import { matchRoom } from './match.ts';

const WINDOW = 12_000;
const INTERVAL = 60_000;
const LIMIT = 24;
const SHORTLIST = 64;
const RETRY = 5 * INTERVAL;
const REASON = 'The discussion matches your area of work. Would you like to join?';
interface Batch {
  lines: RoomSpeech[];
  seen: Set<string>;
  pending: Map<string, { until: number; cancel: AbortController }>;
  retry: Map<string, number>;
  until: Map<string, number>;
  next: number;
  cursor: { agent: number; person: number };
  match: typeof matchRoom;
  timer?: ReturnType<typeof setTimeout>;
  active?: AbortController;
}
const batches = new WeakMap<object, Map<string, Batch>>();
const key = (kind: string, id: string) => kind + ':' + id;

export function stopOffers(s: object, call: string, ended = true): void {
  const batch = batches.get(s)?.get(call);
  if (!batch) return;
  // A paused room discards every word and outstanding offer, but not who already got one.
  if (ended) batches.get(s)?.delete(call);
  else batches.get(s)?.set(call, {
    seen: batch.seen, retry: batch.retry, next: batch.next, cursor: batch.cursor,
    lines: [], pending: new Map(), until: new Map(), match: matchRoom,
  });
  for (const { cancel } of batch.pending.values()) cancel.abort();
  clearTimeout(batch.timer);
  batch.active?.abort();
  batch.lines.length = 0;
  batch.until.clear();
}

function full(batch: Batch): boolean {
  return batch.seen.size + batch.pending.size >= LIMIT;
}

// A slot is reserved until the note is read. A failed delivery only delays this
// candidate for later speech; neither expiry nor retry starts a new match.
function reserve(s: RuntimeServices, batch: Batch, chat: string, call: string, id: string, k: string): void {
  const started = s.clock.now(), until = started + OFFER_LIFE;
  const cancel = new AbortController();
  batch.pending.set(k, { until, cancel });
  function finish(delivered: boolean) {
    if (batch.pending.get(k)?.cancel !== cancel) return;
    batch.pending.delete(k);
    if (!delivered) {
      batch.retry.set(k, started + RETRY);
      return;
    }
    batch.seen.add(k);
    batch.until.set(k, until);
  }
  if (!quiet(() => offerAgent(s, chat, call, id, REASON, { signal: cancel.signal, finish }), false)) finish(false);
}

function speaking(room: Current, line: RoomSpeech): boolean {
  return room.matching && !line.signal?.aborted && room.inside('person', line.personId) && !!room.who('person', line.personId);
}

export function roomSpeech(s: RuntimeServices, line: RoomSpeech, match = matchRoom): void {
  const text = line.text.trim().slice(-1800);
  if (!text || line.signal?.aborted) return;
  const room = quiet(() => currentRoom(s, line.conversationId, line.callId), undefined);
  if (!room || !speaking(room, line)) return;
  const rooms = batches.get(s) ?? new Map<string, Batch>();
  batches.set(s, rooms);
  const batch: Batch = rooms.get(room.call) ?? {
    lines: [], seen: new Set(), until: new Map(), pending: new Map(), retry: new Map(), next: 0, match,
    cursor: { agent: 0, person: 0 },
  };
  const now = s.clock.now();
  if (batch.active || batch.next > now) return;
  // The clock may have advanced while this PC was asleep, before timers run.
  for (const { cancel, until } of batch.pending.values()) if (until <= now) cancel.abort();
  for (const [k, after] of batch.retry) if (after <= now) batch.retry.delete(k);
  if (full(batch)) return;
  rooms.set(room.call, batch);
  if (!batch.lines.length) batch.match = match;
  batch.lines.push({ ...line, text });
  if (batch.lines.length > 12) batch.lines.shift();
  batch.timer ??= setTimeout(() => { void flushRoomSpeech(s, room.call); }, WINDOW);
}

// The roster lists agents first. Rotate each kind independently, giving any
// unused half of the single prompt to the other kind. Keep no roster between turns.
function shortlist(batch: Batch, eligible: Current['roster']): Current['roster'] {
  if (eligible.length <= SHORTLIST) return eligible;
  const agents = eligible.filter(c => c.kind === 'agent');
  const people = eligible.filter(c => c.kind === 'person');
  const choices: Current['roster'] = [];
  function take(kind: 'agent' | 'person', pool: Current['roster'], slots: number) {
    if (!pool.length) return;
    const start = batch.cursor[kind];
    for (let i = 0; i < slots; i++) choices.push(pool[(start + i) % pool.length]);
    batch.cursor[kind] = (start + slots) % pool.length;
  }
  const humanSlots = Math.min(people.length, Math.max(SHORTLIST / 2, SHORTLIST - agents.length));
  take('person', people, humanSlots);
  take('agent', agents, SHORTLIST - humanSlots);
  return choices;
}

export async function flushRoomSpeech(s: RuntimeServices, call: string): Promise<void> {
  const batch = batches.get(s)?.get(call);
  if (!batch?.lines.length || batch.active) return;
  clearTimeout(batch.timer);
  delete batch.timer;
  const lines = batch.lines.splice(0), chat = lines[0].conversationId;
  const active = batch.active = new AbortController();
  try {
    const room = currentRoom(s, chat, call);
    if (!room?.matching) return;
    const valid = lines.filter(line => speaking(room, line));
    const words = valid.map(line => line.text).join('\n').slice(-1800);
    if (words.length < 20) return;
    const eligible = room.roster.filter(c => {
      const k = key(c.kind, c.id);
      return !room.inside(c.kind, c.id) && !batch.seen.has(k) && !batch.pending.has(k) && !batch.retry.has(k);
    });
    if (!eligible.length) return;
    const choices = shortlist(batch, eligible);
    const signal = AbortSignal.any([active.signal, ...valid.flatMap(line => line.signal ? [line.signal] : [])]);
    batch.next = s.clock.now() + INTERVAL;
    const ids = await batch.match(s, words, choices, signal);
    if (signal.aborted || ids.length > 2 || new Set(ids).size !== ids.length || !ids.every(id => choices.some(c => c.id === id))) return;
    const now = currentRoom(s, chat, call);
    if (!now?.matching || !valid.every(line => speaking(now, line))) return;
    for (const id of ids) {
      const was = choices.find(c => c.id === id)!;
      const who = now.who(was.kind, id);
      if (!who || who.role !== was.role || who.name !== was.name || now.inside(who.kind, id)) continue;
      const k = key(who.kind, id);
      if (full(batch)) break;
      if (who.kind === 'agent') reserve(s, batch, chat, call, id, k);
      else {
        batch.seen.add(k);
        batch.until.set(k, s.clock.now() + OFFER_LIFE);
      }
    }
  } catch { /* No fallback, no speech in errors. */ }
  finally { delete batch.active; }
}

export function suggestion(s: RuntimeServices, room: Current, kind: string, id: string): string | undefined {
  const batch = batches.get(s)?.get(room.call), k = key(kind, id);
  if (room.matching && batch && (batch.until.get(k) ?? 0) > s.clock.now()) return REASON;
  return undefined;
}

export function dismiss(s: RuntimeServices, room: Current, kind: string, id: string): void {
  const batch = batches.get(s)?.get(room.call);
  const k = key(kind, id);
  batch?.pending.get(k)?.cancel.abort();
  batch?.until.delete(k);
  // Anyone who received an offer is already counted. Merely being inside must not fill the limit.
}
