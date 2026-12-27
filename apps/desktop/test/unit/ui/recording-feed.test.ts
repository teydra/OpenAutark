// C38: what a recording window sends (ui/meeting/recording-feed.ts): everything in order, a person's turn in pieces of about
// a second with one number and one name, two people at once as two turns, a turn closed when its person is muted or leaves,
// and nothing more after the first failure.
// Owns: these assertions. Never: how a turn is cut (turns.test.ts), audio nodes (window tests), the runtime (recording.test.ts).

import assert from 'node:assert/strict';
import test from 'node:test';
import { RecordingFeed, TRACK_BACKLOG, type TrackOf } from '../../../src/ui/meeting/recording-feed.ts';

type Sent = { audio: string } | { turn: number; name: string; at: number; data?: string; done?: boolean };
const BLOCK = 100; // ms

/** 100 ms of a 200 Hz tone, or of near silence. */
function block(loud: boolean): Uint8Array {
  const pcm = new Int16Array(16 * BLOCK);
  for (let i = 0; i < pcm.length; i++) pcm[i] = Math.round(Math.sin(i / 16_000 * 2 * Math.PI * 200) * (loud ? 9_000 : 12));
  return new Uint8Array(pcm.buffer);
}

function rig(fail?: (sent: Sent) => boolean) {
  const sent: Sent[] = [];
  const failures: unknown[] = [];
  const take = async (one: Sent) => { if (fail?.(one)) throw new Error('disk'); sent.push(one); };
  const feed = new RecordingFeed({ audio: (audio) => take({ audio }), speech: (part) => take(part), failed: (error) => { failures.push(error); } });
  /** `ms` of somebody speaking or being quiet from `at` on; returns where it ends. */
  const say = (key: string, at: number, ms: number, loud = true) => { for (let t = at; t < at + ms; t += BLOCK) feed.speak(key, key, block(loud), t); return at + ms; };
  const turns = () => sent.filter((one) => 'turn' in one);
  return { feed, sent, failures, say, turns };
}
const bytes = (data = '') => Buffer.from(data, 'base64').byteLength;

test('a turn goes out about once a second under one number, and its last piece says so', async () => {
  const { feed, say, turns } = rig();
  let at = say('Ann', 0, 1_000, false);
  at = say('Ann', at, 4_000);
  say('Ann', at, 4_000, false);
  await feed.end();
  const parts = turns();
  assert.ok(parts.length >= 4 && parts.length <= 8, `${parts.length} pieces for about 5 s`);
  assert.deepEqual([...new Set(parts.map((part) => part.turn))].length, 1);
  assert.deepEqual(parts.map((part) => !!part.done), parts.map((_, i) => i === parts.length - 1), 'only the last one is done');
  assert.ok(parts.every((part) => part.name === 'Ann'));
  const total = parts.reduce((sum, part) => sum + bytes(part.data), 0);
  assert.ok(total >= 4 * 32_000 && total < 8 * 32_000, `${total} bytes: the speech, not the quiet around it`);
});

test('two people at once are two turns; a muted or gone person ends theirs at once', async () => {
  const { feed, say, turns } = rig();
  say('Ann', 0, 1_000, false);
  say('Ben', 0, 1_000, false);
  for (let at = 1_000; at < 3_000; at += BLOCK) { say('Ann', at, BLOCK); say('Ben', at, BLOCK); }
  feed.pause('Ann');
  feed.pause('Ann'); // nothing open: nothing sent
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(turns().filter((part) => part.done).map((part) => part.name), ['Ann']);
  await feed.end();
  const done = turns().filter((part) => part.done);
  assert.deepEqual(done.map((part) => part.name), ['Ann', 'Ben']);
  assert.notEqual(done[0].turn, done[1].turn);
});

test('pieces of sound arrive in the order they were recorded, also when one is read late', async () => {
  const { feed, sent } = rig();
  feed.sound(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); return new Uint8Array([1]); });
  feed.sound(async () => new Uint8Array());
  feed.sound(async () => new Uint8Array([2]));
  await feed.end();
  assert.deepEqual(sent, [{ audio: 'AQ==' }, { audio: 'Ag==' }]);
});

test('the first failure is reported once and nothing is sent after it', async () => {
  let calls = 0;
  const { feed, sent, failures, say } = rig(() => ++calls === 2);
  feed.sound(async () => new Uint8Array([1]));
  feed.sound(async () => new Uint8Array([2]));
  feed.sound(async () => new Uint8Array([3]));
  say('Ann', 0, 3_000);
  await feed.end();
  assert.deepEqual(sent, [{ audio: 'AQ==' }]);
  assert.equal(failures.length, 1);
  assert.equal(calls, 2);
});

const anna: TrackOf = { n: 1, name: 'Ann', at: 0 }, ben: TrackOf = { n: 2, name: 'Ben', at: 0 };
const one = (byte: number) => async () => Uint8Array.of(byte);
const audios = (sent: Sent[]) => sent.map((part) => 'audio' in part ? part.audio : '').filter(Boolean).sort();

test('a speaker\'s own file that hangs holds up neither sound, speech nor the end; it counts as not whole', async () => {
  const { feed, sent, say, failures } = rig();
  feed.track(1, () => new Promise<Uint8Array>(() => {}), anna);
  feed.sound(one(1));
  say('Ann', 0, 2_000);
  await feed.end();
  assert.ok(sent.some((part) => 'audio' in part) && sent.some((part) => 'turn' in part && part.done));
  assert.deepEqual(await feed.tracksEnd(5), [1]);
  assert.equal(failures.length, 0);
});

test('a speaker\'s own file that fails ends there: the recording and the other files go on', async () => {
  const { feed, sent, failures } = rig((part) => 'audio' in part && part.audio === 'AQ==');
  feed.track(1, one(1), anna);
  feed.track(1, one(2), anna);
  feed.track(1, one(3), ben);
  feed.sound(one(4));
  await feed.end();
  assert.deepEqual(await feed.tracksEnd(1_000), [1]);
  feed.track(1, one(5), anna);
  assert.deepEqual(audios(sent), ['Aw==', 'BA==']);
  assert.equal(failures.length, 0);
});

test('a slow link: what waits of the files is bounded, and what was taken before still goes out', async () => {
  const { feed, sent } = rig();
  feed.track(TRACK_BACKLOG - 1, one(1), anna);
  feed.track(2, one(2), ben);
  feed.track(1, one(3), ben); // after a gap it would not play
  feed.track(1, one(4), anna);
  assert.deepEqual(await feed.tracksEnd(1_000), [2]);
  assert.deepEqual(audios(sent), ['AQ==', 'BA==']);
});

test('14.1.39: a speaker\'s own file waits while sound is still on its way', async () => {
  const sent: string[] = [];
  let go = () => {};
  const feed = new RecordingFeed({
    audio: async (data, track) => { sent.push(track ? 'file ' + data : data); if (!track) await new Promise<void>((resolve) => { go = resolve; }); },
    speech: async () => {}, failed: () => {},
  });
  feed.sound(one(1));
  feed.track(1, one(2), anna);
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.deepEqual(sent, ['AQ==']);
  go();
  assert.deepEqual(await feed.tracksEnd(1_000), []);
  assert.deepEqual(sent, ['AQ==', 'file Ag==']);
});
