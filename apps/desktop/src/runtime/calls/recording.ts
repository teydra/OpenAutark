// C38: the recording of a call. Off until a person starts it on a device of theirs that is in the call – this PC's window or,
// since 20.12.2026, a phone of theirs whose page talks to this PC (the recording is made here either way); it runs only while the call's row
// shows the sign (call-row.ts CallRecording) and every app in it draws that sign (unseen), so nobody is ever recorded without
// seeing it. The window sends two things as they happen: the mixed sound (small Opus, appended to one file) and each person's
// turns (shared/voice/turns.ts – who spoke is known from the connection). Both are on the disk the moment they arrive, in
// <data>/recordings/<id>/ with a log of what is known so far, so a crash, a full disk or a closed window costs the last
// moments only – and the message says so. Where the window also sends each speaker's own sound, that goes into a file each for
// a podcast; such a file may be cut or lost, and never costs the mix or the transcript. The turns are heard one after another while the meeting runs (voice/hear-file.ts:
// the person's own choice of model); beside that a model that hears writes each turn's better words (2.1.114, voice/retake.ts),
// which take the plain ones' place until the message is written.
// At the end one quiet line of the person who recorded goes into the call's chat, with the sound and the transcript attached
// and the summary added when it is written (recording-summary.ts). Everything that reads it – people, agents, a later delete – follows that chat's
// rights; the transcript is also what an agent gets when it opens the sound. Both also get the media tags and a copy in the
// workspace's media folder (recording-media.ts, owner 20.12.2026), a step of its own in the log: a crash right after the
// message still gets them. Then the folder goes. A step that fails is tried once more a minute later; what that, a stop or a
// crash left here is finished at the next start (finishLeftOver).
// Owns: that folder, the order of these steps and the message. Never: the log's lines (recording-log.ts), the microphone, the sign's rules, who may read a chat.

import { appendFile, mkdir, readdir, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { WorkforceError } from '../../shared/errors.ts';
import { HUMAN_ID, newId } from '../../shared/ids.ts';
import { isOutsideLeg, type CallDevice } from '../../shared/model/call.ts';
import { pcm16Wav } from '../../shared/voice/wav.ts';
import { messageIdFor } from '../chat/message-repo.ts';
import { queueReclaim } from '../chat/reclaim.ts';
import type { RuntimeServices } from '../contracts.ts';
import type { ChatOpener } from '../decision/engine-runner.ts';
import { reclaimerOf } from '../files/cleanup.ts';
import type { Timers } from '../flow/timers.ts';
import { HEAR_TRIES, hearAgainIn, mayPass } from '../voice/hear-file.ts';
import { awaitRetakes, retakeOf } from '../voice/retake.ts';
import type { CallLog } from './call-log.ts';
import { unseen } from './call-row.ts';
import { append, blank, load, SOUND, type Count, type Line, type Recording, type Start, type Turn } from './recording-log.ts';
import { keepRecording } from './recording-media.ts';
import { recordingMessage, sentRecording } from './recording-message.ts';
import { saidIn } from './recording-said.ts';
import { summarise, type Said } from './recording-summary.ts';
import { SOUND_MAX, writeTrack } from './recording-tracks.ts';
import { BROKE_OFF, ended, mustShow, plain, whose, type Why } from './recording-text.ts';
import { flat } from './voice-text.ts';

/** No recording starts, and a running one ends, with less free than this: what is there can still be stored and sent. */
export const ROOM_MIN = 300 * 1024 * 1024;
/** So often the sound is on the disk again while it is brought into the chat: its copy, the file store's and the media folder's. */
const COPIES = 3;
/** The window sends every few seconds; after this long without anything it is gone. */
export const QUIET_END_MS = 20_000;
const SIGN_WAIT_MS = 10_000;
const SIGN_LOOK_MS = 100;
/** So many turns lost one after another: nothing here can hear, so the rest is not tried. */
const DEAF_AFTER = 3;
/** A turn of fewer words is not heard once more (better). */
const BETTER_WORDS = 4;
/** What kept a recording out of its chat, such as a file in use, may be gone after this long: then it is tried once more. */
const AGAIN_MS = 60_000;
/** A recording that could not be brought into its chat in so many runs of the app is left where it is, sound and all. */
const FINISH_TRIES = 5;
const RATE = 16_000;

export interface RecordingPart { turn: number; name: string; at: number; data: Uint8Array; done: boolean }

export interface RecordingsOptions {
  services: () => RuntimeServices;
  log: Pick<CallLog, 'record' | 'live' | 'tellRecording'>;
  timers: Timers;
  open: ChatOpener;
  /** Free bytes on the disk of a folder, undefined when unknown. */
  free(dir: string): Promise<number | undefined>;
}

export class Recordings {
  private readonly options: RecordingsOptions;
  private readonly all = new Map<string, Recording>();
  private readonly waits = new Map<unknown, () => void>();
  /** The waits before a second try (complete): only the stop of the runtime ends them early. */
  private readonly pauses = new Map<unknown, () => void>();
  /** Recordings on their way from the end to the chat. */
  private readonly ending = new Set<Promise<void>>();
  // Ending a meeting still finishes its last turn. Only closing the recorder stops all its hearings.
  private readonly hearing = new AbortController();
  private get stopped(): boolean { return this.hearing.signal.aborted; }

  constructor(options: RecordingsOptions) { this.options = options; }

  private get s(): RuntimeServices { return this.options.services(); }
  private get root(): string { return path.join(this.s.paths.data, 'recordings'); }

  /** One is being recorded, or on its way to the chat. */
  get busy(): boolean { return this.all.size > 0 || this.ending.size > 0; }

  /** Starts recording a call this PC is in; answers once the sign stands in the call, so everyone sees it first. */
  async start(conversationId: string, callId: string, device: CallDevice, wish?: string): Promise<{ id: string; tracks: true }> {
    const { log } = this.options;
    const record = log.record(conversationId, callId);
    if (!record || record.endedAt !== undefined) throw new WorkforceError('not_found', 'This call is not running.');
    if (!log.live(conversationId, callId, device.key)) throw new WorkforceError('conflict', 'Join the call first; then you can record it.');
    if (record.recording) throw new WorkforceError('conflict', `${record.recording.name} is already recording.`);
    mustShow(record);
    const chat = this.s.chats.get(conversationId);
    const chatRef = chat?.chatRef;
    const check = () => {
      if (!chatRef || this.s.chats.get(conversationId)?.chatRef !== chatRef) throw new WorkforceError('unavailable', 'Open the meeting again before recording.');
    };
    check();
    const id = newId('rec', this.s.clock.now());
    const dir = path.join(this.root, id);
    await mkdir(dir, { recursive: true });
    try {
      if (await this.full(dir)) throw new WorkforceError('unavailable', 'The disk is almost full, so nothing is recorded. Free some space first.');
      check();
      log.tellRecording(conversationId, callId, device, { id, startedAt: this.s.clock.now() });
      await this.shown(conversationId, callId, id);
      check();
      const start: Start = { id, conversationId, chatRef, callId, device, startedAt: this.s.clock.now(), title: plain(chat?.title ?? '') || 'Meeting', ...(wish?.trim() ? { wish: wish.trim() } : {}) };
      const rec = blank(start, dir);
      await append(rec, { start });
      check();
      this.all.set(id, rec);
      this.watch(rec);
    } catch (error) {
      const room = chatRef && this.address(chatRef);
      if (room && log.record(room, callId)?.recording?.id === id) log.tellRecording(room, callId, device, { id });
      await rm(dir, { recursive: true, force: true });
      throw error;
    }
    this.s.log.info('call recording started', { callId, recording: id });
    return { id, tracks: true };
  }

  /**
   * The next bytes of the mixed sound, or with `track` of one speaker's own file. Each file of its own has its own count,
   * since its pieces go beside the mix's and may overtake them.
   */
  audio(id: string, deviceKey: string, data: Uint8Array, piece?: number, track?: { n: number; name: string; at: number }): Promise<void> {
    const rec = this.running(id, deviceKey);
    if (track) {
      let count = rec.trackPieces.get(track.n);
      if (!count) rec.trackPieces.set(track.n, count = {});
      const to = { services: this.s, full: (dir: string, bytes: number) => this.full(dir, bytes), jot: (one: Recording, line: Line) => this.jot(one, line) };
      return this.write(rec, count, piece, () => writeTrack(to, rec, track, data));
    }
    return this.write(rec, rec, piece, async () => {
      await appendFile(path.join(rec.dir, SOUND), data);
      rec.bytes += data.byteLength;
      rec.lastAt = this.s.clock.now();
    });
  }

  /** The next sound of one person's turn (16 kHz PCM16); its last part sends it to be heard. */
  speech(id: string, deviceKey: string, part: RecordingPart, piece?: number): Promise<void> {
    const rec = this.running(id, deviceKey);
    return this.write(rec, rec, piece, async () => {
      const known = rec.turns.get(part.turn);
      if (known?.done) return;
      if (!known) await append(rec, { turn: part.turn, name: plain(part.name) || 'Someone', at: Math.max(0, part.at) });
      if (part.data.byteLength) await appendFile(this.turnFile(rec, part.turn), part.data);
      if (!part.done) return;
      await append(rec, { done: part.turn });
      this.hearSoon(rec, part.turn);
    });
  }

  /** The person stops it; the message comes when the last turns are heard. */
  async stop(id: string, deviceKey: string, durationMs?: number, short: readonly number[] = []): Promise<void> {
    const rec = this.running(id, deviceKey);
    await rec.writes;
    // Speakers' files of which the window could not send all. One of which nothing came has no name here.
    await Promise.all(short.map((n) => this.jot(rec, rec.tracks.has(n) ? { cutTrack: n, cut: 'link' } : { unsent: true })));
    this.finish(rec, 'stopped', undefined, rec.piece ? durationMs : undefined);
  }

  /** Start-up: what a crash, a power loss or a stop left is finished from what is on the disk. Returns how many. */
  async finishLeftOver(): Promise<number> {
    let names: string[] = [];
    try { names = await readdir(this.root); } catch { return 0; }
    let found = 0;
    for (const name of names) {
      if (this.all.has(name)) continue;
      let rec: Recording | undefined;
      try { rec = await load(path.join(this.root, name)); } catch (error) {
        this.s.log.warn('call recording left in its folder: it cannot be read; the next start tries again', { recording: name, error: String(error) });
        continue;
      }
      if (!rec) { await rm(path.join(this.root, name), { recursive: true, force: true }); continue; } // stopped before its first sound
      if (!rec.posted && rec.failed >= FINISH_TRIES) { this.s.log.warn('call recording left in its folder: it could not be finished', { recording: rec.start.id, folder: rec.dir, tries: rec.failed }); continue; }
      if (!this.room(rec)) {
        this.s.log.warn('call recording left in its folder until the original chat is known', { recording: rec.start.id });
        continue;
      }
      found++;
      this.all.set(rec.start.id, rec);
      for (const turn of rec.turns.values()) if (turn.done && turn.text === undefined && !turn.lost) this.hearSoon(rec, turn.turn);
      if (rec.end) this.toChat(rec);
      else this.finish(rec, 'restart');
    }
    return found;
  }

  /** The runtime stops, or this device was removed from the company: everything stays on the disk for the next start. */
  close(): void {
    this.hearing.abort();
    for (const rec of this.all.values()) this.options.timers.clear(rec.idle);
    this.waitNoMore();
    this.waitNoMore(this.pauses);
  }

  /** Resolves when every recording that has ended is in its chat (tests). */
  async settled(): Promise<void> { while (this.ending.size) await Promise.all(this.ending); }

  private running(id: string, deviceKey: string): Recording {
    const rec = this.all.get(id);
    if (!rec || rec.start.device.key !== deviceKey) throw new WorkforceError('not_found', 'This recording has ended.');
    if (rec.end) throw ended(rec.end);
    return rec;
  }

  private turnFile(rec: Recording, turn: number): string { return path.join(rec.dir, `${turn}.pcm`); }

  /** `bytes`: the sound kept so far; bringing it into the chat and the media folder copies it, so that much room stays free. */
  private async full(dir: string, bytes = 0): Promise<boolean> { const free = await this.options.free(dir); return free !== undefined && free < ROOM_MIN + COPIES * bytes; }

  private wait(ms: number, waits = this.waits): Promise<void> {
    if (this.stopped) return Promise.resolve();
    return new Promise((go) => { const handle = this.options.timers.set(() => { waits.delete(handle); go(); }, ms); waits.set(handle, go); });
  }

  private waitNoMore(waits = this.waits): void {
    for (const [handle, go] of waits) { this.options.timers.clear(handle); go(); }
    waits.clear();
  }

  /** The sign stands in this PC's own copy of the call's row; the PC that holds the call writes it. */
  private async shown(conversationId: string, callId: string, id: string): Promise<void> {
    for (let waited = 0; ; waited += SIGN_LOOK_MS) {
      const record = this.options.log.record(conversationId, callId), recording = record?.recording;
      mustShow(record); // this copy of the row may have been behind
      if (recording?.id === id) return;
      if (recording) throw new WorkforceError('conflict', `${recording.name} is already recording.`);
      if (waited >= SIGN_WAIT_MS || this.stopped) break;
      await this.wait(SIGN_LOOK_MS);
    }
    throw new WorkforceError('unavailable', 'The others could not be shown that you record, so nothing is recorded. The PC that holds this call may be offline or run an older version of the app.');
  }

  /** The number in the log is only a hint. In particular a log from before chat references
   * stays on disk: a matching number alone can no longer say who was in the meeting. */
  private room(rec: Recording): string | undefined {
    return rec.start.chatRef ? this.address(rec.start.chatRef) : undefined;
  }

  private address(chatRef: string): string | undefined {
    return this.s.db.get<{ id: string }>('SELECT id FROM conversations WHERE chat_ref = ?', [chatRef])?.id;
  }

  private watch(rec: Recording): void {
    this.options.timers.clear(rec.idle);
    rec.idle = this.options.timers.set(() => this.finish(rec, 'quiet'), QUIET_END_MS);
  }

  /** One write after the other, only while the sign stands and there is room; a write that fails ends the recording. */
  private write(rec: Recording, count: Count, piece: number | undefined, job: () => Promise<void>): Promise<void> {
    const stopFor = (why: Why, who?: string) => { this.finish(rec, why, who); return ended(rec.end ?? { why, who }); };
    const mine = rec.writes.then(async () => {
      if (rec.end) throw ended(rec.end);
      const room = this.room(rec);
      const record = room ? this.options.log.record(room, rec.start.callId) : undefined;
      const blind = record && record.endedAt === undefined ? unseen(record) : undefined;
      if (blind) throw isOutsideLeg(blind) ? stopFor('outside') : stopFor('unseen', whose(blind));
      if (record?.endedAt !== undefined || record?.recording?.id !== rec.start.id) throw stopFor('left');
      // 7.1.36: an answer can be lost when the phone changes its way to this PC. Check inside the queue:
      // even a repeat that came before the first write finished must wait for it, then do nothing.
      const previous = count.piece;
      if (piece !== undefined && previous !== undefined && piece <= previous) return;
      const expected = previous === 0 ? undefined : (previous ?? 0) + 1;
      if (piece !== expected && !(previous === undefined && piece === undefined)) {
        throw new WorkforceError('conflict', 'The recording pieces came out of order.');
      }
      this.watch(rec);
      if (rec.bytes >= SOUND_MAX) throw stopFor('long');
      if (await this.full(rec.dir, rec.bytes)) throw stopFor('disk');
      try { await job(); count.piece = piece ?? 0; } catch (error) {
        this.s.log.warn('call recording could not be written', { recording: rec.start.id, error: String(error) });
        throw stopFor('disk');
      }
    });
    rec.writes = mine.catch(() => undefined);
    return mine;
  }

  /** As append, for a line that may be missing: the step it names is then done again after a restart. */
  private async jot(rec: Recording, line: Line): Promise<void> {
    try { await append(rec, line); } catch (error) { this.s.log.warn('call recording log not written', { recording: rec.start.id, error: String(error) }); }
  }

  private finish(rec: Recording, why: Why, who?: string, durationMs?: number): void {
    if (rec.end || this.stopped) return;
    this.options.timers.clear(rec.idle);
    // The last pieces can arrive seconds after Stop. The capture's length never includes that wait or exceeds our own clock.
    const now = this.s.clock.now();
    const at = durationMs === undefined ? now : Math.min(now, rec.start.startedAt + Math.max(0, durationMs));
    rec.end = { why, at: why === 'quiet' || why === 'restart' ? rec.lastAt : at, ...(who ? { who } : {}) };
    this.s.log.info('call recording ended', { recording: rec.start.id, why, turns: rec.turns.size, bytes: rec.bytes });
    this.waitNoMore();
    this.toChat(rec);
  }

  private toChat(rec: Recording): void {
    const way = this.complete(rec).finally(() => { this.ending.delete(way); });
    this.ending.add(way);
  }

  /** From the end to the message and its summary. What fails is tried once more; if it fails again, the folder stays for the next start. */
  private async complete(rec: Recording): Promise<void> {
    const recording = rec.start.id;
    try {
      try { await this.bring(rec); } catch (error) {
        this.s.log.warn('call recording not finished; tried once more soon', { recording, error: String(error) });
        await this.wait(AGAIN_MS, this.pauses);
        if (!this.stopped) await this.bring(rec);
      }
    } catch (error) {
      this.s.log.warn('call recording not finished; the next start tries again', { recording, error: String(error) });
      if (!this.stopped) await this.jot(rec, { failed: true });
    } finally { this.all.delete(recording); }
  }

  /** The steps from the end to the chat, each only as far as it is not done yet: after a failure or a restart it goes on from there. */
  private async bring(rec: Recording): Promise<void> {
    const { callId, device, id } = rec.start;
    await this.jot(rec, { end: rec.end!.why, at: rec.end!.at, ...(rec.end!.who ? { who: rec.end!.who } : {}) });
    const conversationId = this.room(rec);
    if (!conversationId) return; // never discard the folder while its chat is missing
    try { if (this.options.log.record(conversationId, callId)?.recording?.id === id) this.options.log.tellRecording(conversationId, callId, device, { id }); } catch (error) {
      this.s.log.warn('call recording sign not taken back', { callId, error: String(error) });
    }
    const sent = rec.posted ? undefined : sentRecording(this.s, rec, conversationId);
    if (sent) await this.jot(rec, { posted: sent });
    await rec.writes;
    for (const turn of rec.turns.values()) if (!turn.done) { await this.jot(rec, { done: turn.turn }); this.hearSoon(rec, turn.turn); }
    await rec.hearing;
    await awaitRetakes([...rec.again]);
    if (this.stopped) return;
    const room = this.room(rec);
    if (!room || [...rec.turns.values()].some((turn) => turn.text === undefined && !turn.lost)) return;
    const said = saidIn(this.s, { ...rec, start: { ...rec.start, conversationId: room } });
    if (rec.bytes || rec.turns.size || BROKE_OFF[rec.end!.why]) {
      if (!rec.posted) await this.post(rec, said);
      if (!rec.posted) return;
      if (!this.stopped && !rec.kept) await this.keep(rec);
      const stopped = () => this.stopped || !this.room(rec);
      if (!stopped()) await summarise({ s: this.s, open: this.options.open, stopped }, rec, said);
      if (stopped()) return;
    }
    await rm(rec.dir, { recursive: true, force: true, maxRetries: 3 });
  }

  private hearSoon(rec: Recording, turn: number): void { rec.hearing = rec.hearing.then(() => this.hear(rec, rec.turns.get(turn)!)); }

  /** One turn's words; its sound goes once they are known. Once the recording has ended people wait for it: one more try, then the message comes without them. */
  private async hear(rec: Recording, turn: Turn): Promise<void> {
    if (this.stopped) return;
    const pcm = await readFile(this.turnFile(rec, turn.turn)).catch(() => undefined);
    let text: string | undefined;
    const tries = !pcm?.byteLength || rec.lostInARow >= DEAF_AFTER ? 0 : rec.lostInARow ? 1 : HEAR_TRIES;
    for (let tried = 1; tried <= tries && text === undefined; tried++) {
      try { text = await this.words(rec, turn, pcm!); } catch (error) {
        this.s.log.info('call recording turn not heard', { recording: rec.start.id, turn: turn.turn, tried, error: String(error) });
        if (!mayPass(error) || tried === tries || (rec.end && tried > 1)) break;
        await this.wait(hearAgainIn(rec.end ? 1 : tried));
      }
      if (this.stopped) return; // heard again at the next start
    }
    if (this.stopped || !this.room(rec)) return; // its last try failed after the stop: the turn is not marked and its sound stays, for the next start
    rec.lostInARow = text === undefined ? rec.lostInARow + 1 : 0;
    await this.jot(rec, { heard: turn.turn, ...(text === undefined ? {} : { text }) });
    await rm(this.turnFile(rec, turn.turn), { force: true }).catch(() => undefined);
  }

  private async words(rec: Recording, turn: Turn, pcm: Uint8Array): Promise<string> {
    const file = await this.s.files.put(pcm16Wav([pcm], RATE), `${rec.start.id}-${turn.turn}.wav`, 'audio/wav');
    let text = '';
    try {
      if (this.stopped) return ''; // stopped, or removed from the company, while its sound was read and stored: nobody hears it, and hear() leaves the turn for the next start
      const chatId = this.room(rec);
      if (!chatId) throw new WorkforceError('unavailable', 'Waiting for the meeting chat.');
      text = flat((await this.s.stt.hearFile(file.id, { purpose: 'dictation', chatId, wordsOnly: true, signal: this.hearing.signal })).text, 20_000);
      return text;
    } finally {
      const again = this.better(rec, turn, file.id, text).catch(() => undefined).then(async () => {
        if (!await reclaimerOf(this.s.files)?.remove(file.id).catch(() => false)) queueReclaim(this.s.files, [file.id]); // in use just now: the clean-up takes it
      }).finally(() => { rec.again.delete(again); });
      rec.again.add(again);
    }
  }

  /**
   * 2.1.114: the turn's words from a model that hears, in the plain ones' place – beside the hearing of the next turns. Who
   * spoke is known from the connection. Where no plan hears now, the recording soon stops asking.
   */
  private async better(rec: Recording, turn: Turn, fileId: string, fast: string): Promise<void> {
    if (fast.split(/\s+/).length < BETTER_WORDS || rec.missedInARow >= DEAF_AFTER || this.stopped) return;
    const conversationId = this.room(rec);
    if (!conversationId) return;
    const heard = await retakeOf(this.s)?.best(fileId, { fast, signal: this.hearing.signal, conversationId, what: 'turn of one person in a recorded meeting' });
    rec.missedInARow = heard?.missed ? rec.missedInARow + 1 : 0;
    const text = heard?.better ? flat(heard.better.text, 20_000) : '';
    if (text && !this.stopped && this.all.get(rec.start.id) === rec) await this.jot(rec, { heard: turn.turn, text });
  }

  private async post(rec: Recording, said: Said[]): Promise<void> {
    const { chatRef, id } = rec.start;
    const { body, attachments, tracks, names, lost } = await recordingMessage(this.s, this.options.free, rec, said);
    if (this.stopped) return; // posted at the next start
    const conversationId = this.room(rec);
    if (!conversationId || !chatRef) return;
    // Keep the original message id even if the room moved between sending and writing the receipt.
    const clientId = conversationId === rec.start.conversationId ? id : messageIdFor(rec.start.conversationId, id, 0);
    let posted: string | undefined;
    try { posted = this.s.chats.send({ conversationId, chatRef, body, kind: 'text', silent: true, authorId: HUMAN_ID, authorKind: 'human', mentions: [], attachments, clientId, meta: { recording: { id, ...(tracks.length ? { tracks } : {}) } } }).id; } catch (error) {
      posted = sentRecording(this.s, rec, this.room(rec)); // it can fail when the message is already in the chat: then it is posted
      if (!posted) throw error;
      this.s.log.warn('call recording posted, with an error after it', { recording: id, error: String(error) });
    }
    await this.jot(rec, { posted });
    this.s.log.info('call recording posted', { recording: id, message: posted, spoke: names.length, lost });
  }

  /**
   * The media tags and the media folder's copy of the very files the message brought (recording-media.ts). Its own line in
   * the log: a crash after the message makes them at the next start, and a copy made before the crash is not made twice (keepCopy).
   */
  private async keep(rec: Recording): Promise<void> {
    const files = this.s.chats.message(rec.posted!)?.attachments ?? [];
    const tracks = files.filter((file) => file.name.endsWith('.webm')); // the mix first, then the speakers' own
    const sound = rec.bytes ? tracks.shift() : undefined;
    await keepRecording(this.s, rec.start.id, { sound, transcript: files.find((file) => file.name.endsWith(' transcript.md')), tracks });
    await this.jot(rec, { kept: true });
  }
}
