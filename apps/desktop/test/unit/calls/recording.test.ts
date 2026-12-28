// C38 (19.12.2026): the recording of a call from its start to its message (src/runtime/calls/recording.ts, recording-duration.ts)
// with the real call row, the real file store and a real folder: it runs only while the sign stands, every end – stop, hang-up,
// closed window, full disk, crash – leaves what was recorded in the call's chat, who may read that chat may read it and nobody
// else, and deleting the message deletes the files. The hearing and the summary's model are fakes.
// Owns: these assertions only. Never: a microphone, a model, or what the sign looks like (recording-sign.test.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { HUMAN_ID, SYSTEM_ID } from '../../../src/shared/ids.ts';
import { OUTSIDE_LEG, type CallJoin } from '../../../src/shared/model/call.ts';
import type { Message } from '../../../src/shared/model/chat.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { CallLog, writeCallRow } from '../../../src/runtime/calls/call-log.ts';
import { AttachmentTexts, OWN_TRACK } from '../../../src/runtime/context/attachments.ts';
import { voiceRecordings } from '../../../src/runtime/context/voice-input.ts';
import { QUIET_END_MS, Recordings, ROOM_MIN } from '../../../src/runtime/calls/recording.ts';
import { headWithDuration } from '../../../src/runtime/calls/recording-duration.ts';
import { DevicesRepo, type DeviceRecord } from '../../../src/runtime/devices/repo.ts';
import { Feed } from '../../../src/runtime/devices/sync/feed.ts';
import { Blobs } from '../../../src/runtime/files/store.ts';
import { withMediaHook } from '../../../src/runtime/media/hook.ts';
import { matroskaFacts } from '../../../src/runtime/media/probe-container.ts';
import { MediaRepo } from '../../../src/runtime/media/repo.ts';
import { MediaService } from '../../../src/runtime/media/service.ts';
import { mayReadFile } from '../../../src/runtime/people/access.ts';
import { storedForAgent } from '../../../src/runtime/voice/hear-file.ts';
import { VoiceRetake } from '../../../src/runtime/voice/retake.ts';
import { LOST_TEXT } from '../../../src/ui/lib/rpc-error.ts';
import { leaveCall } from '../../../src/ui/chat/call/lost-pc.ts';
import { recordingEnd } from '../../../src/ui/meeting/recording-end.ts';
import { recordingPieces } from '../../../src/ui/meeting/recording-pieces.ts';
import { agent, harness } from '../chat/harness.ts';
import { MemoryLogger } from '../fakes.ts';
import { tempDir } from '../store/helpers.ts';

const PC = { key: 'pc', name: 'office', signs: true as const };
/** Momo's Mac with an app from before the sign: its join says nothing about it. */
const OLD_MOMO: CallJoin = { participant: 'device:pc', name: 'MacBook', pc: 'dev_momo', person: 'Momo' };
const SPEECH = new Uint8Array(3200).fill(7);

/** A WebM's head as a browser streams it: no size, no length; `extra` goes into its Info. */
const webm = (extra: number[] = []) => {
  const info = [0x2a, 0xd7, 0xb1, 0x83, 0x0f, 0x42, 0x40, 0x4d, 0x80, 0x81, 0x41, ...extra]; // TimestampScale 1 ms, MuxingApp "A"
  const tracks = [0xae, 0x86, 0xd7, 0x81, 0x01, 0x83, 0x81, 0x02]; // one audio track
  return Uint8Array.from([
    0x1a, 0x45, 0xdf, 0xa3, 0x87, 0x42, 0x82, 0x84, 0x77, 0x65, 0x62, 0x6d, // EBML, DocType "webm"
    0x18, 0x53, 0x80, 0x67, 0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, // Segment, size unknown
    0x15, 0x49, 0xa9, 0x66, 0x80 | info.length, ...info,
    0x16, 0x54, 0xae, 0x6b, 0x80 | tracks.length, ...tracks,
    0x1f, 0x43, 0xb6, 0x75, 0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xe7, 0x81, 0x00, // Cluster, size unknown
  ]);
};

/** Waits run at once, those `holds` names when the test says so (the watch over a silent window, the file store's hold). */
class Timers {
  held: Array<{ fn: () => void; ms: number; id: number }> = [];
  waited: number[] = [];
  private seq = 0;
  private readonly holds: (ms: number) => boolean;
  constructor(holds: (ms: number) => boolean) { this.holds = holds; }
  set(fn: () => void, ms: number): unknown { const id = ++this.seq; this.held.push({ fn, ms, id }); if (!this.holds(ms)) { this.waited.push(ms); setImmediate(() => this.run(id)); } return id; }
  clear(handle: unknown): void { this.held = this.held.filter((timer) => timer.id !== handle); }
  private run(id: number): void { const timer = this.held.find((one) => one.id === id); this.clear(id); timer?.fn(); }
  fire(): void { for (const timer of [...this.held]) this.run(timer.id); }
}

function setup() {
  const h = harness();
  const temp = tempDir();
  const storeTimers = new Timers((ms) => ms >= QUIET_END_MS);
  const timers = new Timers((ms) => ms === QUIET_END_MS);
  const logger = new MemoryLogger();
  const blobs = new Blobs({ db: h.db, blobs: path.join(temp.dir, 'blobs'), clock: h.clock, log: logger, timers: storeTimers });
  const media = new MediaService({ services: () => h.services, pdfPages: async () => undefined });
  h.org.add(agent('ag_jonas', 'Jonas'));
  h.org.add(agent('ag_lin', 'Lin'));
  const heard: string[] = [];
  type Options = Parameters<RuntimeServices['stt']['hearFile']>[1];
  const hearings: Options[] = [];
  const asked: Array<{ system: string; input: string }> = [];
  const state = { free: ROOM_MIN * 4, hear: (): string => `words ${heard.length}`, summary: async () => 'Anna sends the offer by Friday.' };
  Object.assign(h.services, {
    files: withMediaHook(blobs, (file) => media.onFileStored(file), logger),
    paths: { data: temp.dir }, log: logger,
    settings: { get: () => ({ profile: { name: 'Dominik' } }) },
    devices: { online: () => false, call: async () => ({ ok: true }) },
    stt: { hearFile: async (fileId: string, options: Options) => { assert.ok(existsSync(blobs.path(fileId))); heard.push(fileId); hearings.push(options); return { text: state.hear() }; } },
  });
  const s = h.services as RuntimeServices;
  new DevicesRepo(h.db).upsert({ id: 'dev_ceo', name: 'ceo', kind: 'pc', role: 'home', fingerprint: 'fp', addresses: [], caps: {}, status: 'online', self: true } as DeviceRecord);
  const chat = h.chats.create({ title: 'Sales @all', agentIds: ['ag_jonas'], createdBy: HUMAN_ID, lead: 'ag_jonas' });
  h.db.run("INSERT INTO members (conversation_id, member_id, kind, joined_at) VALUES (?, 'per_momo', 'human', 1)", [chat.id]);
  const log = new CallLog(() => s);
  const make = () => new Recordings({
    services: () => s, log, timers, free: async () => state.free,
    open: (request) => ({ say: async ({ input }: { input: string }) => { asked.push({ system: request.system, input }); return { text: await state.summary() }; }, close: () => undefined }) as never,
  });
  const folder = path.join(temp.dir, 'recordings');
  const sign = (callId: string) => log.record(chat.id, callId)?.recording;
  const posted = (): Message[] => h.chats.messages(chat.id, { limit: 200 }).filter((message) => message.body.startsWith('**Recording of this meeting**'));
  const read = (message: Message, name: RegExp) => readFileSync(blobs.path(message.attachments.find((file) => name.test(file.name))!.fileId));
  const say = (text: string, callId: string) => h.chats.send({ conversationId: chat.id, body: text, kind: 'text', silent: true, authorId: 'ag_jonas', authorKind: 'agent', mentions: [], meta: { call: { id: callId } } as never });
  /** Another PC's device comes into the call, as its note arrives here. */
  const joins = (callId: string, device: CallJoin) => h.chats.send({ conversationId: chat.id, body: 'x', kind: 'status', silent: true, authorId: SYSTEM_ID, authorKind: 'system', mentions: [], meta: { status: { type: 'note', text: 'x', details: { callId, device } } } });
  const settleFiles = async () => { await media.idle(); storeTimers.fire(); await blobs.cleanup.idle(); await media.idle(); };
  const files = () => h.db.get<{ n: number }>('SELECT count(*) AS n FROM files')!.n;
  const left = () => (existsSync(folder) ? readdirSync(folder) : []);
  return { ...h, s, temp, timers, blobs, chat, log, make, recordings: make(), folder, sign, posted, read, say, joins, settleFiles, files, left, heard, hearings, asked, state, logger };
}
type Setup = ReturnType<typeof setup>;
const part = (turn: number, name: string, at: number, done = true, data = SPEECH) => ({ turn, name, at, data, done });

async function within(body: (h: Setup) => Promise<void>): Promise<void> {
  const h = setup();
  try { await body(h); await h.settleFiles(); } finally { h.recordings.close(); h.temp.cleanup(); }
}
/** A running recording with one second of sound and one finished turn of Anna. */
async function recorded(h: Setup, wish?: string) {
  const callId = h.log.start(h.chat.id, PC);
  const { id } = await h.recordings.start(h.chat.id, callId, PC, wish);
  await h.recordings.audio(id, 'pc', webm());
  h.clock.advance(65_000);
  await h.recordings.speech(id, 'pc', part(1, 'Anna', 2000));
  return { callId, id };
}

test('7.1.36: the phone loses one request and one answer on its way to the same PC: the whole sound and the whole turn arrive once', () => within(async (h) => {
  const callId = h.log.start(h.chat.id, PC);
  const { id } = await h.recordings.start(h.chat.id, callId, PC);
  const sent: number[] = [];
  const call = async (method: string, input: { id: string; piece: number; data?: string; done?: boolean }) => {
    assert.equal(input.id, id);
    const repeat = sent.includes(input.piece);
    sent.push(input.piece);
    if (input.piece === 1 && !repeat) throw new Error(LOST_TEXT); // not written
    const data = new Uint8Array(Buffer.from(input.data ?? '', 'base64'));
    if (method === 'calls.recordAudio') await h.recordings.audio(id, 'pc', data, input.piece);
    else {
      assert.equal(method, 'calls.recordSpeech');
      await h.recordings.speech(id, 'pc', part(1, 'Anna', 2000, !!input.done, data), input.piece);
    }
    if (input.piece === 2 && !repeat) throw new Error(LOST_TEXT); // written, but no answer
    return { ok: true };
  };
  const page = recordingPieces(call as unknown as Parameters<typeof recordingPieces>[0], id, true);
  const sound = Buffer.from(webm());
  await page.audio(sound.subarray(0, 40).toString('base64'));
  await page.speech({ turn: 1, name: 'Anna', at: 2000, data: Buffer.from(SPEECH).toString('base64') });
  await page.audio(sound.subarray(40).toString('base64'));
  assert.deepEqual(readFileSync(path.join(h.folder, id, 'sound.webm')), sound);
  assert.deepEqual(readFileSync(path.join(h.folder, id, '1.pcm')), Buffer.from(SPEECH));
  h.clock.advance(5000);
  await page.speech({ turn: 1, name: 'Anna', at: 2000, done: true });
  assert.deepEqual(sent, [1, 1, 2, 2, 3, 4]);
  await h.recordings.stop(id, 'pc');
  await h.recordings.settled();
  assert.equal(h.heard.length, 1);
  assert.equal(h.posted().length, 1);
  assert.match(h.read(h.posted()[0]!, /transcript\.md$/).toString('utf8'), /Anna: words 1/);
}));

test('7.1.36: hang up at 4 s with a lost answer: stop capture now, send the tail before leaving, put only 4 s in the WebM', (t) => within(async (h) => {
  const callId = h.log.start(h.chat.id, PC);
  const { id } = await h.recordings.start(h.chat.id, callId, PC);
  const sound = webm();
  const order: Array<number | string> = [];
  const errors: unknown[] = [];
  let written = () => {};
  const first = new Promise<void>((resolve) => { written = resolve; });
  const call = async (method: string, input: { id: string; callId: string; piece: number; data: string; durationMs?: number }) => {
    if (method === 'calls.end') {
      order.push('leave');
      h.log.end(input.callId, 'pc');
    } else if (method === 'calls.recordStop') {
      order.push('stop');
      await h.recordings.stop(input.id, 'pc', input.durationMs);
    } else {
      assert.equal(method, 'calls.recordAudio');
      order.push(input.piece);
      await h.recordings.audio(input.id, 'pc', Buffer.from(input.data, 'base64'), input.piece);
      if (order.length === 1) { written(); return new Promise<void>(() => {}); } // written, answer lost
    }
    return { ok: true };
  };
  const ask = call as unknown as Parameters<typeof leaveCall>[0];
  const { feed } = recordingEnd(callId, id, true, {
    call: ask, ended: () => { order.push('ended'); }, close: () => assert.fail('unexpected close'),
    tellEnd: (error) => { errors.push(error); },
    end: async () => {
      order.push('capture stopped');
      await Promise.resolve(); // like the last dataavailable before onstop
      feed.sound(async () => sound.subarray(40));
      return 4000;
    },
  });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  feed.sound(async () => sound.subarray(0, 40));
  await first;
  h.clock.advance(4000);
  t.mock.timers.tick(4000);
  const left = leaveCall(ask, callId);
  assert.deepEqual(order, [1, 'ended', 'capture stopped']);
  h.clock.advance(1000);
  t.mock.timers.tick(1000);
  await left;
  t.mock.timers.reset();
  await h.recordings.settled();
  assert.deepEqual(errors, []);
  assert.deepEqual(order, [1, 'ended', 'capture stopped', 1, 2, 'stop', 'leave']);
  assert.equal(h.posted().length, 1);
  const message = h.posted()[0]!;
  assert.equal(message.attachments[0]!.durationMs, 4000);
  assert.deepEqual(h.read(message, /\.webm$/), Buffer.from(headWithDuration(sound, 4000)!));
}));

test('7.1.36: two copies in flight, a gap and a much later copy: only consecutive pieces count, only once', () => within(async (h) => {
  const callId = h.log.start(h.chat.id, PC);
  const { id } = await h.recordings.start(h.chat.id, callId, PC);
  const send = () => h.recordings.audio(id, 'pc', webm(), 1);
  await Promise.all([send(), send()]);
  await assert.rejects(h.recordings.speech(id, 'pc', part(1, 'Anna', 100), 3), /out of order/);
  await assert.rejects(h.recordings.audio(id, 'pc', webm()), /out of order/);
  await h.recordings.speech(id, 'pc', part(1, 'Anna', 100), 2);
  await send();
  assert.deepEqual(readFileSync(path.join(h.folder, id, 'sound.webm')), Buffer.from(webm()));
  h.clock.advance(5000);
  await h.recordings.stop(id, 'pc', 60_000);
  await h.recordings.settled();
  assert.equal(h.posted()[0]!.attachments[0]!.durationMs, 5000, 'capture cannot exceed the time since Start');
  assert.equal(h.heard.length, 1);
}));

test('a stopped recording comes into the chat once: sound with its length, transcript with who said what and when, and the summary', () => within(async (h) => {
  const wakes = h.dueRows().length;
  const { callId, id } = await recorded(h, 'only the dates');
  assert.equal(h.sign(callId)?.id, id, 'the sign stands while it runs');
  h.say('I checked the stock.', callId);
  h.clock.advance(5000);
  await h.recordings.speech(id, 'pc', part(2, 'Ben @Jonas', 66_000, false));
  await h.recordings.speech(id, 'pc', part(2, 'Ben @Jonas', 66_000, true, new Uint8Array(0)));
  await h.recordings.stop(id, 'pc');
  await h.recordings.settled();
  assert.equal(h.sign(callId), undefined);
  const [message, ...more] = h.posted();
  assert.equal(more.length, 0);
  assert.equal(message!.authorId, HUMAN_ID);
  assert.deepEqual(message!.meta.recording, { id }, 'marked as a recording, also after the summary came: nobody takes it for the person\'s own words');
  const { signal, ...request } = h.hearings[0]!;
  assert.equal(signal?.aborted, false, 'ending a meeting lets its last turn finish');
  assert.deepEqual(request, { purpose: 'dictation', chatId: h.chat.id, wordsOnly: true }, 'the transcript asks for the words only');
  assert.match(message!.body, /\*\*Recording of this meeting\*\* · .*2026.* · 1 min\n\nSpoke: Anna, Jonas, Ben Jonas\n\nAnna sends the offer by Friday\.$/);
  assert.equal(message!.attachments.length, 2, 'the summary\'s edit kept both files');
  assert.equal(message!.attachments[0]!.durationMs, 70_000);
  assert.equal(message!.attachments[0]!.mime, 'audio/webm', 'a player in the chat, not a video');
  const sound = h.read(message!, /\.webm$/);
  assert.equal((await matroskaFacts({ size: sound.length, read: async (at, length) => sound.subarray(at, at + length) }))?.durationMs, 70_000, 'a player can show its length');
  const transcript = h.read(message!, /transcript\.md$/).toString('utf8');
  assert.match(transcript, /# Sales all: transcript/);
  assert.match(transcript, /\[00:00:02\] Anna: words 1\n\n\[00:01:05\] Jonas: I checked the stock\.\n\n\[00:01:06\] Ben Jonas: words 2\n/);
  assert.equal(storedForAgent(h.db, message!.attachments[0]!.fileId), transcript, 'an agent that opens the sound reads who said what');
  assert.match(h.asked[0]!.input, /only the dates/);
  assert.equal(h.dueRows().length, wakes, 'nobody is woken by it');
  assert.deepEqual(h.left(), [], 'its folder is gone');
  await h.settleFiles();
  assert.equal(h.files(), 2, 'the single turns are not kept');
}));

test('14.1.39: each speaker\'s own file comes beside the mix, named with its place on the timeline, also after a restart', () => within(async (h) => {
  const { id } = await recorded(h);
  await h.recordings.audio(id, 'pc', webm(), undefined, { n: 1, name: 'Anna', at: 0 });
  // Each file has bytes of its own, as real sound has: equal bytes are one file in the store.
  await h.recordings.audio(id, 'pc', Uint8Array.from([9]), undefined, { n: 1, name: 'Anna', at: 0 });
  await h.recordings.audio(id, 'pc', webm(), undefined, { n: 2, name: 'Ben / @Jonas', at: 62_000 });
  await h.recordings.audio(id, 'pc', Uint8Array.from([1, 2, 3]), undefined, { n: 2, name: 'Ben / @Jonas', at: 62_000 });
  h.recordings.close(); // the runtime stops; the next one finishes it from the disk
  const next = h.make();
  assert.equal(await next.finishLeftOver(), 1);
  await next.settled();
  const [message] = h.posted();
  const names = message!.attachments.map((file) => file.name.replace(/^.* \d\d\.\d\d/, ''));
  assert.deepEqual(names, ['.webm', ' transcript.md', ' - track 1 Anna from 00m00s.webm', ' - track 2 Ben Jonas from 01m02s.webm']);
  const [mix, , anna, ben] = message!.attachments;
  assert.equal(anna!.mime, 'audio/webm');
  assert.equal(anna!.durationMs, mix!.durationMs);
  assert.equal(ben!.durationMs, mix!.durationMs! - 62_000);
  assert.deepEqual([...h.read(message!, /track 1 /).subarray(-1)], [9], 'its own bytes');
  assert.deepEqual([...h.read(message!, /track 2 /).subarray(-3)], [1, 2, 3], 'its own bytes, in order');
  assert.deepEqual(message!.meta?.recording?.tracks, [anna!.fileId, ben!.fileId]);
  assert.equal(storedForAgent(h.db, anna!.fileId), undefined);
  assert.deepEqual(h.left(), []);
}));

/** Bytes of one speaker's own file, under its number; unlike the mix and the others, as real sound is. */
const own = (h: Setup, id: string, n: number, bytes: Uint8Array = Uint8Array.from([...webm(), n]), piece?: number) =>
  h.recordings.audio(id, 'pc', bytes, piece, { n, name: n === 1 ? 'Anna' : 'Ben', at: 0 });
const ends = async (h: Setup, id: string, short?: number[]) => {
  await h.recordings.stop(id, 'pc', undefined, short);
  await h.recordings.settled();
  return h.posted()[0]!;
};

test('14.1.39: a speaker who left early has a file as long as their sound came', () => within(async (h) => {
  const { id } = await recorded(h);
  await own(h, id, 1);
  await own(h, id, 2);
  h.clock.advance(60_000);
  await own(h, id, 1);
  const [mix, , anna, ben] = (await ends(h, id)).attachments;
  assert.equal(anna!.durationMs, mix!.durationMs);
  assert.equal(ben!.durationMs, mix!.durationMs! - 60_000);
}));

test('14.1.39: a speaker\'s file that cannot be stored is named; sound, transcript and the other file still come', () => within(async (h) => {
  const put = h.s.files.putPath.bind(h.s.files);
  h.s.files.putPath = async (file, mime) => { if (/ - track 1 /.test(file)) throw new Error('no'); return put(file, mime); };
  const { id } = await recorded(h);
  await own(h, id, 1);
  await own(h, id, 2);
  const message = await ends(h, id);
  assert.match(message.body, /Anna's own track could not be stored\./);
  assert.deepEqual(message.attachments.map((file) => file.name.replace(/^.* \d\d\.\d\d/, '')), ['.webm', ' transcript.md', ' - track 2 Ben from 00m00s.webm']);
}));

test('14.1.39: on a filling disk a speaker\'s file gives way first: it ends early and says so, the meeting goes on', () => within(async (h) => {
  const { id } = await recorded(h);
  h.state.free = ROOM_MIN + 5000;
  await own(h, id, 1, new Uint8Array(1000));
  await own(h, id, 1, new Uint8Array(1000));
  await h.recordings.audio(id, 'pc', webm()); // the mix still takes sound
  const message = await ends(h, id);
  assert.match(message.body, /Anna's own track ends early: the disk was almost full\./);
  assert.doesNotMatch(message.body, /recording ended early/);
  assert.equal(h.read(message, /track 1 /).length, 1000);
}));

test('14.1.39: each speaker\'s file counts its own pieces, so it may arrive beside the mix\'s, and twice', () => within(async (h) => {
  const callId = h.log.start(h.chat.id, PC);
  const { id } = await h.recordings.start(h.chat.id, callId, PC);
  await h.recordings.audio(id, 'pc', webm(), 1);
  await h.recordings.audio(id, 'pc', webm(), 2);
  await own(h, id, 1, webm(), 1); // behind the mix
  await own(h, id, 1, Uint8Array.from([1, 2, 3]), 2);
  await own(h, id, 1, Uint8Array.from([1, 2, 3]), 2); // a repeat
  await h.recordings.audio(id, 'pc', Uint8Array.from([4]), 3);
  // No time passed, so the head says a length of zero.
  assert.deepEqual(h.read(await ends(h, id), /track 1 /), Buffer.concat([headWithDuration(webm(), 0)!, Buffer.from([1, 2, 3])]));
}));

test('14.1.39: a disk that filled up before the message: the speakers\' files are left out, sound and transcript still come', () => within(async (h) => {
  const { id } = await recorded(h);
  await own(h, id, 1);
  h.state.free = 50 * 1024 * 1024;
  const message = await ends(h, id);
  assert.match(message.body, /Anna's own track could not be stored: the disk is almost full\./);
  assert.deepEqual(message.attachments.map((file) => file.name.replace(/^.* \d\d\.\d\d/, '')), ['.webm', ' transcript.md']);
}));

test('14.1.39: a cut file is still named after a restart', () => within(async (h) => {
  const { id } = await recorded(h);
  await own(h, id, 1);
  h.state.free = ROOM_MIN + 3 * webm().length; // room for the mix, not for more of a speaker file
  await own(h, id, 1);
  h.recordings.close();
  h.state.free = ROOM_MIN * 4;
  const next = h.make();
  assert.equal(await next.finishLeftOver(), 1);
  await next.settled();
  const { body } = h.posted()[0]!;
  assert.match(body, /Anna's own track ends early: the disk was almost full\./);
  assert.match(body, /The speakers' own tracks may end earlier than the recording\./);
  next.close();
}));

test('14.1.39: a file whose first line could not be logged takes no later piece and says so', () => within(async (h) => {
  const { id } = await recorded(h);
  const file = path.join(h.folder, id, 'log.jsonl'), kept = readFileSync(file);
  rmSync(file);
  mkdirSync(file);
  await own(h, id, 1);
  rmSync(file, { recursive: true });
  writeFileSync(file, kept);
  await own(h, id, 1);
  assert.equal(existsSync(path.join(h.folder, id, 'track-1.webm')), false);
  assert.match((await ends(h, id)).body, /Anna's own track ends early: the disk was almost full\./);
}));

test('14.1.39: the message says which speakers\' files the window could not send whole', () => within(async (h) => {
  const { id } = await recorded(h);
  await own(h, id, 1);
  const { body } = await ends(h, id, [1, 5]);
  assert.match(body, /Anna's own track ends early: not all of it arrived here\./);
  assert.match(body, /At least one speaker's own track never arrived\./);
  assert.doesNotMatch(body, /may end earlier/);
}));

test('14.1.39: an agent reading the meeting hears the mix only: the speakers\' files are never transcribed again', () => within(async (h) => {
  Object.assign(h.s.stt, { state: () => 'ready' });
  const { id } = await recorded(h);
  await own(h, id, 1);
  await own(h, id, 2);
  const message = await ends(h, id);
  const [mix, , anna, ben] = message.attachments;
  const texts = new AttachmentTexts(() => h.s);
  const before = h.heard.length;
  await texts.prepare(message.attachments);
  for (const file of [anna!, ben!]) assert.deepEqual(texts.text(file), { pending: false, note: OWN_TRACK });
  assert.equal(h.heard.length, before);
  assert.deepEqual(voiceRecordings([message]).map((one) => one.fileId), [mix!.fileId]);
}));

/** A line the live voice heard in the call, with the speaker it named (Owner 20.12.2026, meta.call.speaker). */
const heardLine = (h: Setup, callId: string, text: string, speaker: string, said?: { from: number; to: number }) => h.chats.send({ conversationId: h.chat.id, body: text, kind: 'text', silent: true, authorId: HUMAN_ID, authorKind: 'human', mentions: [], meta: { call: { id: callId, participant: 'device:pc', name: 'Anna', speaker, ...(said ? { said } : {}) } } as never });

test('2.1.114: a model that hears writes each turn\'s words again; the better ones are in the transcript, what it missed stays plain', () => within(async (h) => {
  const plain = ['wir senden es nach Verona morgen früh', 'ja genau', 'das macht der Thomas bei Teidra'];
  h.state.hear = () => plain[h.heard.length - 1];
  const asked: Array<{ fast: string; what?: string }> = [];
  let answers = 0;
  const retake = new VoiceRetake(() => h.s);
  retake.best = async (fileId, ask) => {
    assert.ok(existsSync(h.blobs.path(fileId)), 'the turn\'s sound is still there');
    assert.ok(ask.signal && ask.signal === h.hearings[0]?.signal, 'the second hearing stops with the recorder too');
    asked.push({ fast: ask.fast, what: ask.what });
    await new Promise((done) => { setTimeout(done, 20); });
    answers++;
    return ask.fast.includes('Verona') ? { better: { text: 'Wir senden es nach Freilassing, morgen früh.' } } : { missed: true };
  };
  const { id } = await recorded(h);
  await h.recordings.speech(id, 'pc', part(2, 'Momo', 20_000));
  await h.recordings.speech(id, 'pc', part(3, 'Anna', 40_000));
  await h.recordings.stop(id, 'pc');
  await h.recordings.settled();
  assert.equal(answers, 2, 'the message waited for the turns still being heard');
  assert.deepEqual(asked.map((one) => one.fast), [plain[0], plain[2]], 'two words need no second hearing');
  assert.match(asked[0].what!, /one person in a recorded meeting/);
  const transcript = String(h.read(h.posted()[0], /transcript\.md$/));
  assert.match(transcript, /Anna: Wir senden es nach Freilassing, morgen früh\./);
  assert.doesNotMatch(transcript, /Verona/);
  assert.match(transcript, /Momo: ja genau/);
  assert.match(transcript, /Anna: das macht der Thomas bei Teidra/, 'not heard again: the plain words stay');
}));

test('one microphone, several voices: each turn takes the name the live voice gave the line said then', () => within(async (h) => {
  const callId = h.log.start(h.chat.id, PC);
  const { id } = await h.recordings.start(h.chat.id, callId, PC);
  await h.recordings.audio(id, 'pc', webm());
  h.clock.advance(3_000);
  heardLine(h, callId, 'Guten Morgen', 'Klaus');
  await h.recordings.speech(id, 'pc', part(1, 'Anna', 2_000));
  h.clock.advance(60_000);
  heardLine(h, callId, 'Hallo zusammen', 'Anna');
  await h.recordings.speech(id, 'pc', part(2, 'Anna', 62_000));
  h.clock.advance(60_000);
  await h.recordings.speech(id, 'pc', part(3, 'Anna', 122_000)); // no label near it: the connection's name
  await h.recordings.stop(id, 'pc');
  await h.recordings.settled();
  const transcript = h.read(h.posted()[0]!, /transcript\.md$/).toString('utf8');
  assert.match(transcript, /\[00:00:02\] Klaus: words 1\n\n\[00:01:02\] Anna: words 2\n\n\[00:02:02\] Anna: words 3\n/);
}));

test('2.1.114: a line written long after it was said names the turn that holds its words, also one written after the end', () => within(async (h) => {
  const plain = ['wir fangen mit dem Angebot an', 'die Zahlen sind schon geprüft', 'dann fehlt nur noch die Bank', 'das hat niemand aufgeschrieben'];
  h.state.hear = () => plain[h.heard.length - 1]!;
  const callId = h.log.start(h.chat.id, PC);
  const { id } = await h.recordings.start(h.chat.id, callId, PC);
  const from = h.clock.now();
  await h.recordings.audio(id, 'pc', webm());
  for (const [i] of plain.entries()) { h.clock.advance(5_000); await h.recordings.speech(id, 'pc', part(i + 1, 'Anna', 1_000 + i * 5_000)); }
  h.clock.advance(20_000);
  heardLine(h, callId, 'Wir fangen mit dem Angebot an.', 'Klaus', { from: from + 1_400, to: from + 5_400 });
  const second = heardLine(h, callId, 'Die Zahlen sind schon geprüft.', 'Speaker 2', { from: from + 6_400, to: from + 10_400 });
  h.chats.setCallSpeaker(second.id, 'Katja'); // its name came up later; its time stays
  const stopped = h.recordings.stop(id, 'pc');
  h.clock.advance(2_000);
  heardLine(h, callId, 'Dann fehlt nur noch die Bank.', 'Klaus', { from: from + 11_400, to: from + 15_400 });
  await stopped;
  await h.recordings.settled();
  const transcript = h.read(h.posted()[0]!, /transcript\.md$/).toString('utf8');
  assert.match(transcript, /\] Klaus: wir fangen .*\n\n.*\] Katja: die Zahlen .*\n\n.*\] Klaus: dann fehlt .*\n\n.*\] Anna: das hat niemand/);
}));

test('turns of several connections keep their own names; a label does not move a turn to another person', () => within(async (h) => {
  const callId = h.log.start(h.chat.id, PC);
  const { id } = await h.recordings.start(h.chat.id, callId, PC);
  await h.recordings.audio(id, 'pc', webm());
  h.clock.advance(3_000);
  heardLine(h, callId, 'Guten Morgen', 'Klaus');
  await h.recordings.speech(id, 'pc', part(1, 'Anna', 2_000));
  await h.recordings.speech(id, 'pc', part(2, 'Ben', 2_500));
  await h.recordings.stop(id, 'pc');
  await h.recordings.settled();
  const transcript = h.read(h.posted()[0]!, /transcript\.md$/).toString('utf8');
  assert.match(transcript, /\] Anna: words \d\n\n\[00:00:0\d\] Ben: words \d\n/);
  assert.doesNotMatch(transcript, /Klaus/);
}));

test('who may read the chat may read the recording, nobody else, and deleting the message deletes it', () => within(async (h) => {
  const { id } = await recorded(h);
  await h.recordings.stop(id, 'pc');
  await h.recordings.settled();
  const [message] = h.posted();
  const media = new MediaRepo(h.db);
  for (const file of message!.attachments) {
    assert.equal(mayReadFile(h.db, 'per_momo', file.fileId), true);
    assert.equal(mayReadFile(h.db, 'per_other', file.fileId), false);
    assert.equal(media.visibleTo(file.fileId, 'ag_jonas'), true);
    assert.equal(media.visibleTo(file.fileId, 'ag_lin'), false);
  }
  await h.chats.removeMessage(message!.id, HUMAN_ID);
  h.clock.advance(3_600_000);
  await h.settleFiles();
  assert.deepEqual(message!.attachments.map((file) => existsSync(h.blobs.path(file.fileId))), [false, false]);
}));

test('nothing is recorded without the call, the sign, room, or while somebody else records', () => within(async (h) => {
  const callId = h.log.start(h.chat.id, PC);
  await assert.rejects(h.recordings.start(h.chat.id, 'call_other', PC), /not running/);
  await assert.rejects(h.recordings.start(h.chat.id, callId, { key: 'dev_phone', name: 'Pixel' }), /Join the call first/);
  h.state.free = ROOM_MIN - 1;
  await assert.rejects(h.recordings.start(h.chat.id, callId, PC), /almost full/);
  h.state.free = ROOM_MIN * 4;
  const tell = h.log.tellRecording.bind(h.log);
  h.log.tellRecording = () => undefined; // a PC holding the call that is offline or too old
  await assert.rejects(h.recordings.start(h.chat.id, callId, PC), /could not be shown/);
  h.log.tellRecording = tell;
  const { id } = await h.recordings.start(h.chat.id, callId, PC);
  await assert.rejects(h.recordings.start(h.chat.id, callId, PC), /Dominik is already recording/);
  await assert.rejects(async () => h.recordings.audio(id, 'dev_phone', webm()), /has ended/, 'only the device that records sends to it');
  assert.deepEqual(h.left(), [id]);
}));

test('while someone in the call could not see it, a start is refused with their name and what helps; nothing is on the disk', () => within(async (h) => {
  const callId = h.log.start(h.chat.id, PC);
  h.joins(callId, OLD_MOMO);
  await assert.rejects(h.recordings.start(h.chat.id, callId, PC), { message: 'Nothing is recorded: the app of Momo (on MacBook) cannot show that you record. Once Autark is up to date there and they have joined the call again, you can start.' });
  assert.deepEqual([h.left(), h.sign(callId)], [[], undefined]);
  h.joins(callId, { ...OLD_MOMO, signs: true });
  await h.recordings.start(h.chat.id, callId, PC);
  assert.equal(h.sign(callId)?.name, 'Dominik', 'updated and joined again');
}));

test('a call held by a PC with an older app is refused, whatever its row kept of the new field', () => within(async (h) => {
  for (const [n, kept] of [{}, { signs: 'dev_before/device:pc' }].entries()) {
    const id = `call_old${n}`, call = { id, participant: 'device:pc', name: 'old-pc', pc: 'dev_old', person: 'Ida', startedAt: h.clock.now(), lines: [], ...kept };
    const row = h.chats.send({ conversationId: h.chat.id, body: 'Call', kind: 'status', silent: true, authorId: SYSTEM_ID, authorKind: 'system', mentions: [], meta: { status: { type: 'note', text: 'Call' }, call } });
    h.log.joinDevice(h.chat.id, id, PC);
    writeCallRow(h.s, row.id, (record) => ({ ...record, joined: [{ participant: 'device:pc', name: 'office', pc: 'dev_ceo' }] })); // its PC wrote the join without the field it does not know
    await assert.rejects(h.recordings.start(h.chat.id, id, PC), /the app of Ida \(on old-pc\) cannot show/);
    writeCallRow(h.s, row.id, (record) => ({ ...record, endedAt: h.clock.now() }));
  }
  assert.deepEqual(h.left(), []);
}));

test('someone who comes in and could not see it ends the recording; what was recorded until then comes into the chat with the reason', () => within(async (h) => {
  const { callId, id } = await recorded(h);
  h.joins(callId, OLD_MOMO);
  assert.equal(h.sign(callId), undefined);
  await assert.rejects(h.recordings.audio(id, 'pc', webm()), (error: WorkforceError) => error.details?.recording === 'unseen' && /Momo \(on MacBook\) came in with an app that cannot show/.test(error.message));
  await h.recordings.settled();
  const message = h.posted()[0]!;
  assert.match(message.body, /The recording ended early: the app of Momo \(on MacBook\) cannot show that the meeting is recorded\. What came before is here\./);
  assert.equal(message.attachments.length, 2);
  assert.match(h.read(message, /transcript\.md$/).toString('utf8'), /Anna: /);
}));

test('a linked Teams, Meet or Zoom meeting keeps a start out and ends a running recording, with the reason', () => within(async (h) => {
  const { callId, id } = await recorded(h);
  h.log.joinDevice(h.chat.id, callId, { key: OUTSIDE_LEG, name: 'Google Meet' });
  await assert.rejects(h.recordings.audio(id, 'pc', webm()), (error: WorkforceError) => error.details?.recording === 'outside' && /a Teams, Meet or Zoom meeting was linked/.test(error.message));
  await h.recordings.settled();
  assert.match(h.posted()[0]!.body, /ended when a Teams, Meet or Zoom meeting was linked to this call\. What came before is here\./);
  await assert.rejects(h.recordings.start(h.chat.id, callId, PC), /A call with a linked Teams, Meet or Zoom meeting cannot be recorded yet/);
}));

test('with everyone on a new app and agents in the call it records as before', () => within(async (h) => {
  const callId = h.log.start(h.chat.id, PC);
  h.log.joinDevice(h.chat.id, callId, { key: 'dev_phone', name: 'Pixel', signs: true });
  h.log.join(h.chat.id, callId, 'ag_jonas');
  h.joins(callId, { ...OLD_MOMO, signs: true });
  const { id } = await h.recordings.start(h.chat.id, callId, PC);
  await h.recordings.audio(id, 'pc', webm());
  await h.recordings.speech(id, 'pc', part(1, 'Anna', 2000));
  await h.recordings.stop(id, 'pc');
  await h.recordings.settled();
  assert.equal(h.posted()[0]!.attachments.length, 2);
  assert.doesNotMatch(h.posted()[0]!.body, /ended/);
}));

test('when the call ends, nothing more is written and what there is comes into the chat', () => within(async (h) => {
  const { callId, id } = await recorded(h);
  h.log.end(callId, 'pc');
  await assert.rejects(h.recordings.audio(id, 'pc', webm()), (error: WorkforceError) => error.details?.recording === 'left');
  await h.recordings.settled();
  assert.match(h.posted()[0]!.body, /Anna sends the offer/);
}));

test('a window that went silent ends it, and the message says that the end may be missing', () => within(async (h) => {
  const { callId, id } = await recorded(h);
  h.timers.fire();
  await h.recordings.settled();
  assert.match(h.posted()[0]!.body, /broke off; its last seconds may be missing/);
  assert.equal(h.sign(callId), undefined);
  await assert.rejects(async () => h.recordings.stop(id, 'pc'), /has ended/);
}));

test('a disk that fills up ends it and says so; what came before is kept', () => within(async (h) => {
  const { id } = await recorded(h);
  h.state.free = ROOM_MIN - 1;
  await assert.rejects(h.recordings.audio(id, 'pc', webm()), (error: WorkforceError) => error.code === 'unavailable' && error.details?.recording === 'disk');
  await h.recordings.settled();
  assert.match(h.posted()[0]!.body, /disk was almost full, so the recording ended early/);
  assert.equal(h.posted()[0]!.attachments.length, 2);
}));

test('after a crash the next start brings the recording into the chat, also an unfinished turn and a torn last line', () => within(async (h) => {
  const { id } = await recorded(h);
  await h.recordings.speech(id, 'pc', part(2, 'Ben', 60_000, false));
  h.recordings.close(); // the app is gone without an end
  appendFileSync(path.join(h.folder, id, 'log.jsonl'), '{"turn":3,"na');
  h.recordings = h.make();
  assert.equal(await h.recordings.finishLeftOver(), 1);
  await h.recordings.settled();
  const [message, ...more] = h.posted();
  assert.equal(more.length, 0);
  assert.match(message!.body, /The app stopped while it recorded; the last seconds may be missing\./);
  assert.match(h.read(message!, /transcript\.md$/).toString('utf8'), /Anna: .+\n\n\[00:01:00\] Ben: /);
  assert.deepEqual(h.left(), []);
  assert.equal(await h.make().finishLeftOver(), 0);
}));

test('a stop of the app between message and summary posts no second message; the next start writes the summary', () => within(async (h) => {
  const { id } = await recorded(h);
  let go = (): void => undefined;
  h.state.summary = () => new Promise<string>((resolve) => { go = () => resolve('too late'); });
  await h.recordings.stop(id, 'pc');
  while (!h.asked.length) await new Promise((resolve) => { setImmediate(resolve); });
  assert.match(h.posted()[0]!.body, /_The summary follows\._/);
  h.recordings.close();
  go();
  await h.recordings.settled();
  assert.match(h.posted()[0]!.body, /_The summary follows\._/);
  h.state.summary = async () => 'Written later.';
  h.recordings = h.make();
  assert.equal(await h.recordings.finishLeftOver(), 1);
  await h.recordings.settled();
  assert.equal(h.posted().length, 1);
  assert.match(h.posted()[0]!.body, /Written later\.$/);
}));

test('5.1.22: a recorder that stops while a turn\'s sound is being stored sends it to no model; its sound stays and the next start hears it', () => within(async (h) => {
  const put = h.s.files.put.bind(h.s.files);
  let go = (): void => undefined;
  const stopping = new Promise<void>((resolve) => { go = resolve; });
  h.s.files.put = (async (...given: Parameters<typeof put>) => { h.s.files.put = put; await stopping; h.recordings.close(); return put(...given); }) as typeof put;
  const { id } = await recorded(h);
  await h.recordings.stop(id, 'pc');
  go();
  await h.recordings.settled();
  assert.deepEqual([h.heard, h.posted().length, existsSync(path.join(h.folder, id, '1.pcm'))], [[], 0, true]);
  h.recordings = h.make();
  assert.equal(await h.recordings.finishLeftOver(), 1);
  await h.recordings.settled();
  assert.equal(h.heard.length, 1, 'heard once, now');
  assert.match(h.read(h.posted()[0]!, /transcript\.md$/).toString('utf8'), /Anna: words 1\n/);
}));

test('5.1.22: a turn whose hearing is refused after the recorder stopped is not marked as heard; its sound stays and the next start hears it', () => within(async (h) => {
  const hearFile = h.s.stt.hearFile;
  let refuse = (): void => undefined;
  let begun = (): void => undefined;
  const refused = new Promise<void>((resolve) => { refuse = resolve; });
  const inFlight = new Promise<void>((resolve) => { begun = resolve; });
  h.s.stt.hearFile = async (_fileId, options) => {
    h.hearings.push(options);
    begun();
    await refused;
    throw new WorkforceError('forbidden', 'the key is refused');
  };
  const { id } = await recorded(h);
  await h.recordings.stop(id, 'pc');
  await inFlight;
  const signal = h.hearings[0]?.signal;
  assert.equal(signal?.aborted, false);
  h.recordings.close();
  refuse();
  assert.equal(signal?.aborted, true, 'the stop reached the hearing already in flight');
  await h.recordings.settled();
  const kept = readFileSync(path.join(h.folder, id, 'log.jsonl'), 'utf8');
  assert.deepEqual([/"heard"/.test(kept), h.posted().length, existsSync(path.join(h.folder, id, '1.pcm'))], [false, 0, true]);
  h.s.stt.hearFile = hearFile;
  h.recordings = h.make();
  assert.equal(await h.recordings.finishLeftOver(), 1);
  await h.recordings.settled();
  assert.match(h.read(h.posted()[0]!, /transcript\.md$/).toString('utf8'), /Anna: words 1\n/);
}));

test('5.1.22: a recorder that stops while a long meeting is summed up asks for no further part; the next start writes the summary', () => within(async (h) => {
  h.state.hear = () => 'word '.repeat(3500);
  const { id } = await recorded(h);
  for (const turn of [2, 3]) await h.recordings.speech(id, 'pc', part(turn, 'Ben', turn * 10_000));
  let go = (): void => undefined;
  const summary = h.state.summary;
  h.state.summary = () => new Promise<string>((resolve) => { go = () => resolve('Notes of a part.'); });
  await h.recordings.stop(id, 'pc');
  while (!h.asked.length) await new Promise((resolve) => { setImmediate(resolve); });
  assert.match(h.asked[0]!.input, /Part 1 of 2/);
  h.recordings.close();
  h.state.summary = summary;
  go();
  await h.recordings.settled();
  assert.equal(h.asked.length, 1);
  h.recordings = h.make();
  assert.equal(await h.recordings.finishLeftOver(), 1);
  await h.recordings.settled();
  assert.equal(h.asked.length, 4, 'both parts and the whole');
  assert.match(h.posted()[0]!.body, /Anna sends the offer by Friday\.$/);
}));

test('a step that fails once is tried again a minute later, in the same run: one message, its summary, and nothing left', () => within(async (h) => {
  const send = h.chats.send.bind(h.chats), putPath = h.s.files.putPath.bind(h.s.files), edit = h.chats.edit.bind(h.chats);
  const breaks: Record<string, (id: string) => void> = { // before the message, at the message, and after it
    sound: () => { h.s.files.putPath = (async () => { h.s.files.putPath = putPath; throw new Error('EBUSY'); }) as typeof putPath; },
    message: (id) => { h.chats.send = ((input: Parameters<typeof send>[0]) => { if (input.clientId !== id) return send(input); h.chats.send = send; throw new Error('busy'); }) as typeof h.chats.send; },
    summary: () => { h.chats.edit = (() => { h.chats.edit = edit; throw new Error('busy'); }) as typeof h.chats.edit; },
  };
  for (const [step, fail] of Object.entries(breaks)) {
    const { id } = await recorded(h);
    const before = h.timers.waited.length, asked = h.asked.length;
    fail(id);
    await h.recordings.stop(id, 'pc');
    await h.recordings.settled();
    const mine = h.posted().filter((message) => (message.meta.recording as { id: string }).id === id);
    assert.equal(mine.length, 1, step);
    assert.match(mine[0]!.body, /Anna sends the offer by Friday\.$/, step);
    assert.equal(mine[0]!.attachments.length, 2, step);
    assert.deepEqual(h.timers.waited.slice(before), [60_000], step);
    assert.equal(h.asked.length - asked, 1, step);
    assert.deepEqual(h.left(), [], step);
  }
}));

test('a recording that is in its chat is not posted a second time, not even when the person deletes the message before the second try', () => within(async (h) => {
  const send = h.chats.send.bind(h.chats), edit = h.chats.edit.bind(h.chats), set = h.timers.set.bind(h.timers);
  const waits: string[] = [];
  h.timers.set = (fn, ms) => set(ms === 60_000 ? () => { for (const message of h.posted()) h.chats.removeMessage(message.id, HUMAN_ID); waits.push('deleted'); fn(); } : fn, ms);

  const { id } = await recorded(h); // the sending fails when the message is already there: it goes on at once, without a second try
  h.chats.send = ((input: Parameters<typeof send>[0]) => { if (input.clientId !== id) return send(input); h.chats.send = send; send(input); throw new Error('busy'); }) as typeof h.chats.send;
  await h.recordings.stop(id, 'pc');
  await h.recordings.settled();
  assert.deepEqual(waits, []);
  assert.equal(h.posted().length, 1);
  assert.match(h.posted()[0]!.body, /Anna sends the offer by Friday\.$/);

  const { id: later } = await recorded(h); // the summary cannot be put in, and the message is deleted while it waits
  h.chats.edit = (() => { h.chats.edit = edit; throw new Error('busy'); }) as typeof h.chats.edit;
  await h.recordings.stop(later, 'pc');
  await h.recordings.settled();
  assert.deepEqual(waits, ['deleted']);
  assert.equal(h.posted().length, 0);
  assert.equal(h.asked.length, 2, 'one summary for each');
  assert.deepEqual(h.left(), []);
}));

/** Recording `id` as a crash right after the sending leaves it: its message is in the chat, and the log does not know that. */
async function crashedAfterSending(h: Setup, id: string) {
  const summary = h.state.summary, asked = h.asked.length;
  let go = (): void => undefined;
  h.state.summary = () => new Promise<string>((resolve) => { go = () => resolve('too late'); });
  await h.recordings.stop(id, 'pc');
  while (h.asked.length === asked) await new Promise((resolve) => { setImmediate(resolve); });
  h.recordings.close();
  go();
  await h.recordings.settled();
  h.state.summary = summary;
  const log = path.join(h.folder, id, 'log.jsonl'), lines = readFileSync(log, 'utf8').split('\n');
  assert.ok(lines.some((line) => line.startsWith('{"posted"')));
  writeFileSync(log, lines.filter((line) => !/^{"(posted|kept)"/.test(line)).join('\n'));
  h.recordings = h.make();
}

test('a message sent right before a crash is known at the next start, and one that was deleted since does not come back', () => within(async (h) => {
  const { id } = await recorded(h);
  await crashedAfterSending(h, id);
  h.chats.removeMessage(h.posted()[0]!.id, HUMAN_ID); // while the app is away, on another device
  const asked = h.asked.length;
  assert.equal(await h.recordings.finishLeftOver(), 1);
  await h.recordings.settled();
  assert.equal(h.posted().length, 0);
  assert.equal(h.asked.length, asked, 'no summary for a message that is gone');
  assert.deepEqual(h.left(), []);

  const off = new Feed(h.db, () => h.clock.now()).watch();
  const { id: synced } = await recorded(h); // its deletion came from another device, the mark in its place has not come yet
  await crashedAfterSending(h, synced);
  h.chats.removeMessage(h.posted()[0]!.id, HUMAN_ID);
  h.db.run("DELETE FROM messages WHERE json_extract(meta, '$.status.details.tombstone') IS NOT NULL");
  assert.equal(await h.recordings.finishLeftOver(), 1);
  await h.recordings.settled();
  off();
  assert.equal(h.posted().length, 0);
  assert.deepEqual(h.left(), []);

  const { id: later } = await recorded(h); // still there: nothing is made for it again, so nothing can fail and wait
  await crashedAfterSending(h, later);
  const putPath = h.s.files.putPath.bind(h.s.files), before = h.timers.waited.length;
  h.s.files.putPath = (async () => { h.s.files.putPath = putPath; throw new Error('EBUSY'); }) as typeof putPath;
  assert.equal(await h.recordings.finishLeftOver(), 1);
  await h.recordings.settled();
  assert.deepEqual(h.timers.waited.slice(before), []);
  assert.equal(h.posted().length, 1);
  assert.match(h.posted()[0]!.body, /Anna sends the offer by Friday\.$/);
  assert.deepEqual(h.left(), []);
}));

test('the app that stops while the message is made posts nothing and asks no model any more; the next start does both once', () => within(async (h) => {
  const { id } = await recorded(h);
  const putPath = h.s.files.putPath.bind(h.s.files);
  h.s.files.putPath = (async (...given: Parameters<typeof putPath>) => { h.s.files.putPath = putPath; h.recordings.close(); return putPath(...given); }) as typeof putPath;
  await h.recordings.stop(id, 'pc');
  await h.recordings.settled();
  assert.equal(h.posted().length, 0);
  assert.equal(h.asked.length, 0);
  assert.deepEqual(h.left(), [id]);
  h.recordings = h.make();
  assert.equal(await h.recordings.finishLeftOver(), 1);
  await h.recordings.settled();
  assert.equal(h.posted().length, 1);
  assert.equal(h.asked.length, 1);
  assert.deepEqual(h.left(), []);
}));

/** The message of recording `id` cannot be sent once, and the second try waits until h.timers.fire(): `waits` resolves when it does, `held` says whether it still does. */
function failsAndWaits(h: Setup, id: string) {
  const send = h.chats.send.bind(h.chats), set = h.timers.set.bind(h.timers);
  let handle: unknown;
  h.chats.send = ((input: Parameters<typeof send>[0]) => { if (input.clientId !== id) return send(input); h.chats.send = send; throw new Error('busy'); }) as typeof h.chats.send;
  const waits = new Promise<void>((go) => { h.timers.set = (fn, ms) => { if (ms !== 60_000) return set(fn, ms); go(); return (handle = set(fn, QUIET_END_MS)); }; });
  return { waits, held: () => h.timers.held.some((timer) => timer.id === handle) };
}

test('the app that stops while the second try waits leaves the recording to the next start, and the try is not counted', () => within(async (h) => {
  const { id } = await recorded(h);
  const second = failsAndWaits(h, id);
  await h.recordings.stop(id, 'pc');
  await second.waits;
  h.recordings.close();
  await h.recordings.settled();
  assert.equal(h.posted().length, 0);
  assert.doesNotMatch(readFileSync(path.join(h.folder, id, 'log.jsonl'), 'utf8'), /"failed"/);
  h.recordings = h.make();
  assert.equal(await h.recordings.finishLeftOver(), 1);
  await h.recordings.settled();
  assert.equal(h.posted().length, 1);
  assert.deepEqual(h.left(), []);
}));

test('another recording that ends does not use up the wait before a second try', () => within(async (h) => {
  const { callId, id } = await recorded(h);
  const second = failsAndWaits(h, id);
  await h.recordings.stop(id, 'pc');
  await second.waits;
  const other = await h.recordings.start(h.chat.id, callId, PC);
  await h.recordings.audio(other.id, 'pc', webm());
  await h.recordings.stop(other.id, 'pc');
  assert.ok(second.held());
  h.timers.fire();
  await h.recordings.settled();
  assert.deepEqual(h.posted().map((message) => (message.meta.recording as { id: string }).id).sort(), [id, other.id].sort());
  assert.deepEqual(h.left(), []);
}));

test('a recording whose log cannot be read at the start stays on the disk, and a later start brings it in', () => within(async (h) => {
  const { id } = await recorded(h);
  h.recordings.close();
  await h.recordings.settled();
  const log = path.join(h.folder, id, 'log.jsonl'), lines = readFileSync(log);
  rmSync(log);
  mkdirSync(log); // reading it now fails, and not because it is missing
  h.recordings = h.make();
  assert.equal(await h.recordings.finishLeftOver(), 0);
  assert.deepEqual(h.left(), [id]);
  h.recordings.close();
  rmSync(log, { recursive: true });
  writeFileSync(log, Buffer.concat([Buffer.from('x'), lines])); // damaged: nobody knows any more which call it was, but its sound is there
  h.recordings = h.make();
  assert.equal(await h.recordings.finishLeftOver(), 0);
  assert.ok(existsSync(path.join(h.folder, id, 'sound.webm')));
  h.recordings.close();
  writeFileSync(log, lines);
  h.recordings = h.make();
  assert.equal(await h.recordings.finishLeftOver(), 1);
  await h.recordings.settled();
  assert.equal(h.posted().length, 1);
  assert.deepEqual(h.left(), []);
}));

test('a recording that does not come into its chat is tried twice in each of five runs, then its folder stays with the sound', () => within(async (h) => {
  const { id } = await recorded(h);
  const send = h.chats.send.bind(h.chats);
  let tries = 0;
  const refuse = (which: string) => { h.chats.send = ((input: Parameters<typeof send>[0]) => { if (input.clientId === which) { tries++; throw new Error('no'); } return send(input); }) as typeof h.chats.send; };
  const nextStart = async () => { h.recordings.close(); h.recordings = h.make(); const found = await h.recordings.finishLeftOver(); await h.recordings.settled(); return found; };
  refuse(id);
  await h.recordings.stop(id, 'pc');
  await h.recordings.settled();
  for (let start = 0; start < 7; start++) await nextStart();
  assert.equal(tries, 10);
  assert.equal(await nextStart(), 0);
  assert.deepEqual(h.left(), [id]);
  assert.ok(existsSync(path.join(h.folder, id, 'sound.webm')), 'the sound is never thrown away');
  assert.equal(h.posted().length, 0);
  assert.ok(h.logger.entries.some((entry) => entry.level === 'warn' && entry.data?.folder === path.join(h.folder, id)), 'the log says where it is');

  h.chats.send = send;
  const next = await recorded(h);
  refuse(next.id);
  await h.recordings.stop(next.id, 'pc');
  await h.recordings.settled();
  await nextStart();
  h.chats.send = send;
  assert.equal(await nextStart(), 1, 'before that it is still tried');
  assert.deepEqual(h.posted().map((message) => message.meta.recording), [{ id: next.id }]);
  assert.deepEqual(h.left(), [id]);
}));

test('a turn\'s sound that is in use when its words are known goes with the next clean-up', () => within(async (h) => {
  const files = h.s.files as unknown as { remove: (fileId: string) => Promise<boolean> };
  const remove = files.remove.bind(files);
  let busy = 0;
  files.remove = async (fileId) => (busy++ ? remove(fileId) : false);
  const { id } = await recorded(h);
  await h.recordings.stop(id, 'pc');
  await h.recordings.settled();
  assert.ok(busy > 0);
  h.clock.advance(3_600_000);
  await h.settleFiles();
  assert.equal(h.files(), 2, 'the sound and the transcript, no single turn');
}));

test('a turn nothing could hear is marked, and with none heard there is the sound and a plain word about it', () => within(async (h) => {
  const { id } = await recorded(h);
  while (!h.heard.length) await new Promise((resolve) => { setImmediate(resolve); });
  h.state.hear = () => { throw new WorkforceError('unavailable', 'no model'); };
  await h.recordings.speech(id, 'pc', part(2, 'Ben', 60_000));
  await h.recordings.stop(id, 'pc');
  await h.recordings.settled();
  assert.match(h.posted()[0]!.body, /One spoken part could not be turned into text; the transcript marks it\./);
  assert.match(h.read(h.posted()[0]!, /transcript\.md$/).toString('utf8'), /Ben: \[not understood\]/);
  const second = await recorded(h);
  await h.recordings.stop(second.id, 'pc');
  await h.recordings.settled();
  const message = h.posted().find((one) => one.body.includes('no transcript and no summary'))!;
  assert.equal(message.attachments.length, 1);
  assert.ok(h.timers.waited.filter((ms) => ms > 1000).every((ms) => ms === 60_000), 'after the end nobody waits longer than for one more try');
}));

test('a summary that fails leaves the recording with a plain word instead', () => within(async (h) => {
  h.state.summary = async () => { throw new WorkforceError('unavailable', 'no model'); };
  const { id } = await recorded(h);
  await h.recordings.stop(id, 'pc');
  await h.recordings.settled();
  assert.match(h.posted()[0]!.body, /No summary could be written; the transcript holds everything that was said\.$/);
}));

// Owner 20.12.2026: "Man soll am Handy auch aufnehmen können, wird dann vielleicht auch am PC gespeichert … Tag Medien.
// Speichere das irgendein Ordner" – a recording also lands in <workspace>/media/recordings on this PC and carries media tags.
test('a recording is also kept in the workspace\'s media folder on this PC and its files carry the media tags, still only for the chat\'s agents', () => within(async (h) => {
  const workspace = path.join(h.temp.dir, 'workspace');
  Object.assign(h.s.paths, { workspace });
  const { id } = await recorded(h);
  await h.recordings.stop(id, 'pc');
  await h.recordings.settled();
  const [message] = h.posted();
  const folder = path.join(workspace, 'media', 'recordings');
  const kept = readdirSync(folder).sort();
  assert.equal(kept.length, 2);
  const [sound, transcript] = [kept.find((name) => name.endsWith('.webm'))!, kept.find((name) => name.endsWith(' transcript.md'))!];
  assert.match(sound, /^Sales all \d{4}-\d{2}-\d{2} \d{2}\.\d{2}\.webm$/, 'named as in the chat');
  assert.deepEqual(readFileSync(path.join(folder, sound)), h.read(message!, /\.webm$/), 'the same sound as in the chat, with its length');
  assert.equal(readFileSync(path.join(folder, transcript), 'utf8'), h.read(message!, /transcript\.md$/).toString('utf8'));
  const media = new MediaRepo(h.db);
  const [soundFile, transcriptFile] = [message!.attachments.find((file) => /\.webm$/.test(file.name))!, message!.attachments.find((file) => /transcript\.md$/.test(file.name))!];
  assert.deepEqual(media.get(soundFile.fileId)?.tags, ['media', 'recording', 'meeting']);
  assert.deepEqual(media.get(transcriptFile.fileId)?.tags, ['media', 'recording', 'meeting', 'transcript']);
  assert.equal(media.get(soundFile.fileId)?.description, undefined, 'no words about what it holds: those are written by whoever listens');
  for (const file of [soundFile, transcriptFile]) {
    assert.equal(media.visibleTo(file.fileId, 'ag_jonas'), true);
    assert.equal(media.visibleTo(file.fileId, 'ag_lin'), false, 'the tags do not make it everyone\'s');
  }
}));

test('a second recording of the same minute gets its own name in the media folder; a folder that cannot be written costs only the copy', () => within(async (h) => {
  const workspace = path.join(h.temp.dir, 'workspace');
  Object.assign(h.s.paths, { workspace });
  for (let round = 0; round < 2; round++) {
    const callId = h.log.start(h.chat.id, PC);
    const { id } = await h.recordings.start(h.chat.id, callId, PC);
    await h.recordings.audio(id, 'pc', webm());
    if (round) await h.recordings.audio(id, 'pc', new Uint8Array(16).fill(1)); // another sound under the same name
    await h.recordings.stop(id, 'pc');
    await h.recordings.settled();
    h.log.end(callId, 'pc');
  }
  const kept = readdirSync(path.join(workspace, 'media', 'recordings')).sort();
  assert.equal(kept.length, 2, `two sounds, no transcript without words: ${kept.join(', ')}`);
  assert.ok(kept.some((name) => / \d{2}\.\d{2}\.webm$/.test(name)) && kept.some((name) => / \d{2}\.\d{2} 2\.webm$/.test(name)), kept.join(', '));

  Object.assign(h.s.paths, { workspace: path.join(h.temp.dir, 'blocked') });
  appendFileSync(path.join(h.temp.dir, 'blocked'), 'a file where the folder would be');
  const callId = h.log.start(h.chat.id, PC);
  const { id } = await h.recordings.start(h.chat.id, callId, PC);
  await h.recordings.audio(id, 'pc', webm());
  await h.recordings.stop(id, 'pc');
  await h.recordings.settled();
  assert.equal(h.posted().length, 3, 'the message came all the same');
  assert.ok(h.logger.entries.some((entry) => entry.message === 'call recording not copied into the media folder'));
}));

test('a crash after the message still brings the recording into the media folder at the next start, and nothing there twice', () => within(async (h) => {
  const workspace = path.join(h.temp.dir, 'workspace');
  Object.assign(h.s.paths, { workspace });
  const folder = path.join(workspace, 'media', 'recordings');
  const { id } = await recorded(h);
  let go = (): void => undefined;
  h.state.summary = () => new Promise<string>((resolve) => { go = () => resolve('too late'); }); // the app goes before the summary
  await h.recordings.stop(id, 'pc');
  while (!h.asked.length) await new Promise((resolve) => { setImmediate(resolve); });
  h.recordings.close();
  go();
  await h.recordings.settled();
  const log = path.join(h.folder, id, 'log.jsonl');
  const lines = readFileSync(log, 'utf8').split('\n');
  const posted = lines.findIndex((line) => line.startsWith('{"posted"'));
  assert.ok(posted >= 0 && lines.indexOf('{"kept":true}') > posted, 'its own line, after the message');
  // as if the app had crashed between the message and the copy: the line is not there, nor the transcript's copy and tags;
  // and the words in the log read differently now, which the copy does not take in: it is the message's own file
  const heard = lines.filter((line) => line.startsWith('{"heard"') && line.includes('"text":"')).length;
  assert.ok(heard > 0);
  writeFileSync(log, lines.filter((line) => line !== '{"kept":true}').map((line) => line.startsWith('{"heard"') ? line.replace('"text":"', '"text":"changed ') : line).join('\n'));
  const transcript = readdirSync(folder).find((name) => name.endsWith(' transcript.md'))!;
  rmSync(path.join(folder, transcript));
  const notes = h.posted()[0]!.attachments.find((file) => /transcript\.md$/.test(file.name))!.fileId;
  new MediaRepo(h.db).describe(notes, { tags: [] }, h.clock.now());
  assert.deepEqual(new MediaRepo(h.db).get(notes)?.tags ?? [], []);
  h.state.summary = async () => 'Written later.';
  h.recordings = h.make();
  assert.equal(await h.recordings.finishLeftOver(), 1);
  await h.recordings.settled();
  const [message, ...more] = h.posted();
  assert.equal(more.length, 0);
  const kept = readdirSync(folder).sort();
  assert.equal(kept.length, 2, `the sound once, the transcript made again: ${kept.join(', ')}`);
  assert.equal(readFileSync(path.join(folder, transcript), 'utf8'), h.read(message!, /transcript\.md$/).toString('utf8'));
  assert.deepEqual(readFileSync(path.join(folder, kept.find((name) => name.endsWith('.webm'))!)), h.read(message!, /\.webm$/));
  assert.deepEqual(new MediaRepo(h.db).get(message!.attachments.find((file) => /transcript\.md$/.test(file.name))!.fileId)?.tags, ['media', 'recording', 'meeting', 'transcript']);
  assert.match(message!.body, /Written later\.$/);
  assert.deepEqual(h.left(), []);
}));

test('a phone of the person\'s that is in the call records it: the recording is made and kept on this PC', () => within(async (h) => {
  const workspace = path.join(h.temp.dir, 'workspace');
  Object.assign(h.s.paths, { workspace });
  const phone = { key: 'dev_galaxy', name: 'Galaxy S23', signs: true as const };
  const callId = h.log.start(h.chat.id, phone);
  await assert.rejects(h.recordings.start(h.chat.id, callId, PC), /Join the call first/, 'only a device in the call');
  const { id } = await h.recordings.start(h.chat.id, callId, phone);
  assert.equal(h.sign(callId)?.id, id, 'the sign stands');
  await h.recordings.audio(id, 'dev_galaxy', webm());
  await assert.rejects(async () => h.recordings.audio(id, 'pc', webm()), /This recording has ended/, 'another device cannot write into it');
  await h.recordings.speech(id, 'dev_galaxy', part(1, 'Anna', 1000));
  await h.recordings.stop(id, 'dev_galaxy');
  await h.recordings.settled();
  const [message] = h.posted();
  assert.equal(message!.attachments.length, 2);
  assert.equal(readdirSync(path.join(workspace, 'media', 'recordings')).length, 2);
}));

test('only a streamed WebM without a length gets one; any other head stays as it is', () => {
  const head = webm();
  const patched = headWithDuration(head, 1234)!;
  assert.equal(patched.length, head.length + 7 + 11);
  assert.equal(headWithDuration(patched, 1234), undefined, 'it has one now');
  assert.equal(headWithDuration(webm([0x44, 0x89, 0x84, 0, 0, 0, 0]), 1), undefined);
  assert.equal(headWithDuration(new Uint8Array(0), 1), undefined);
  assert.equal(headWithDuration(Uint8Array.from(Buffer.from('ID3 not a webm')), 1), undefined);
  assert.equal(headWithDuration(head.subarray(0, 30), 1), undefined, 'a head cut off in its Info');
});

test('a recovered recording waits locally for its own chat, never the next chat at its number', () => within(async (h) => {
  const { id } = await recorded(h);
  h.recordings.close();
  await h.recordings.settled();
  const original = h.chats.get(h.chat.id)!.chatRef!;
  h.db.run('UPDATE conversations SET chat_ref = ? WHERE id = ?', ['replacement', h.chat.id]);
  const next = h.make();
  await next.finishLeftOver();
  await next.settled();
  assert.deepEqual(h.posted(), []);
  assert.deepEqual(h.left(), [id]);
  h.db.run('UPDATE conversations SET chat_ref = ? WHERE id = ?', [original, h.chat.id]);
  await next.finishLeftOver();
  await next.settled();
  assert.deepEqual(h.posted().map((line) => line.meta.chatRef), [original]);
  assert.deepEqual(h.left(), []);
  next.close();
}));

test('a chat change while files are stored keeps the recording on disk', () => within(async (h) => {
  const { id } = await recorded(h);
  const put = h.s.files.putPath.bind(h.s.files);
  h.s.files.putPath = async (...args) => {
    const file = await put(...args);
    h.db.run('UPDATE conversations SET chat_ref = ? WHERE id = ?', ['replacement', h.chat.id]);
    return file;
  };
  await h.recordings.stop(id, 'pc');
  await h.recordings.settled();
  assert.deepEqual(h.posted(), []);
  assert.deepEqual(h.left(), [id]);
}));

test('an older log with only a chat number stays on disk, even when that number still exists', () => within(async (h) => {
  const callId = h.log.start(h.chat.id, PC);
  const { id } = await h.recordings.start(h.chat.id, callId, PC);
  await h.recordings.audio(id, 'pc', webm());
  h.recordings.close();
  const log = path.join(h.folder, id, 'log.jsonl');
  const lines = readFileSync(log, 'utf8').split('\n');
  const first = JSON.parse(lines[0]);
  assert.ok(first.start.chatRef);
  delete first.start.chatRef;
  lines[0] = JSON.stringify(first);
  writeFileSync(log, lines.join('\n'));
  const next = h.make();
  assert.equal(await next.finishLeftOver(), 0);
  await next.settled();
  assert.deepEqual(h.posted(), []);
  assert.deepEqual(h.left(), [id]);
  next.close();
}));

test('recovery follows the original room to its new number and reads only that room for the transcript', () => within(async (h) => {
  const callId = h.log.start(h.chat.id, PC);
  const { id } = await h.recordings.start(h.chat.id, callId, PC);
  await h.recordings.audio(id, 'pc', webm());
  h.recordings.close();
  const ref = h.chats.get(h.chat.id)!.chatRef!;
  const moved = h.chats.create({ title: 'Sales', agentIds: ['ag_jonas'], createdBy: HUMAN_ID });
  h.db.run('UPDATE conversations SET chat_ref = ? WHERE id = ?', ['replacement', h.chat.id]);
  h.db.run('UPDATE conversations SET chat_ref = ? WHERE id = ?', [ref, moved.id]);
  h.say('From the replacement', callId);
  h.chats.send({ conversationId: moved.id, body: 'From the meeting', silent: true, authorId: 'ag_jonas', authorKind: 'agent', mentions: [], meta: { call: { id: callId } } as never });
  const next = h.make();
  assert.equal(await next.finishLeftOver(), 1);
  await next.settled();
  assert.deepEqual(h.posted(), []);
  const lines = h.chats.messages(moved.id, { limit: 20 }).filter((line) => line.meta.recording);
  assert.deepEqual(lines.map((line) => line.meta.chatRef), [ref]);
  const transcript = h.read(lines[0], /transcript/).toString();
  assert.match(transcript, /From the meeting/);
  assert.doesNotMatch(transcript, /From the replacement/);
  assert.deepEqual(h.left(), []);
  next.close();
}));
