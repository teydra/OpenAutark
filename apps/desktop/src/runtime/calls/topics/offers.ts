// Short windows of consenting speech, held only until the next decision. Never
// let an old answer address a different meeting, a new audience or a withdrawn speaker.
// Owns: batching and private offers on the holder. Never: transcription or admission.

import type { RoomSpeech } from './speech-line.ts';
import type { RuntimeServices } from '../../contracts.ts';
import { homeElsewhere } from '../../devices/sync/home.ts';
import { quiet } from '../call-row.ts';
import { offerAgent, OFFER_LIFE } from './agent-offer.ts';
import { currentRoom, type Current } from './current.ts';
import { entryState, key, pending, type Kind } from './knocks.ts';
import { matchRoom } from './match.ts';

const WINDOW = 12_000;
const INTERVAL = 60_000;
const LIMIT = 24;
const SHORTLIST = 64;
const RETRY = 5 * INTERVAL;
const ANSWER = 3 * INTERVAL;
/** What both a person and an agent read: the topic is what lets them decide. */
const reasonFor = (topic?: string) => topic ? `“${topic}” fits your work. Would you like to join?` : 'The discussion matches your area of work. Would you like to join?';
interface Batch {
  lines: Array<RoomSpeech & { expires: number }>;
  seen: Set<string>;
  pending: Map<string, { until: number; cancel: AbortController }>;
  retry: Map<string, number>;
  open: Map<string, { until: number; text: string }>;
  next: number;
  awaitingHistory?: boolean;
  cursor: { agent: number; person: number };
  match: typeof matchRoom;
  timer?: ReturnType<typeof setTimeout>;
  active?: AbortController;
  unwatch?: () => void;
}
const batches = new WeakMap<object, Map<string, Batch>>();

function batchOf(s: object, call: string): Batch {
  const rooms = batches.get(s) ?? new Map<string, Batch>();
  batches.set(s, rooms);
  let batch = rooms.get(call);
  if (!batch) {
    batch = {
      lines: [], seen: new Set(), open: new Map(), pending: new Map(), retry: new Map(), next: 0,
      match: matchRoom, cursor: { agent: 0, person: 0 },
    };
    rooms.set(call, batch);
  }
  return batch;
}

// Only the authenticated same-user transfer uses these. Never transfer an offer,
// speech, a decision, or permission to listen. Silence survives a change of PC.
export function alreadyOffered(s: object, call: string, roster: Current['roster']): string[] | undefined {
  const batch = batches.get(s)?.get(call);
  if (batch?.awaitingHistory) return; // A second take cannot turn an unknown history into an empty one.
  const seen = batch?.seen;
  return seen?.size ? roster.map(c => key(c.kind, c.id)).filter(k => seen.has(k)).slice(0, LIMIT) : [];
}

export function holdOffers(s: RuntimeServices, call: string): void {
  const batch = batchOf(s, call);
  // Don't restart the model budget when moving between PCs. A lost handoff
  // is not permission to approach the same people again on this call.
  batch.next = Math.max(batch.next, s.clock.now() + INTERVAL);
  batch.awaitingHistory = true;
}

export function skipPriorOffers(s: object, call: string, roster: Current['roster'], prior: unknown): void {
  if (!Array.isArray(prior) || prior.length > LIMIT || !prior.every(k => typeof k === 'string')) return;
  const batch = batchOf(s, call);
  delete batch.awaitingHistory;
  for (const { kind, id } of roster) {
    const k = key(kind, id);
    if (prior.includes(k) && !full(batch)) batch.seen.add(k);
  }
}

export function stopOffers(s: object, call: string, ended = true): void {
  const batch = batches.get(s)?.get(call);
  if (!batch) return;
  // A paused room discards every word and outstanding offer, but not who already got one.
  if (ended) batches.get(s)?.delete(call);
  else batches.get(s)?.set(call, {
    seen: batch.seen, retry: batch.retry, next: batch.next, cursor: batch.cursor, awaitingHistory: batch.awaitingHistory,
    lines: [], pending: new Map(), open: new Map(), match: matchRoom,
  });
  for (const { cancel } of batch.pending.values()) cancel.abort();
  clearTimeout(batch.timer);
  batch.active?.abort();
  batch.unwatch?.();
  batch.lines.length = 0;
  batch.open.clear();
}

function full(batch: Batch): boolean {
  return batch.seen.size + batch.pending.size >= LIMIT;
}

// A slot is reserved until the agent has the offer. A failed delivery only delays this
// candidate for later speech; neither expiry nor retry starts a new match.
// The time to answer counts from then: an idle agent's turn has only just begun.
function reserve(s: RuntimeServices, batch: Batch, chat: string, call: string, id: string, k: string, text: string): void {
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
    batch.open.set(k, { until: s.clock.now() + ANSWER, text });
  }
  if (!quiet(() => offerAgent(s, chat, call, id, text, { signal: cancel.signal, finish }), false)) finish(false);
}

function speaking(room: Current, line: RoomSpeech): boolean {
  return room.matching && !line.signal?.aborted && room.inside('person', line.personId) && !!room.who('person', line.personId);
}

/** Before words leave this PC the page must have shown that it is still there. While they only wait, that can come later. */
function sharing(room: Current, line: RoomSpeech): boolean {
  return line.still?.() !== false && speaking(room, line);
}

/** The lines whose page says now, after this question, that it still shares. */
async function confirmed<L extends RoomSpeech>(lines: L[]): Promise<L[]> {
  const there = await Promise.all(lines.map(line => line.again?.() ?? true));
  return lines.filter((_, i) => there[i]);
}

export function roomSpeech(s: RuntimeServices, line: RoomSpeech, match = matchRoom): void {
  const text = line.text.trim().slice(-1800);
  if (!text || line.signal?.aborted) return;
  const room = quiet(() => currentRoom(s, line.conversationId, line.callId), undefined);
  if (!room || !speaking(room, line)) return;
  const batch = batchOf(s, room.call);
  const now = s.clock.now();
  // The clock may have advanced while this PC was asleep, before timers run.
  for (const { cancel, until } of batch.pending.values()) if (until <= now) cancel.abort();
  for (const [k, after] of batch.retry) if (after <= now) batch.retry.delete(k);
  if (full(batch) || (batch.awaitingHistory && now >= batch.next)) return;
  if (!batch.lines.length) batch.match = match;
  // Do not lose the rest of the discussion during the one-minute rate limit.
  // Keep at most one prompt, not one prompt's worth of words per speaker.
  batch.lines.push({ ...line, text, expires: now + INTERVAL + WINDOW });
  if (batch.lines.length > 12) batch.lines.shift();
  let left = 1800;
  for (let i = batch.lines.length - 1; i >= 0; i--) {
    const part = batch.lines[i];
    if (left <= 0) { batch.lines.splice(0, i + 1); break; }
    part.text = part.text.slice(-left);
    left -= part.text.length + 1;
  }
  // Withdraw buffered words immediately too, not only before dispatch.
  batch.unwatch?.();
  const signals = new Set(batch.lines.flatMap(part => part.signal ? [part.signal] : []));
  const withdraw = () => { batch.lines = batch.lines.filter(part => !part.signal?.aborted); };
  for (const signal of signals) signal.addEventListener('abort', withdraw, { once: true });
  batch.unwatch = () => { for (const signal of signals) signal.removeEventListener('abort', withdraw); };
  schedule(s, room.call, batch);
}

function schedule(s: RuntimeServices, call: string, batch: Batch): void {
  if (batch.timer || batch.active || !batch.lines.length) return;
  const delay = Math.max(WINDOW, batch.next - s.clock.now());
  batch.timer = setTimeout(() => { void flushRoomSpeech(s, call); }, delay);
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

// A pending request or a refusal must not turn into a suggestion. The host can
// also answer while the model is working, so take a fresh view at delivery.
function canOffer(s: RuntimeServices, room: Current) {
  const requests = pending(s, room);
  return ({ kind, id }: Current['roster'][number]) => entryState(s, room, requests, kind, id) === 'ready';
}

export async function flushRoomSpeech(s: RuntimeServices, call: string): Promise<void> {
  const batch = batches.get(s)?.get(call);
  if (!batch || batch.active) return;
  clearTimeout(batch.timer);
  delete batch.timer;
  if (batch.lines.length && batch.next > s.clock.now()) return schedule(s, call, batch);
  batch.unwatch?.();
  delete batch.unwatch;
  if (!batch.lines.length) return;
  const waiting = batch.lines.splice(0), chat = waiting[0].conversationId;
  const active = batch.active = new AbortController();
  try {
    // First the pages, then a fresh look at everything else: while they answer, the room may change too.
    const lines = await confirmed(waiting);
    if (active.signal.aborted) return;
    const room = currentRoom(s, chat, call);
    if (batch.awaitingHistory || !room?.matching || full(batch)) return;
    const valid = lines.filter(line => line.expires > s.clock.now() && sharing(room, line));
    const words = valid.map(line => line.text).join('\n').slice(-1800);
    if (words.length < 20) return;
    const ready = canOffer(s, room);
    const eligible = room.roster.filter(c => {
      const k = key(c.kind, c.id);
      // An agent joins a call only on the PC that runs it (call.ring), so one living elsewhere takes no place here.
      return ready(c) && !(c.kind === 'agent' && homeElsewhere(s, c.id)) && !batch.seen.has(k) && !batch.pending.has(k) && !batch.retry.has(k);
    });
    if (!eligible.length) return;
    const choices = shortlist(batch, eligible);
    const signal = AbortSignal.any([active.signal, ...valid.flatMap(line => line.signal ? [line.signal] : [])]);
    batch.next = s.clock.now() + INTERVAL;
    const allowed = () => {
      const now = currentRoom(s, chat, call);
      return !!now && valid.every(line => sharing(now, line));
    };
    const { ids, topic } = await batch.match(s, words, choices, signal, allowed);
    if (signal.aborted || ids.length > 2 || new Set(ids).size !== ids.length || !ids.every(id => choices.some(c => c.id === id))) return;
    const now = currentRoom(s, chat, call);
    if (!now?.matching || !valid.every(line => sharing(now, line))) return;
    const stillReady = canOffer(s, now), text = reasonFor(topic);
    for (const id of ids) {
      const was = choices.find(c => c.id === id)!;
      const who = now.who(was.kind, id);
      if (!who || who.role !== was.role || who.name !== was.name || !stillReady(who)) continue;
      const k = key(who.kind, id);
      if (full(batch)) break;
      if (who.kind === 'agent') reserve(s, batch, chat, call, id, k, text);
      else {
        batch.seen.add(k);
        batch.open.set(k, { until: s.clock.now() + OFFER_LIFE, text });
      }
    }
  } catch { /* No fallback, no speech in errors. */ }
  finally {
    delete batch.active;
    if (batches.get(s)?.get(call) === batch) schedule(s, call, batch);
  }
}

export function suggestion(s: RuntimeServices, room: Current, kind: Kind, id: string): string | undefined {
  const batch = batches.get(s)?.get(room.call), k = key(kind, id);
  const offer = room.matching ? batch?.open.get(k) : undefined;
  return offer && offer.until > s.clock.now() ? offer.text : undefined;
}

export function dismiss(s: RuntimeServices, room: Current, kind: Kind, id: string): void {
  const batch = batches.get(s)?.get(room.call);
  const k = key(kind, id);
  batch?.pending.get(k)?.cancel.abort();
  batch?.open.delete(k);
  // Anyone who received an offer is already counted. Merely being inside must not fill the limit.
}
