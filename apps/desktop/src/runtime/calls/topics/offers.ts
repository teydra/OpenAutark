// Short windows of consenting speech, each line held 72 seconds at most. Never
// let an old answer address a different meeting, a new audience or a withdrawn speaker.
// A regular look comes once a minute. When somebody may be asking for a colleague (asked.ts) it comes at once, a few times in five
// minutes: then the words said just before go along, and a colleague who had an offer already can be asked for again.
// Owns: batching and private offers on the holder. Never: transcription or admission.

import type { RoomSpeech } from './speech-line.ts';
import type { RuntimeServices } from '../../contracts.ts';
import { homeElsewhere } from '../../devices/sync/home.ts';
import { quiet } from '../call-row.ts';
import { offerAgent, OFFER_LIFE } from './agent-offer.ts';
import { mayAsk, named } from './asked.ts';
import { currentRoom, type Current } from './current.ts';
import { entryState, key, pending, type Kind } from './knocks.ts';
import { matchRoom } from './match.ts';

const WINDOW = 12_000;
const INTERVAL = 60_000;
const LIMIT = 24;
const SHORTLIST = 64;
const RETRY = 5 * INTERVAL;
const ANSWER = 3 * INTERVAL;
/** Somebody may be asking: long enough for the end of the sentence, and for how many looks beside the regular ones. */
const SOON = 1_500;
const SOON_GAP = 10_000;
const SOON_MAX = 5;
const SOON_IN = 5 * INTERVAL;
/** What both a person and an agent read: the topic is what lets them decide. */
const reasonFor = (topic?: string, asked?: boolean) => asked ? `Somebody in the meeting asks for you${topic ? `: “${topic}”` : ''}. Would you like to join?`
  : topic ? `“${topic}” fits your work. Would you like to join?` : 'The discussion matches your area of work. Would you like to join?';
interface Batch {
  /** `asks`: somebody may be asking for a colleague. `heard`: a look had it already; it only explains what comes next. */
  lines: Array<RoomSpeech & { expires: number; asks?: boolean; heard?: boolean }>;
  seen: Set<string>;
  pending: Map<string, { until: number; cancel: AbortController }>;
  retry: Map<string, number>;
  open: Map<string, { until: number; text: string; asked?: boolean }>;
  next: number;
  /** When the looks beside the regular ones were. */
  soon: number[];
  awaitingHistory?: boolean;
  cursor: { agent: number; person: number };
  match: typeof matchRoom;
  timer?: ReturnType<typeof setTimeout>;
  due: number;
  forget?: ReturnType<typeof setTimeout>;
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
      lines: [], seen: new Set(), open: new Map(), pending: new Map(), retry: new Map(), next: 0, soon: [], due: 0,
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
    seen: batch.seen, retry: batch.retry, next: batch.next, soon: batch.soon, due: 0, cursor: batch.cursor, awaitingHistory: batch.awaitingHistory,
    lines: [], pending: new Map(), open: new Map(), match: matchRoom,
  });
  for (const { cancel } of batch.pending.values()) cancel.abort();
  clearTimeout(batch.timer);
  clearTimeout(batch.forget);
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
function reserve(s: RuntimeServices, batch: Batch, chat: string, call: string, id: string, k: string, text: string, asked: boolean): void {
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
    batch.open.set(k, { until: s.clock.now() + ANSWER, text, asked });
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
  const asks = mayAsk(text, room.roster.filter(({ kind, id }) => !room.inside(kind, id)));
  if ((full(batch) && !asks) || (batch.awaitingHistory && now >= batch.next)) return;
  if (!fresh(batch).length) batch.match = match;
  // Do not lose the rest of the discussion during the one-minute rate limit.
  // Keep at most one prompt, not one prompt's worth of words per speaker.
  batch.lines.push({ ...line, text, asks, expires: now + INTERVAL + WINDOW });
  if (batch.lines.length > 12) batch.lines.shift();
  let left = 1800;
  for (let i = batch.lines.length - 1; i >= 0; i--) {
    const part = batch.lines[i];
    if (left <= 0) { batch.lines.splice(0, i + 1); break; }
    part.text = part.text.slice(-left);
    left -= part.text.length + 1;
  }
  watch(batch);
  schedule(s, room.call, batch);
}

/** Withdraw buffered words immediately too, not only before dispatch. */
function watch(batch: Batch): void {
  batch.unwatch?.();
  const signals = new Set(batch.lines.flatMap(part => part.signal ? [part.signal] : []));
  const withdraw = () => { batch.lines = batch.lines.filter(part => !part.signal?.aborted); };
  for (const signal of signals) signal.addEventListener('abort', withdraw, { once: true });
  batch.unwatch = () => { for (const signal of signals) signal.removeEventListener('abort', withdraw); };
}

/** A look had these words. They stay for what is said next, no longer than they may wait anyway. */
function keepHeard(s: RuntimeServices, batch: Batch, lines: Batch['lines']): void {
  batch.lines.unshift(...lines.map(line => ({ ...line, heard: true })));
  watch(batch);
  forget(s, batch);
}

/** Each of them goes when its own time is over, also when nobody says anything more. */
function forget(s: RuntimeServices, batch: Batch): void {
  clearTimeout(batch.forget);
  const now = s.clock.now();
  batch.lines = batch.lines.filter(line => !line.heard || line.expires > now);
  const ends = batch.lines.flatMap(line => line.heard ? [line.expires] : []);
  if (!ends.length) return;
  batch.forget = setTimeout(() => forget(s, batch), Math.max(1, Math.min(...ends) - now));
  batch.forget.unref?.();
}

const fresh = (batch: Batch) => batch.lines.filter(line => !line.heard);

/** When the next look beside the regular ones may come. */
function soonest(batch: Batch, now: number): number {
  batch.soon = batch.soon.filter(at => at > now - SOON_IN);
  return Math.max(batch.next - INTERVAL + SOON_GAP, batch.soon.length < SOON_MAX ? 0 : batch.soon[0] + SOON_IN);
}

function schedule(s: RuntimeServices, call: string, batch: Batch): void {
  const lines = fresh(batch);
  if (batch.active || !lines.length) return;
  const now = s.clock.now(), regular = Math.max(WINDOW, batch.next - now);
  const delay = lines.some(line => line.asks) ? Math.min(regular, Math.max(SOON, soonest(batch, now) - now)) : regular;
  if (batch.timer && batch.due <= now + delay) return;
  clearTimeout(batch.timer);
  batch.due = now + delay;
  batch.timer = setTimeout(() => { void flushRoomSpeech(s, call); }, delay);
}

// The roster lists agents first. Rotate each kind independently, giving any
// unused half of the single prompt to the other kind. Keep no roster between turns.
function shortlist(batch: Batch, eligible: Current['roster'], size = SHORTLIST): Current['roster'] {
  if (eligible.length <= size) return eligible;
  const agents = eligible.filter(c => c.kind === 'agent');
  const people = eligible.filter(c => c.kind === 'person');
  const choices: Current['roster'] = [];
  function take(kind: 'agent' | 'person', pool: Current['roster'], slots: number) {
    if (!pool.length) return;
    const start = batch.cursor[kind];
    for (let i = 0; i < slots; i++) choices.push(pool[(start + i) % pool.length]);
    batch.cursor[kind] = (start + slots) % pool.length;
  }
  const humanSlots = Math.min(people.length, Math.max(Math.floor(size / 2), size - agents.length));
  take('person', people, humanSlots);
  take('agent', agents, size - humanSlots);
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
  const said = fresh(batch), began = s.clock.now();
  const extra = batch.next > began; // beside the regular looks
  if (said.length && extra && !(said.some(line => line.asks) && soonest(batch, began) <= began)) return schedule(s, call, batch);
  if (!said.length) return;
  batch.unwatch?.();
  delete batch.unwatch;
  const waiting = batch.lines.splice(0), chat = waiting[0].conversationId;
  const active = batch.active = new AbortController();
  try {
    // First the pages, then a fresh look at everything else: while they answer, the room may change too.
    const lines = await confirmed(waiting);
    if (active.signal.aborted) return;
    const room = currentRoom(s, chat, call);
    if (batch.awaitingHistory || !room?.matching) return;
    const valid = lines.filter(line => line.expires > s.clock.now() && sharing(room, line));
    const latest = valid.filter(line => !line.heard), asks = latest.some(line => line.asks);
    const words = latest.map(line => line.text).join('\n').slice(-1800);
    if (full(batch) && !asks) return;
    if (words.length < (asks ? 4 : 20)) return;
    const ready = canOffer(s, room);
    const eligible = room.roster.filter(c => {
      const k = key(c.kind, c.id);
      // An agent joins a call only on the PC that runs it (call.ring), so one living elsewhere takes no place here.
      return ready(c) && !(c.kind === 'agent' && homeElsewhere(s, c.id)) && !batch.pending.has(k) && (asks || (!batch.seen.has(k) && !batch.retry.has(k)));
    });
    if (!eligible.length) return;
    const first = asks ? named(words, eligible).slice(0, SHORTLIST) : []; // whoever is named is surely on the list
    const choices = [...first, ...shortlist(batch, first.length ? eligible.filter(c => !first.includes(c)) : eligible, SHORTLIST - first.length)];
    const signal = AbortSignal.any([active.signal, ...valid.flatMap(line => line.signal ? [line.signal] : [])]);
    if (extra) batch.soon.push(s.clock.now());
    batch.next = s.clock.now() + INTERVAL;
    const earlier = asks ? valid.filter(line => line.heard).map(line => line.text).join('\n') : '';
    keepHeard(s, batch, valid);
    const allowed = () => {
      const now = currentRoom(s, chat, call);
      return !!now && valid.every(line => sharing(now, line));
    };
    const { ids, topic, asked = false } = await batch.match(s, words, choices, signal, allowed, earlier);
    if (signal.aborted || ids.length > 2 || new Set(ids).size !== ids.length || !ids.every(id => choices.some(c => c.id === id))) return;
    const now = currentRoom(s, chat, call);
    if (!now?.matching || !valid.every(line => sharing(now, line))) return;
    const stillReady = canOffer(s, now), text = reasonFor(topic, asked);
    for (const id of ids) {
      const was = choices.find(c => c.id === id)!;
      const who = now.who(was.kind, id);
      if (!who || who.role !== was.role || who.name !== was.name || !stillReady(who)) continue;
      const k = key(who.kind, id);
      const had = batch.seen.has(k);
      if (!asked && (had || batch.retry.has(k))) continue; // only a wish for them brings a second offer
      if (full(batch) && !had) continue;
      const open = batch.open.get(k);
      if (who.kind === 'agent' && open?.asked && open.until > s.clock.now()) continue; // it has this very wish and is deciding
      if (who.kind === 'agent') reserve(s, batch, chat, call, id, k, text, asked);
      else {
        batch.seen.add(k);
        batch.open.set(k, { until: s.clock.now() + OFFER_LIFE, text, asked });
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
