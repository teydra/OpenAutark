// 7.1.15: a recording this PC cannot hear is heard by another PC of the same person (voice/linked-hearing.ts). Live 23.12.2026:
// a call had moved to the notebook, none of its ways gave words, and the spoken line went into the chat as a bare sound file –
// while the server beside it heard the very same recording in one second.
// Owns: these assertions, over two and three PCs with their own database, file store and Transcriber; the link carries JSON
// as the mesh does. Never: a model, a login or the network.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { WorkforceError } from '../../../src/shared/errors.ts';
import type { Message } from '../../../src/shared/model/chat.ts';
import type { DeviceCaps } from '../../../src/shared/model/devices.ts';
import { localSpeechModel } from '../../../src/shared/model/local-speech-models.ts';
import { DevicesRepo, type DeviceRecord } from '../../../src/runtime/devices/repo.ts';
import type { PeerHandler } from '../../../src/runtime/devices/rpc-peer.ts';
import { Blobs } from '../../../src/runtime/files/store.ts';
import { Dictation } from '../../../src/runtime/media/dictation.ts';
import { createNumbers } from '../../../src/runtime/numbers/index.ts';
import type { DeviceEntry, UserEntry } from '../../../src/runtime/numbers/types.ts';
import { storedHearing, storeHearing } from '../../../src/runtime/voice/hear-file.ts';
import { DEAF_MS, HEAR_METHOD, LINKED_MAX_BYTES, serveHearing, SHUT_MS, startHearingAnswers } from '../../../src/runtime/voice/linked-hearing.ts';
import type { LocalSpeech } from '../../../src/runtime/voice/local/service.ts';
import type { PlanTranscription } from '../../../src/runtime/voice/plan-transcribe.ts';
import { Transcriber } from '../../../src/runtime/voice/transcribe.ts';
import { setup } from '../models/harness.ts';
import { tempData, toneWav } from './local-fixture.ts';

const CANARY = localSpeechModel('canary-180m-flash-int8', 'stt')!;
const SPOKEN = 'Bitte ruf Lena an.';
const busy = () => new WorkforceError('unavailable', 'The way is busy.');
/** Whether the bytes of a recording are on this PC now. */
const soundOn = (pc: Pc, fileId: string) => existsSync(pc.services.files.path(fileId));

/** What a PC hears with: its words, a failure, or (absent) nothing set up. */
interface Ways { plan?: string | Error; local?: string | Error; old?: true }
interface Pc extends ReturnType<typeof setup> { id: string; stt: Transcriber; ways: Ways; heard: string[]; methods: Map<string, PeerHandler>; online: boolean; repo: DevicesRepo }

const row = (id: string, extra: Partial<DeviceRecord> = {}): DeviceRecord => ({
  id, name: id, kind: 'pc', role: 'home', fingerprint: `fp_${id}`, addresses: [], caps: {}, status: 'online', self: false, ...extra,
});

/** PCs of one person, linked with each other; `asked` holds every question between them, `limits` how long each may take. */
function office(t: TestContext, all: Record<string, Ways>) {
  const temp = tempData();
  t.after(temp.done);
  const asked: string[] = [];
  const limits: Array<number | undefined> = [];
  const pcs = new Map<string, Pc>();
  for (const [id, ways] of Object.entries(all)) {
    const h = setup();
    const repo = new DevicesRepo(h.db);
    for (const other of Object.keys(all)) repo.upsert(row(other, { self: other === id }));
    const heard: string[] = [];
    const answer = (way: string, given: string | Error) => { heard.push(way); if (given instanceof Error) throw given; return { text: given }; };
    const plan: PlanTranscription = async () => answer('plan', ways.plan!);
    const local = { sttModel: () => (ways.local === undefined ? undefined : CANARY), hostDecodes: () => false, hear: async () => answer('local', ways.local!) } as unknown as LocalSpeech;
    // read at every hearing: a way set up later in a test counts from then on
    const stt = new Transcriber({ services: () => h.services, local, systemLocale: () => 'de-AT', get plan() { return ways.plan === undefined ? undefined : plan; } });
    const files = new Blobs({ db: h.db, blobs: path.join(temp.dir, id), clock: h.clock, log: h.services.log, timers: { set: () => 0, clear() {} } });
    const methods = new Map<string, PeerHandler>();
    const devices = {
      online: (other: string) => pcs.get(other)?.online ?? true,
      call: async (other: string, method: string, params: unknown, signal?: AbortSignal, timeoutMs?: number) => {
        asked.push(`${id} > ${other} ${method}`);
        limits.push(timeoutMs);
        const handler = pcs.get(other)?.methods.get(method);
        if (!handler) throw new WorkforceError('not_found', `Unknown peer method ${method}`); // as rpc-peer.ts answers on an older PC
        return JSON.parse(JSON.stringify(await handler(JSON.parse(JSON.stringify(params)), id, signal ?? new AbortController().signal)));
      },
    };
    Object.assign(h.services, { stt, files, devices, secrets: { redact: (text: string) => text } });
    // what a PC says about itself reaches every other one as mesh.ts sends it; `old`: a version that never says whether it hears
    const updateSelf = ({ caps }: { caps: DeviceCaps }) => { if (!ways.old) for (const each of [repo, ...[...pcs.values()].map((pc) => pc.repo)]) each.patch(id, { caps }); };
    startHearingAnswers(h.services, { register: (method, handler) => { methods.set(method, handler); }, updateSelf });
    for (const other of pcs.values()) repo.patch(other.id, { caps: other.repo.get(other.id)!.caps });
    pcs.set(id, { ...h, id, stt, ways, heard, methods, online: true, repo });
  }
  const pc = (id: string) => pcs.get(id)!;
  /** A new recording on `id`: another length every time, so that none is answered from a text stored before. */
  let seconds = 1;
  const record = async (id: string) => (await pc(id).services.files.put(toneWav(seconds += 0.1), 'Utterance.wav', 'audio/wav')).id;
  return { pc, asked, limits, record };
}

test('a spoken line the notebook cannot hear gets its words from the server; the text stays with the recording on both', async (t) => {
  const { pc, asked, limits, record } = office(t, { notebook: { plan: busy() }, server: { plan: SPOKEN } });
  const fileId = await record('notebook');
  const heard = await pc('notebook').stt.transcribe({ fileId, live: true });
  assert.deepEqual(heard, { text: SPOKEN, by: 'linked', planMissed: true });
  assert.deepEqual(asked, [`notebook > server ${HEAR_METHOD}`]);
  assert.ok(limits[0]! <= 20_000, 'someone who speaks waits for these words');
  assert.ok(pc('server').services.files.get(fileId), 'the recording itself went along: its id is the sum of its bytes');
  assert.deepEqual([storedHearing(pc('notebook').db, fileId), storedHearing(pc('server').db, fileId)], [SPOKEN, SPOKEN]);
  assert.equal((await pc('notebook').stt.hearFile(fileId, { purpose: 'file' })).text, SPOKEN);
  assert.equal(asked.length, 1, 'asked once per recording');
});

test('the sound leaves the PC that was asked once it is heard; its entry stays, so the message that comes later finds it', async (t) => {
  const { pc, record } = office(t, { notebook: { plan: busy() }, server: { plan: SPOKEN } });
  const { files } = pc('server').services;
  const fileId = await record('notebook');
  await pc('notebook').stt.transcribe({ fileId, live: true });
  assert.deepEqual([soundOn(pc('server'), fileId), soundOn(pc('notebook'), fileId)], [false, true]);
  assert.equal((files as Blobs).cleanup.queued(), 0, 'no clean-up comes later and takes the entry: that would travel to the PC it belongs to');
  assert.ok(files.get(fileId));

  const known = await record('notebook'); // its message is on the server already, with the sound
  await files.put(await pc('notebook').services.files.read(known), 'Utterance.wav', 'audio/wav');
  await pc('notebook').stt.transcribe({ fileId: known, live: true });
  assert.equal(soundOn(pc('server'), known), true, 'what was there before stays');
});

test('two questions with the same recording at once: both get the words, and the sound goes after the last', async (t) => {
  const { pc, record } = office(t, { notebook: {}, desk: {}, server: { plan: SPOKEN } });
  const fileId = await record('notebook');
  await pc('desk').services.files.put(await pc('notebook').services.files.read(fileId), 'Utterance.wav', 'audio/wav');
  const both = await Promise.all([pc('notebook').stt.transcribe({ fileId }), pc('desk').stt.transcribe({ fileId })]);
  assert.deepEqual(both.map((one) => one.text), [SPOKEN, SPOKEN]);
  assert.equal(soundOn(pc('server'), fileId), false);
});

test('an older PC\'s marks read as plain words here; that its small model heard it comes along', async (t) => {
  const { pc, record } = office(t, { notebook: { plan: busy() }, server: { plan: busy(), local: 'Geh zur ⟦?Kasse|60%⟧ dort' } });
  const heard = await pc('notebook').stt.transcribe({ fileId: await record('notebook') });
  assert.deepEqual([heard.text, heard.by, heard.fallback], ['Geh zur Kasse dort', 'linked', true]);
});

test('a recording this PC has heard already, with who speaks and the notes on it: the PC that asks gets the words alone, also one from before the notes', async (t) => {
  const { pc, record } = office(t, { server: { plan: busy() } });
  const { services, heard, db } = pc('server');
  for (const [stored, words] of [
    ['<words by="Lena">Bitte ruf mich an.</words><words by="Tim">Morgen.</words><notes>"Morgen" 60 %, maybe "Montag"\nsounds tired</notes>', 'Bitte ruf mich an. Morgen.'],
    ['Geh zur ⟦?Kasse|60%⟧ dort', 'Geh zur Kasse dort'],
  ]) {
    const fileId = await record('server');
    storeHearing(services, fileId, stored!);
    assert.equal(storedHearing(db, fileId), stored);
    const ask = { dataBase64: Buffer.from(await services.files.read(fileId)).toString('base64'), name: 'Utterance.wav', mime: 'audio/wav' };
    for (const purpose of ['dictation', 'file']) assert.deepEqual(await serveHearing(services, { ...ask, purpose }), { text: words });
  }
  assert.deepEqual(heard, []);
});

test('a PC that is off is not asked; this PC\'s small model is the last way', async (t) => {
  const { pc, asked, record } = office(t, { notebook: { local: 'small words' }, server: { plan: SPOKEN } });
  pc('server').online = false;
  assert.deepEqual(await pc('notebook').stt.transcribe({ fileId: await record('notebook') }), { text: 'small words', by: 'local', small: true });
  assert.deepEqual(asked, []);
  pc('server').online = true;
  assert.equal((await pc('notebook').stt.transcribe({ fileId: await record('notebook') })).by, 'linked');
});

test('a PC that cannot hear, an older one or one with nothing set up, is left out for a while and is no better way missed', async (t) => {
  for (const older of [true, false]) {
    const { pc, asked, record } = office(t, { notebook: { local: 'small words' }, server: { old: true } });
    if (older) pc('server').methods.clear();
    assert.deepEqual(await pc('notebook').stt.transcribe({ fileId: await record('notebook') }), { text: 'small words', by: 'local', small: true });
    await pc('notebook').stt.transcribe({ fileId: await record('notebook') });
    assert.equal(asked.length, 1, 'the next line does not travel there again');
    pc('notebook').clock.advance(DEAF_MS + 1);
    await pc('notebook').stt.transcribe({ fileId: await record('notebook') });
    assert.equal(asked.length, 2);
  }
});

test('a PC whose link does not open the question is tried again soon', async (t) => {
  const { pc, asked, record } = office(t, { notebook: { local: 'small words' }, server: { old: true } });
  pc('server').methods.set(HEAR_METHOD, async () => { throw new WorkforceError('forbidden', 'Not over this link.'); });
  for (const [wait, count] of [[0, 1], [SHUT_MS - 1, 1], [2, 2]] as const) {
    pc('notebook').clock.advance(wait);
    await pc('notebook').stt.transcribe({ fileId: await record('notebook') });
    assert.equal(asked.length, count);
  }
});

test('a voice message nobody can hear is given up at once; a PC that was only busy is asked again later', async (t) => {
  const { pc, asked, record } = office(t, { notebook: {}, server: { old: true } });
  const { services, clock } = pc('notebook');
  const waits: number[] = [];
  const dictation = new Dictation({ services: () => services, later: (_run, ms) => { waits.push(ms); } });
  const arrives = async (id: string, settled: () => boolean) => {
    const ref = services.files.get(await record('notebook'))!;
    dictation.onMessage({ id, conversationId: 'c1', authorKind: 'human', kind: 'text', state: 'final', body: '', attachments: [{ fileId: ref.id, name: ref.name, mime: ref.mime, size: ref.size }] } as unknown as Message);
    assert.equal(dictation.busy(), true);
    const until = Date.now() + 30_000; // a loaded PC takes its time; a hearing that is done ends the wait at once
    while (!settled() && Date.now() < until) await new Promise((resolve) => setTimeout(resolve, 5));
  };
  await arrives('m1', () => !dictation.busy());
  assert.deepEqual([asked.length, waits.length, dictation.busy()], [1, 0, false]);
  pc('server').ways.plan = busy();
  clock.advance(DEAF_MS + 1);
  await arrives('m2', () => waits.length > 0);
  assert.deepEqual([asked.length, waits.length], [2, 1]);
});

test('a PC that only failed this once is asked again with the next line, and the small model\'s words say so', async (t) => {
  const { pc, asked, record } = office(t, { notebook: { local: 'small words' }, server: { plan: busy() } });
  assert.deepEqual(await pc('notebook').stt.transcribe({ fileId: await record('notebook') }), { text: 'small words', by: 'local', small: true, fallback: true });
  pc('server').ways.plan = SPOKEN;
  assert.equal((await pc('notebook').stt.transcribe({ fileId: await record('notebook') })).by, 'linked');
  assert.equal(asked.length, 2);
});

test('the question ends at the PC that was asked: it asks no third one, and two that ask each other both come to an end', { timeout: 20_000 }, async (t) => {
  const three = office(t, { notebook: {}, server: {}, desk: { plan: SPOKEN } });
  assert.equal((await three.pc('notebook').stt.transcribe({ fileId: await three.record('notebook') })).text, SPOKEN);
  assert.ok(three.asked.length && three.asked.every((line) => line.startsWith('notebook > ')), three.asked.join(' | '));

  const two = office(t, { notebook: { plan: busy() }, server: { plan: busy() } });
  const fileId = await two.record('notebook');
  await two.pc('server').services.files.put(await two.pc('notebook').services.files.read(fileId), 'Utterance.wav', 'audio/wav');
  const both = await Promise.allSettled([two.pc('notebook').stt.transcribe({ fileId }), two.pc('server').stt.transcribe({ fileId })]);
  assert.deepEqual(both.map((one) => one.status), ['rejected', 'rejected']);
  assert.deepEqual([...two.asked].sort(), [`notebook > server ${HEAR_METHOD}`, `server > notebook ${HEAR_METHOD}`]);
});

test('"local" and "off" send nothing to another PC', async (t) => {
  for (const [stt, state] of [['local', 'missing'], ['off', 'off']] as const) {
    const { pc, asked, record } = office(t, { notebook: {}, server: { plan: SPOKEN } });
    pc('notebook').settings.update({ routing: { stt } });
    await assert.rejects(pc('notebook').stt.transcribe({ fileId: await record('notebook') }), WorkforceError);
    assert.deepEqual([asked, pc('notebook').stt.state()], [[], state], stt);
  }
});

test('only the person\'s own PCs: not an employee\'s, the employer\'s or another CEO\'s', async (t) => {
  const { pc, asked, record } = office(t, { notebook: {}, two: { old: true }, lena: { plan: SPOKEN }, max: { plan: SPOKEN }, boss: { plan: SPOKEN } });
  const { db, clock, bus, repo } = pc('notebook');
  repo.upsert(row('max', { personId: 'per_max' }));
  repo.upsert(row('boss', { joinedAs: 'employee' }));
  const user = (n: number, ref: string): UserEntry => ({ n, kind: 'human', name: ref, role: 'ceo', ref, status: 'active', addedAt: n });
  const device = (n: number, owner: number, ref: string): DeviceEntry => ({ n, user: owner, kind: 'pc', name: ref, key: `key_${ref}`, commOnly: false, addedAt: 100 + n, ref });
  createNumbers({ db, clock, bus, stampIds: true }).join({ users: [user(1, 'human'), user(2, 'per_lena')], devices: [device(1, 1, 'notebook'), device(2, 1, 'two'), device(3, 2, 'lena')] }, { user: 1, device: 1 });
  for (const [id, n] of [['two', 1], ['lena', 2]] as const) db.run('UPDATE devices SET user_n = ? WHERE id = ?', [n, id]);
  await assert.rejects(pc('notebook').stt.transcribe({ fileId: await record('notebook') }));
  assert.deepEqual(asked, [`notebook > two ${HEAR_METHOD}`]);
  let opened: readonly string[] = [];
  startHearingAnswers(pc('notebook').services, { register: (_method, _handler, kinds) => { opened = kinds; }, updateSelf: () => undefined });
  assert.deepEqual(opened, ['ceo'], 'and none of them reaches the question here');
});

test('a recording too large for one message between PCs stays here; the largest that fits goes', async (t) => {
  const { pc, asked, limits } = office(t, { notebook: {}, server: { plan: SPOKEN } });
  const files = pc('notebook').services.files;
  /** An Ogg by its first bytes: without them the store takes it for text. */
  const talk = (size: number) => { const bytes = new Uint8Array(size).fill(7); bytes.set(Buffer.from('OggS')); return files.put(bytes, 'talk.ogg', 'audio/ogg'); };
  const large = await talk(LINKED_MAX_BYTES + 1);
  await assert.rejects(pc('notebook').stt.hearFile(large.id, { purpose: 'file' }), WorkforceError);
  assert.deepEqual(asked, []);
  const fits = await talk(LINKED_MAX_BYTES);
  assert.equal((await pc('notebook').stt.hearFile(fits.id, { purpose: 'file' })).text, SPOKEN);
  assert.ok(limits[0]! > 20_000, 'an agent that reads a file can wait longer');
  assert.ok(Math.ceil(LINKED_MAX_BYTES / 3) * 4 < 7 * 1024 * 1024, 'as base64 under the room of one frame (devices/sync/paths.ts)');
});

test('two PCs where nothing hears: missing before the first tap, and nothing is asked; a way set up on the other one counts at once, and its end too', async (t) => {
  const { pc, asked, record } = office(t, { notebook: {}, server: {} });
  const { stt } = pc('notebook');
  assert.equal(stt.state(), 'missing');
  await assert.rejects(stt.transcribe({ fileId: await record('notebook') }), /Speech to text is not set up yet/);
  assert.deepEqual(asked, []);
  pc('server').ways.plan = SPOKEN;
  pc('server').services.bus.emit('models.updated', []);
  assert.equal(stt.state(), 'ready');
  assert.equal((await stt.transcribe({ fileId: await record('notebook') })).text, SPOKEN);
  pc('server').ways.plan = undefined;
  pc('server').services.bus.emit('account.removed', { id: 'plan' });
  assert.equal(stt.state(), 'missing');
});

test('a PC that could not hear and now says it does is asked again at once, not after its rest', async (t) => {
  const { pc, record } = office(t, { notebook: {}, server: { old: true } });
  const { stt } = pc('notebook');
  await assert.rejects(stt.transcribe({ fileId: await record('notebook') }));
  assert.equal(stt.state(), 'missing');
  pc('server').ways.plan = SPOKEN;
  pc('notebook').repo.patch('server', { caps: { hears: true } });
  assert.equal(stt.state(), 'ready');
  assert.equal((await stt.transcribe({ fileId: await record('notebook') })).text, SPOKEN);
});

test('an older PC does not say whether it hears: speech to text is ready while it is online, and missing once it said it cannot', async (t) => {
  const { pc, record } = office(t, { notebook: {}, server: { old: true } });
  const { stt } = pc('notebook');
  assert.equal(stt.state(), 'ready');
  pc('server').online = false;
  assert.equal(stt.state(), 'missing');
  pc('server').online = true;
  await assert.rejects(stt.transcribe({ fileId: await record('notebook') }), /Speech to text is not set up yet/, 'what is missing here, not what the other PC answered');
  assert.equal(stt.state(), 'missing');
});

test('a question that is no recording is refused before anything is stored or heard', async (t) => {
  const { pc } = office(t, { server: { plan: SPOKEN } });
  const { services, heard, db } = pc('server');
  const good = { dataBase64: Buffer.from(toneWav(1)).toString('base64'), name: 'Utterance.wav', mime: 'audio/wav', purpose: 'dictation' };
  const wrong: unknown[] = [undefined, 'x', {}, { ...good, dataBase64: 7 }, { ...good, dataBase64: '§§' }, { ...good, mime: 'text/html' }, { ...good, purpose: 'else' }, { ...good, name: null }, { ...good, dataBase64: 'A'.repeat(LINKED_MAX_BYTES * 2) }];
  for (const params of wrong) await assert.rejects(serveHearing(services, params), (error: unknown) => (error as WorkforceError).code === 'bad_request');
  assert.deepEqual([heard, db.get<{ n: number }>('SELECT COUNT(*) AS n FROM files', [])?.n], [[], 0]);
  assert.deepEqual(await serveHearing(services, good), { text: SPOKEN });
});

test('an answer that is no hearing is a failure, not an empty line', async (t) => {
  const { pc, record } = office(t, { notebook: { local: 'small words' }, server: {} });
  for (const answer of [null, 'words', { words: [] }, { text: 7 }]) {
    pc('server').methods.set(HEAR_METHOD, async () => answer);
    assert.equal((await pc('notebook').stt.transcribe({ fileId: await record('notebook') })).by, 'local');
  }
});
