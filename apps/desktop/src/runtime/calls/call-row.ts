// A call row on its own: finding it in its chat, whether its call still runs, writing it (saved and announced, so it syncs),
// which chat row becomes one of its lines, and the record without devices that left it, with the quiet note of a join or leave.
// Owns: these functions. Never: keeps state or decides who is in a call.

import { HUMAN_ID, SYSTEM_ID } from '../../shared/ids.ts';
import type { Member, OpenCall } from './call-members.ts';
import { syncedId } from '../numbers/index.ts';
import { heldBy } from './call-attach.ts';
import { grantAudio, pinAudio, settleAudio, soundLeg } from '../../shared/model/call-audio.ts';
import { AUDIO_PORT_LEG, CALL_LINES, CALL_LINE_TEXT, callDevices, callHolder, callMember, callRecord, callState, isNobodysKey, isOutsideLeg, type CallDevice, type CallJoin, type CallLine, type CallRecord, type CallRecording } from '../../shared/model/call.ts';
import { pictureAgent } from '../../shared/model/picture-leg.ts';
import type { Message } from '../../shared/model/chat.ts';
import { externalMemberLabel } from '../../shared/model/external-contacts.ts';
import { samePhone } from '../../shared/model/same-phone.ts';
import { accountTerms, fillTerms, isOnlyAccountName, withoutAccountFill } from '../../shared/voice/hint.ts';
import type { RuntimeServices } from '../contracts.ts';
import { hungUp, isOver, stayed, stayIn } from './stay.ts';
import { MessageRepo } from '../chat/message-repo.ts';
import { DevicesRepo } from '../devices/repo.ts';

/** Create the row here. Without a local device this PC writes for a linked member: the holder is out from the
 * first write, so no local person or microphone is announced. Every real leg, including a later local one, joins.
 * `agents`: who is in it from the first moment (live/still-talking.ts). */
export function startRow(s: RuntimeServices, conversationId: string, member: (id: string, device: CallDevice, signal?: AbortSignal) => Member, local?: CallDevice, signal?: AbortSignal, agents?: readonly string[]): OpenCall {
  const device = local ?? { key: 'meeting', name: 'Meeting' };
  const now = s.clock.now(), id = syncedId(s.db, 'call', now), text = local ? `Call from ${local.name}` : 'Meeting started';
  const pc = thisPc(s);
  const leg = { participant: `device:${device.key}`, name: device.name, ...(pc ? { pc } : {}) };
  const record: CallRecord = {
    id, ...leg, startedAt: now, lines: [],
    ...(local ? personHere(s) : { holderOut: true as const }),
    ...(agents?.length ? { agents: [...agents] } : {}),
    ...(local?.personId ? { personId: local.personId } : {}),
    ...(local?.signs ? { signs: callHolder(leg) } : {}),
    ...(local?.stay ? { stays: { [callHolder(leg)]: local.stay } } : {}),
  };
  const row = s.chats.send({ conversationId, body: text, kind: 'status', silent: true, authorId: SYSTEM_ID, authorKind: 'system', mentions: [], meta: { status: { type: 'note', text }, call: record } });
  return { id, rowId: row.id, conversationId, seq: row.seq, holder: member(id, device, signal), joined: [] };
}

/** The open call a line goes into: its id, its row (and the row's seq) in its chat, and the device that holds it. */
export interface LineCall { id: string; rowId: string; conversationId: string; seq: number; holder: { device: CallDevice } }

export const quiet = <T>(read: () => T, fallback: T): T => { try { return read(); } catch { return fallback; } };

/** A heard line that only spells a login's name – the voice made it up for silence. */
export const onlyAccountName = (s: Pick<RuntimeServices, 'accounts'>, text: string): boolean =>
  isOnlyAccountName(text, accountTerms(quiet(() => s.accounts.list(), [])));

/** A heard line's words without the login's name the voice made up for a pause; undefined: it was nothing else. */
export const heardWords = (s: Pick<RuntimeServices, 'accounts'>, text: string): string | undefined => {
  const accounts = quiet(() => s.accounts.list(), []);
  if (isOnlyAccountName(text, accountTerms(accounts))) return undefined;
  return withoutAccountFill(text, fillTerms(accounts)) || undefined;
};

/** The devices row (chat send's readOn) of a call leg here, `<pc>/device:<key>`: this PC for 'pc', the paired device's own id; none for another PC's, a program's or an agent's leg. */
export function legDevice(s: Pick<RuntimeServices, 'db'>, leg: string): string | undefined {
  const [, pc, key] = /^(?:([^/]*)\/)?device:(.+)$/.exec(leg) ?? [];
  if (!key) return undefined;
  return quiet(() => {
    const devices = new DevicesRepo(s.db), self = devices.self();
    if (pc && pc !== self?.id) return undefined;
    return (key === 'pc' ? self : devices.get(key))?.id;
  }, undefined);
}

/** The record without the devices `out` (callHolder form) among its joined ones, and without a recording of theirs; the same record when none of them is in. */
export function withoutDevices(before: CallRecord, out: readonly string[]): CallRecord {
  const record = before.recording && out.includes(before.recording.by) ? withoutRecording(before) : before;
  const joined = (record.joined ?? []).filter((device) => !out.includes(callHolder(device)));
  if (joined.length === (record.joined ?? []).length) return record;
  const next: CallRecord = out.reduce((row, who) => stayed(row, who, undefined), { ...record, joined });
  if (!joined.length) delete next.joined;
  return next;
}

/** The record without its recording sign. */
export function withoutRecording(record: CallRecord): CallRecord {
  const next = { ...record };
  delete next.recording;
  return next;
}

/**
 * Who in the call could not see that it is recorded, else undefined; while there is one, nothing is recorded. First the seat in a
 * Teams, Meet or Zoom meeting (isOutsideLeg: the people there are not reliably told), then a device whose app did not say that it
 * draws the sign. The holder counts also when it is out: its PC writes the sign. Agents see no screen, and the Audio Port is a
 * program whose sound is in no recording.
 */
export function unseen(record: CallRecord): CallJoin | undefined {
  const legs = callDevices({ ...record, holderOut: undefined });
  return legs.find(isOutsideLeg) ?? legs.find((leg) => !leg.signs && !leg.participant.startsWith('agent:') && leg.participant !== `device:${AUDIO_PORT_LEG}`);
}

/** The row with what the app of the device `who` says now about the sign: a member who updated comes back to a leg that still stands. */
export function signsAs(record: CallRecord, who: string, signs: true | undefined): CallRecord {
  if (callHolder(record) === who) return (record.signs === who) === Boolean(signs) ? record : holderSigns({ ...record }, signs);
  if (!record.joined?.some((leg) => callHolder(leg) === who && leg.signs !== signs)) return record;
  const told = (leg: CallJoin): CallJoin => { const next = { ...leg, signs }; if (!signs) delete next.signs; return next; };
  return { ...record, joined: record.joined.map((leg) => (callHolder(leg) === who ? told(leg) : leg)) };
}

/** The row does not say yet that `device`, joined beside the holder, draws the sign. A holder PC with an older app would never write it, so it is not told again and again. */
export const unsigned = (record: CallRecord | undefined, device: CallJoin): boolean => device.signs === true && record !== undefined && record.signs === callHolder(record)
  && record.joined?.some((leg) => callHolder(leg) === callHolder(device) && !leg.signs) === true;

/** Writes into `built` whether its holder's app draws the sign. */
export function holderSigns(built: CallRecord, signs: true | undefined): CallRecord {
  if (signs) built.signs = callHolder(built); else delete built.signs;
  return built;
}

/** What a device tells about its recording of the call: it starts at `startedAt`, or the one with this id is over. */
export interface RecordingNote { id: string; startedAt?: number }

/** A device's recording start or stop as a quiet note in the call's chat: the holder PC writes the sign into the row, and the call's lines say it. */
export function recordingNote(conversationId: string, callId: string, device: CallJoin, recording: RecordingNote): Parameters<RuntimeServices['chats']['send']>[0] {
  const note = deviceNote(conversationId, callId, device, false), who = device.person || device.name;
  const text = recording.startedAt !== undefined ? `${who} is recording the meeting` : `${who} stopped recording`;
  return { ...note, body: text, meta: { status: { type: 'note', text, details: { callId, device, recording } } } };
}

/** The recording part of a note's details (synced, so its shape is checked), else undefined. */
export function notedRecording(value: unknown): RecordingNote | undefined {
  const told = value as Partial<RecordingNote> | null | undefined;
  if (!told || typeof told !== 'object' || typeof told.id !== 'string' || !told.id) return undefined;
  return { id: told.id.slice(0, 80), ...(typeof told.startedAt === 'number' && Number.isFinite(told.startedAt) ? { startedAt: told.startedAt } : {}) };
}

/** The row with a device's recording start or stop: only a device in the call records, one at a time, only while everyone can see it, and only the same recording ends it. */
function recordingNoted(record: CallRecord, device: CallJoin, told: RecordingNote): CallRecord {
  const by = callHolder(device);
  if (told.startedAt === undefined) return record.recording?.id === told.id && record.recording.by === by ? withoutRecording(record) : record;
  const recording: CallRecording = { id: told.id, by, name: device.person || device.name, startedAt: told.startedAt };
  return record.recording || !callMember(record, by) || unseen(record) ? record : { ...record, recording };
}

/**
 * A join that asks for its person's sound (explicit handoff). `from`: the leg that had the sound when it asked (none: nobody) –
 * the holding PC applies it only while that is still so; a repeated or stale note does nothing. Of two that crossed, the later press counts (heard-notes.ts pressed).
 */
export interface AudioHandoff { from?: string }

/** The handoff a joining `device` asks for (only the explicit Join asks). */
export const handoffOf = (record: CallRecord, device: Pick<CallDevice, 'personId'>, asked: boolean): AudioHandoff | undefined =>
  asked && device.personId ? { from: soundLeg(record, device.personId) } : undefined;

/** The row once `device` (named `who`) has taken the call: it holds, the earlier holder stays in as `quiet`, a ring is answered at `answeredAt`. */
export function takenRow(s: RuntimeServices, record: CallRecord, device: CallDevice, who: string, quiet: CallJoin | undefined, answeredAt: number | undefined): CallRecord {
  const rest = withoutDevices(record, [who]), pc = thisPc(s), had = callHolder(record);
  const joined = [...(rest.joined ?? []).map((leg) => (quiet?.quiet && alsoHad(leg, record.personId, had) ? { ...leg, quiet: true as const } : leg)), ...(quiet ? [quiet] : [])];
  const built: CallRecord = heldBy({ ...rest, ...(joined.length ? { joined } : {}), participant: `device:${device.key}`, name: device.name, ...(pc ? { pc } : {}), ...personHere(s), ...(answeredAt !== undefined && record.ring ? { ring: { ...record.ring, answeredAt } } : {}) }, device);
  if (!pc) delete built.pc;
  delete built.holderOut;
  return soundToHolder(stayed(holderSigns(built, device.signs), who, device.stay));
}

/** The row with its holder's person's sound on the holder. */
export const soundToHolder = <T extends CallRecord>(record: T): T => grantAudio(record, callHolder(record));

/** A device's join or leave as a quiet note in the call's chat; the holder PC writes it into the row. Nobody joins or leaves with an agent's picture: that note reads `says`, or in general what the agent shows. `dropped`: for the PC with the leg, which takes it out itself (phone-legs.ts dropElsewhere); it changes no row. */
export function deviceNote(conversationId: string, callId: string, device: CallJoin, left: boolean, hungUp = false, handoff?: AudioHandoff, says?: string, dropped = false): Parameters<RuntimeServices['chats']['send']>[0] {
  const text = says ?? (pictureAgent(device) ? `${device.name} ${left ? 'shows its look again' : 'shows something'}.` : `${device.name} ${left ? 'left' : 'joined'} the call`);
  return { conversationId, body: text, kind: 'status', silent: true, authorId: SYSTEM_ID, authorKind: 'system', mentions: [], meta: { status: { type: 'note', text, details: { callId, device, ...(left ? { left: true } : {}), ...(hungUp ? { hungUp: true } : {}), ...(dropped ? { dropped: true } : {}), ...(handoff ? { handoff } : {}) } } } };
}

/** The join or leave a note tells (written here or synced, so its shape is checked), else undefined. */
export function notedDevice(message: Message): { callId: string; device: CallJoin; left: boolean; hungUp: boolean; dropped?: true; handoff?: AudioHandoff; recording?: RecordingNote } | undefined {
  const details = message.kind === 'status' ? message.meta.status?.details : undefined;
  const device = details?.device as Partial<CallJoin> | undefined;
  if (typeof details?.callId !== 'string' || typeof device?.participant !== 'string' || typeof device.name !== 'string') return undefined;
  const asked = details.handoff as Partial<AudioHandoff> | null | undefined; // the sound is never read from a note's device: the row's holder writes it
  const from = typeof asked?.from === 'string' ? asked.from.slice(0, 200) : undefined;
  const recording = notedRecording(details.recording), stay = stayIn(device.stay), gone = details.left === true && stay.stay !== undefined, next = gone ? stayIn(device.next).stay : undefined;
  const along = gone && Array.isArray(device.along) ? device.along.slice(0, 20).flatMap((one) => stayIn(one).stay ?? []) : [];
  return { callId: details.callId, left: details.left === true, hungUp: details.hungUp === true, ...(details.left === true && details.dropped === true ? { dropped: true as const } : {}), ...(asked && typeof asked === 'object' ? { handoff: from ? { from } : {} } : {}), ...(recording ? { recording } : {}), device: { participant: device.participant, name: device.name.slice(0, 60), ...(typeof device.pc === 'string' ? { pc: device.pc } : {}), ...(typeof device.person === 'string' && device.person ? { person: device.person.slice(0, 60) } : {}), ...(typeof device.personId === 'string' && device.personId ? { personId: device.personId.slice(0, 80) } : {}), ...(device.signs === true ? { signs: true } : {}), ...stay, ...(next ? { next } : {}), ...(along.length ? { along } : {}) } };
}

/**
 * What a join or leave note does to the row this PC holds. A note never says who has a sound: this PC, the one writer, gives it
 * to a person's first leg or to the leg whose handoff saw the sound where it still is. The existing sound is pinned first, so a newcomer never takes it.
 * A newcomer who could not see it ends a recording that runs. `also`: further legs that leave with this one (phone-legs.ts).
 */
export function applyNote(record: CallRecord, noted: { device: CallJoin; left: boolean; handoff?: AudioHandoff; recording?: RecordingNote }, also: readonly CallJoin[] = []): CallRecord {
  if (noted.recording) return recordingNoted(record, noted.device, noted.recording);
  const who = callHolder(noted.device), person = noted.device.personId;
  const { stay, next: _next, ...device } = noted.device; // where it goes on is the note's word (heard-notes.ts row), never the row's
  if (noted.left && stay) { const told = hungUp(record, [device, ...also], stay); return withoutDevices(told.record, told.out.map(callHolder)); }
  if (noted.left) return withoutDevices(record, [who, ...also.map(callHolder)]);
  if (isOver(record, stay)) return record; // it hung up before its join came here
  const had = person ? soundLeg(record, person) : undefined;
  const known = callMember(record, who);
  const all = stayed(known ? signsAs(record, who, device.signs) : { ...(person ? pinAudio(record, person) : record), joined: [...(record.joined ?? []), device] }, who, stay);
  const joined = all.recording && unseen(all) ? withoutRecording(all) : all;
  const asked = person !== undefined && noted.handoff !== undefined && noted.handoff.from === had;
  return asked ? handedOver(joined, person, who, had) : joined;
}

/** The leg of `person` is the device that `had` the sound (callHolder form), also where the call names one phone on two PCs: its page may sit at either (7.1.19). */
const alsoHad = (leg: CallJoin, person: string | undefined, had: string): boolean =>
  callHolder(leg) === had || (leg.personId === person && samePhone(leg, { participant: had.slice(had.indexOf('/') + 1) }));

/** The row with the person's sound handed to `who`. The device beside the holder that `had` it is `quiet` from now on, with every leg of it: its page goes quiet (conversation-parts.ts outOf) – one that only lost its connection never is. */
function handedOver(row: CallRecord, person: string, who: string, had: string | undefined): CallRecord {
  const joined = row.joined?.map((leg) => {
    const { quiet: _quiet, ...plain } = leg;
    return callHolder(leg) === who ? plain : had !== undefined && alsoHad(leg, person, had) ? { ...plain, quiet: true as const } : leg;
  });
  return grantAudio(joined ? { ...row, joined } : row, who);
}

/** A line a live voice heard from the other side of a call (the caller, another app's audio), stored as a system row. */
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
  return { from: `${message.authorKind}:${message.authorId}`, name: quiet(() => s.people?.get(message.authorId)?.name, undefined) ?? externalMemberLabel(message.authorId) ?? message.authorId };
}

/** A row's words as its call line keeps them (a status row: its line), capped; undefined when it says nothing. */
export function lineText(message: Message): string | undefined {
  const clean = (message.kind === 'status' ? message.meta.status?.text : message.body)?.trim();
  return clean && clean.length > CALL_LINE_TEXT ? `${clean.slice(0, CALL_LINE_TEXT - 1)}…` : clean || undefined;
}

/** The line a chat row adds to an open call, or undefined. Only a row marked with this call is its line; chat lines typed meanwhile stay the chat's. */
export function lineOf(s: RuntimeServices, call: LineCall, message: Message): CallLine | undefined {
  if (message.conversationId !== call.conversationId || message.id === call.rowId || message.state !== 'final' || message.seq <= call.seq) return undefined;
  const marked = message.meta.call?.id === call.id || message.meta.status?.details?.callId === call.id;
  const text = marked && (message.kind === 'status' || message.kind === 'text') ? lineText(message) : undefined;
  return text ? { at: message.createdAt, ...speaker(s, call, message), text, messageId: message.id } : undefined;
}

/** The row with a heard line: a new one at the end (the newest CALL_LINES); one that grew in place (live/utterance.ts, 7-1.4) keeps its place with its new words. */
export function withLine(record: CallRecord, line: CallLine): CallRecord {
  const had = record.lines.find((entry) => entry.messageId === line.messageId);
  if (!had) return { ...record, lines: [...record.lines, line].slice(-CALL_LINES) };
  return had.text === line.text ? record : { ...record, lines: record.lines.map((entry) => (entry === had ? { ...entry, text: line.text } : entry)) };
}
/** The person on this PC's devices as a call names them (profile name; none without one). */
export const personHere = (s: RuntimeServices): { person?: string } => { const name = quiet(() => s.settings.get().profile?.name?.trim().slice(0, 60), undefined); return name ? { person: name } : {}; };

/** How the call row names a device of this PC (CallRecord.joined). */
export function joinOf(s: RuntimeServices, device: CallDevice): CallJoin {
  const pc = thisPc(s);
  return { participant: `device:${device.key}`, name: device.name, ...(pc ? { pc } : {}), ...(isNobodysKey(device.key) ? { person: device.name } : personHere(s)), ...(device.personId ? { personId: device.personId } : {}), ...(device.signs ? { signs: true } : {}), ...(device.stay ? { stay: device.stay } : {}) };
}

/** The person who owns this PC as an id that holds on every PC of the company: their user number, else this PC alone. Never a name or device label. */
export function ownerPersonId(s: Pick<RuntimeServices, 'db'>): string {
  const self = quiet(() => new DevicesRepo(s.db).self(), undefined);
  return self ? personOfPc(self) : 'pc:here';
}

/** The one rule for a PC's person id (also on PCs that hear of it: the leg is named by the linked PC's own record, never by the note). */
export const personOfPc = (pc: { id: string; user?: number }): string => (pc.user !== undefined ? `user:${pc.user}` : `pc:${pc.id}`);

/** The user number in such an id; undefined for a PC without one and for a leg that proved nobody. */
export const userOfPerson = (personId: string | undefined): number | undefined => { const n = /^user:(\d+)$/.exec(personId ?? '')?.[1]; return n === undefined ? undefined : Number(n); };

/** This PC's device id (CallRecord.pc), undefined without a device record. */
export const thisPc = (s: Pick<RuntimeServices, 'db'>) => quiet(() => new DevicesRepo(s.db).self()?.id, undefined);

/** The id of the call row of `callId` in a chat, else undefined. */
export function callRowId(s: Pick<RuntimeServices, 'db'>, conversationId: string, callId: string): string | undefined {
  return quiet(() => s.db.get<{ id: string }>(`SELECT id FROM messages WHERE conversation_id = ? AND kind = 'status' AND json_extract(meta, '$.call.id') = ? LIMIT 1`, [conversationId, callId])?.id, undefined);
}

/** The record of `callId` as its row in the chat holds it now, else undefined. */
export function callRecordOf(s: Pick<RuntimeServices, 'db' | 'chats'>, conversationId: string, callId: string): CallRecord | undefined {
  const rowId = callRowId(s, conversationId, callId);
  const row = rowId ? quiet(() => s.chats.message(rowId), undefined) : undefined;
  return row ? callRecord(row) : undefined;
}

/** Whether that call is still running – a ring nobody took yet counts, an ended call does not. Read from the call's own row, so it holds on every PC. */
export function callRunning(s: Pick<RuntimeServices, 'db' | 'chats' | 'clock'>, conversationId: string, callId: string): boolean {
  return callStartedAt(s, conversationId, callId) !== undefined;
}

/** When that call started, while it runs (callRunning's rule); undefined for an ended or unknown call. */
export function callStartedAt(s: Pick<RuntimeServices, 'db' | 'chats' | 'clock'>, conversationId: string, callId: string): number | undefined {
  const record = callRecordOf(s, conversationId, callId);
  if (!record) return undefined;
  const state = callState(record, quiet(() => s.clock.now(), Date.now()));
  return state === 'running' || state === 'ringing' ? record.startedAt : undefined;
}

/** A ring nobody answered, declined or ended yet. Once a call is answered, such a row is an old copy of it: an answer is never taken back. */
export const unanswered = (record: CallRecord): boolean => record.ring !== undefined && record.ring.answeredAt === undefined && !record.ring.declined && record.endedAt === undefined;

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

/** The status rows of a chat that name an id (in quotes): a message in a call row's lines, the call of a note. */
const LISTING = `SELECT id FROM messages WHERE conversation_id = ? AND kind = 'status' AND instr(meta, ?) > 0`;

/** The join, leave and recording notes of a call that the chat holds; the word that a start failed (`dropped`) is none of them. */
export function callNotes(s: RuntimeServices, conversationId: string, callId: string): Message[] {
  return quiet(() => s.db.all<{ id: string }>(LISTING, [conversationId, JSON.stringify(callId)]), []).flatMap(({ id }) => {
    const message = quiet(() => s.chats.message(id), undefined), noted = message && notedDevice(message);
    return noted?.callId === callId && !noted.dropped ? [message!] : [];
  });
}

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
