// A call row on its own (call-log.ts keeps the open calls): finding it in its chat, whether its call still runs, writing
// it (saved and announced, so it syncs), which chat row becomes one of its lines – who said it as the transcript names
// them, its capped words – and the record without devices that left it (owner 19.11.2026: several devices of the person
// in one call, CallRecord.joined) with the quiet note of a join or leave. call-log.ts names the exported row functions too, where the rest of the runtime reads them.
// Owns: these functions. Never: keeps state or decides who is in a call.

import { HUMAN_ID, SYSTEM_ID } from '../../shared/ids.ts';
import { heldBy } from './call-attach.ts';
import { grantAudio, pinAudio, settleAudio, soundLeg } from '../../shared/model/call-audio.ts';
import { CALL_LINE_TEXT, callHolder, callMember, callRecord, callState, type CallDevice, type CallJoin, type CallLine, type CallRecord } from '../../shared/model/call.ts';
import type { Message } from '../../shared/model/chat.ts';
import { accountTerms, isOnlyAccountName } from '../../shared/voice/hint.ts';
import type { RuntimeServices } from '../contracts.ts';
import { MessageRepo } from '../chat/message-repo.ts';
import { DevicesRepo } from '../devices/repo.ts';

/** The open call a line goes into: its id, its row (and the row's seq) in its chat, and the device that holds it. */
export interface LineCall { id: string; rowId: string; conversationId: string; seq: number; holder: { device: CallDevice } }

export const quiet = <T>(read: () => T, fallback: T): T => { try { return read(); } catch { return fallback; } };

/** 08.12.2026: a heard line that only spells a login's name ("Muster Lernraum.") – the voice made it up for silence (shared/voice/hint.ts). */
export const onlyAccountName = (s: Pick<RuntimeServices, 'accounts'>, text: string): boolean =>
  isOnlyAccountName(text, accountTerms(quiet(() => s.accounts.list(), [])));

/** The record without the devices `out` (callHolder form) among its joined ones; the same record when none of them is in. */
export function withoutDevices(record: CallRecord, out: readonly string[]): CallRecord {
  const joined = (record.joined ?? []).filter((device) => !out.includes(callHolder(device)));
  if (joined.length === (record.joined ?? []).length) return record;
  const next: CallRecord = { ...record, joined };
  if (!joined.length) delete next.joined;
  return next;
}

/**
 * Meetings 10.12.2026: a join that asks for its person's sound (the explicit handoff). `from`: the leg that had this person's
 * sound when it asked (none: nobody) – the PC holding the row applies it only while that is still so for this person, whatever
 * other people joined or left meanwhile: a repeated note, or one that saw the sound elsewhere than it is now, does nothing.
 */
export interface AudioHandoff { from?: string }

/** The handoff a joining `device` asks for: its person's sound as `record` has it now (only the explicit Join asks, call-attach.ts askedKind). */
export const handoffOf = (record: CallRecord, device: Pick<CallDevice, 'personId'>, asked: boolean): AudioHandoff | undefined =>
  asked && device.personId ? { from: soundLeg(record, device.personId) } : undefined;

/**
 * The row once `device` (named `who` in the row) has taken the call: it holds, the earlier holder stays in as `quiet`, a ring is
 * answered at `answeredAt`, and the holder's person has the sound (a take or an answer brings it).
 */
export function takenRow(s: RuntimeServices, record: CallRecord, device: CallDevice, who: string, quiet: CallJoin | undefined, answeredAt: number | undefined): CallRecord {
  const rest = withoutDevices(record, [who]), pc = thisPc(s);
  const joined = [...(rest.joined ?? []), ...(quiet ? [quiet] : [])];
  const built: CallRecord = heldBy({ ...rest, ...(joined.length ? { joined } : {}), participant: `device:${device.key}`, name: device.name, ...(pc ? { pc } : {}), ...personHere(s), ...(answeredAt !== undefined && record.ring ? { ring: { ...record.ring, answeredAt } } : {}) }, device);
  if (!pc) delete built.pc;
  delete built.holderOut;
  return soundToHolder(built);
}

/** The row with its holder's person's sound on the holder (a take or an answer brings it, so does the holder asking again). */
export const soundToHolder = <T extends CallRecord>(record: T): T => grantAudio(record, callHolder(record));

/** Owner 19.11.2026: a device's join or leave as a quiet note of the call in its chat – a transcript line, and what the holder PC writes into the row. */
export function deviceNote(conversationId: string, callId: string, device: CallJoin, left: boolean, hungUp = false, handoff?: AudioHandoff): Parameters<RuntimeServices['chats']['send']>[0] {
  const text = `${device.name} ${left ? 'left' : 'joined'} the call`;
  return { conversationId, body: text, kind: 'status', silent: true, authorId: SYSTEM_ID, authorKind: 'system', mentions: [], meta: { status: { type: 'note', text, details: { callId, device, ...(left ? { left: true } : {}), ...(hungUp ? { hungUp: true } : {}), ...(handoff ? { handoff } : {}) } } } };
}

/** The join or leave a note tells (written here or synced, so its shape is checked), else undefined. */
export function notedDevice(message: Message): { callId: string; device: CallJoin; left: boolean; hungUp: boolean; handoff?: AudioHandoff } | undefined {
  const details = message.kind === 'status' ? message.meta.status?.details : undefined;
  const device = details?.device as Partial<CallJoin> | undefined;
  if (typeof details?.callId !== 'string' || typeof device?.participant !== 'string' || typeof device.name !== 'string') return undefined;
  const asked = details.handoff as Partial<AudioHandoff> | null | undefined; // the sound is never read from a note's device: the row's holder writes it
  const from = typeof asked?.from === 'string' ? asked.from.slice(0, 200) : undefined;
  return { callId: details.callId, left: details.left === true, hungUp: details.hungUp === true, ...(asked && typeof asked === 'object' ? { handoff: from ? { from } : {} } : {}), device: { participant: device.participant, name: device.name.slice(0, 60), ...(typeof device.pc === 'string' ? { pc: device.pc } : {}), ...(typeof device.person === 'string' && device.person ? { person: device.person.slice(0, 60) } : {}), ...(typeof device.personId === 'string' && device.personId ? { personId: device.personId.slice(0, 80) } : {}) } };
}

/**
 * What a join or leave note does to the row this PC holds: the leg comes or goes (a leaving sound leg's sound moves on in
 * writeCallRow). A note never says who has a sound: this PC, the one writer, gives it – to a person's first leg, or to the leg
 * whose explicit handoff saw this person's sound where it still is. The sound a person's leg had is written down first, so a
 * newcomer never takes it.
 */
export function applyNote(record: CallRecord, noted: { device: CallJoin; left: boolean; handoff?: AudioHandoff }): CallRecord {
  const who = callHolder(noted.device), person = noted.device.personId;
  if (noted.left) return withoutDevices(record, [who]);
  const had = person ? soundLeg(record, person) : undefined;
  const known = callMember(record, who);
  const joined = known ? record : { ...(person ? pinAudio(record, person) : record), joined: [...(record.joined ?? []), noted.device] };
  const asked = person !== undefined && noted.handoff !== undefined && noted.handoff.from === had;
  return asked ? grantAudio(joined, who) : joined;
}

/** A line a live voice heard from the other side of a call (the caller, another app's audio), stored as a system row (live/voice-events.ts). */
export function otherSide(meta: Message['meta']): { source: string; name: string } | undefined {
  const call = meta.call;
  return call && /^(caller|app):/.test(call.participant ?? '') ? { source: call.participant, name: call.name } : undefined;
}

/** Who said a line, as the transcript names them. */
function speaker(s: RuntimeServices, call: LineCall, message: Message): Pick<CallLine, 'from' | 'name'> {
  const other = otherSide(message.meta);
  if (message.authorKind === 'system' && other) return { from: other.source, name: other.name };
  if (message.authorKind === 'agent') return { from: `agent:${message.authorId}`, name: quiet(() => s.org.get(message.authorId)?.name, undefined) ?? 'Agent' };
  if (message.authorId === HUMAN_ID) {
    const said = message.meta.call?.participant;
    return { from: said ?? `device:${call.holder.device.key}`, name: quiet(() => s.settings.get().profile?.name?.trim(), undefined) || 'You' };
  }
  return { from: `${message.authorKind}:${message.authorId}`, name: quiet(() => s.people?.get(message.authorId)?.name, undefined) ?? message.authorId };
}

/** A row's words as its call line keeps them (a status row: its line), capped; undefined when it says nothing. */
export function lineText(message: Message): string | undefined {
  const clean = (message.kind === 'status' ? message.meta.status?.text : message.body)?.trim();
  return clean && clean.length > CALL_LINE_TEXT ? `${clean.slice(0, CALL_LINE_TEXT - 1)}…` : clean || undefined;
}

/**
 * The line a chat row adds to an open call, or undefined. 3.1.91: only a row marked with this call is its line (callLine);
 * a line typed in the chat while the call runs stays the chat's – shown, counted, previewed.
 */
export function lineOf(s: RuntimeServices, call: LineCall, message: Message): CallLine | undefined {
  if (message.conversationId !== call.conversationId || message.id === call.rowId || message.state !== 'final' || message.seq <= call.seq) return undefined;
  const marked = message.meta.call?.id === call.id || message.meta.status?.details?.callId === call.id;
  const text = marked && (message.kind === 'status' || message.kind === 'text') ? lineText(message) : undefined;
  return text ? { at: message.createdAt, ...speaker(s, call, message), text, messageId: message.id } : undefined;
}

/** How a call row names a device of this PC (CallRecord.joined). */
export function deviceEntry(s: RuntimeServices, device: CallDevice): CallJoin {
  const pc = thisPc(s);
  return { participant: `device:${device.key}`, name: device.name, ...(pc ? { pc } : {}), ...personHere(s), ...(device.personId ? { personId: device.personId } : {}) };
}

/** Team-Call: the person on this PC's devices as a call names them (its profile name; none without one). */
export const personHere = (s: RuntimeServices): { person?: string } => { const name = quiet(() => s.settings.get().profile?.name?.trim().slice(0, 60), undefined); return name ? { person: name } : {}; };

/**
 * The person who owns this PC – the one on its window and on every device paired to it – as an id that holds on every PC
 * of the company: their user number (runtime/numbers), else this PC alone (no company: only its own legs match). A call
 * leg's CallDevice.personId; never a name or a device label.
 */
export function ownerPersonId(s: Pick<RuntimeServices, 'db'>): string {
  const self = quiet(() => new DevicesRepo(s.db).self(), undefined);
  return self ? personOfPc(self) : 'pc:here';
}

/**
 * The one rule for a PC's person id, on the PC itself (ownerPersonId) and on every PC that hears of it (call-peer.ts: the
 * note's leg is named by the linked PC's own record, never by the note): its user number, else the PC alone.
 */
export const personOfPc = (pc: { id: string; user?: number }): string => (pc.user !== undefined ? `user:${pc.user}` : `pc:${pc.id}`);

/** This PC's device id (CallRecord.pc), undefined without a device record. */
export const thisPc = (s: Pick<RuntimeServices, 'db'>) => quiet(() => new DevicesRepo(s.db).self()?.id, undefined);

/** B-081: the call row of `callId` in a chat (its id), else undefined. */
export function callRowId(s: Pick<RuntimeServices, 'db'>, conversationId: string, callId: string): string | undefined {
  return quiet(() => s.db.get<{ id: string }>(`SELECT id FROM messages WHERE conversation_id = ? AND kind = 'status' AND json_extract(meta, '$.call.id') = ? LIMIT 1`, [conversationId, callId])?.id, undefined);
}

/**
 * KI-Runde 17.11.2026 (decision 8.3): whether that call is still running – a ring nobody took yet counts, an ended call
 * does not. Read from the call's own row, so it holds on every PC. Unknown call: false.
 */
export function callRunning(s: Pick<RuntimeServices, 'db' | 'chats' | 'clock'>, conversationId: string, callId: string): boolean {
  return callStartedAt(s, conversationId, callId) !== undefined;
}

/** When that call started, while it runs (callRunning's rule); undefined for an ended or unknown call. */
export function callStartedAt(s: Pick<RuntimeServices, 'db' | 'chats' | 'clock'>, conversationId: string, callId: string): number | undefined {
  const rowId = callRowId(s, conversationId, callId);
  const row = rowId ? quiet(() => s.chats.message(rowId), undefined) : undefined;
  const record = row ? callRecord(row) : undefined;
  if (!record) return undefined;
  const state = callState(record, quiet(() => s.clock.now(), Date.now()));
  return state === 'running' || state === 'ringing' ? record.startedAt : undefined;
}

/** Changes a call row's record; the row is saved and announced (it syncs) when it changed. False without such a row. */
export function writeCallRow(s: RuntimeServices, rowId: string, change: (record: CallRecord) => CallRecord): boolean {
  try {
    const row = s.chats.message(rowId);
    const record = row ? callRecord(row) : undefined;
    if (!row || !record) return false;
    const next = settleAudio(record, change(record)); // a sound whose leg left moves on, and the audio epoch moves with who has one
    if (next === record) return true;
    const updated: Message = { ...row, meta: { ...row.meta, call: next } };
    new MessageRepo(s.db).update(updated);
    s.bus.emit('message.updated', updated);
    return true;
  } catch (error) {
    s.log.warn('call row not written', { rowId, error: String(error) });
    return false;
  }
}

/** The call rows of a chat whose lines name a message (its id in quotes). */
const LISTING = `SELECT id FROM messages WHERE conversation_id = ? AND kind = 'status' AND instr(meta, ?) > 0`;

/** A row was edited (`message`) or deleted: its line follows in every call row of this PC that names it – open or ended – with the new text, or out. */
export function followLines(s: RuntimeServices, conversationId: string, messageId: string, message?: Message): void {
  const rows = quiet(() => s.db.all<{ id: string }>(LISTING, [conversationId, JSON.stringify(messageId)]), []);
  if (!rows.length) return;
  const pc = thisPc(s);
  const text = message ? lineText(message) : undefined;
  for (const { id } of rows) {
    writeCallRow(s, id, (record) => {
      const at = record.pc === pc ? record.lines.findIndex((line) => line.messageId === messageId) : -1;
      if (at < 0 || record.lines[at].text === text) return record;
      return { ...record, lines: text ? record.lines.map((line, index) => (index === at ? { ...line, text } : line)) : record.lines.filter((_, index) => index !== at) };
    });
  }
}
