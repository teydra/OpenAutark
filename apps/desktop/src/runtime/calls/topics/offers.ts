// Short windows of consenting speech, held only until the next decision. Never
// let an old answer address a different meeting, a new audience or a withdrawn speaker.
// Owns: batching and private offers on the holder. Never: transcription or admission.

import type { RoomSpeech } from './speech-line.ts';
import type { RuntimeServices } from '../../contracts.ts';
import { quiet } from '../call-row.ts';
import { offerAgent } from './agent-offer.ts';
import { currentRoom, type Current } from './current.ts';
import { matchRoom } from './match.ts';

const WINDOW = 12_000;
const INTERVAL = 60_000;
const LIFE = 90_000;
const REASON = 'The discussion matches your area of work. Would you like to join?';
interface Batch {
  lines: RoomSpeech[];
  seen: Set<string>;
  until: Map<string, number>;
  next: number;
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
  else batches.get(s)?.set(call, { seen: batch.seen, next: batch.next, lines: [], until: new Map(), match: matchRoom });
  clearTimeout(batch.timer);
  batch.active?.abort();
  batch.lines.length = 0;
  batch.until.clear();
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
  const batch: Batch = rooms.get(room.call) ?? { lines: [], seen: new Set(), until: new Map(), next: 0, match };
  if (batch.active || batch.next > s.clock.now() || batch.seen.size >= 24) return;
  rooms.set(room.call, batch);
  if (!batch.lines.length) batch.match = match;
  batch.lines.push({ ...line, text });
  if (batch.lines.length > 12) batch.lines.shift();
  batch.timer ??= setTimeout(() => { void flushRoomSpeech(s, room.call); }, WINDOW);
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
    const choices = room.roster.filter(c => !room.inside(c.kind, c.id) && !batch.seen.has(key(c.kind, c.id)));
    if (!choices.length) return;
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
      if (batch.seen.has(k)) continue;
      batch.seen.add(k);
      batch.until.set(k, s.clock.now() + LIFE);
      if (who.kind === 'agent' && !offerAgent(s, chat, call, id, REASON)) batch.until.delete(k);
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
  batch?.until.delete(key(kind, id));
  // Anyone who received an offer is already counted. Merely being inside must not fill the limit.
}
