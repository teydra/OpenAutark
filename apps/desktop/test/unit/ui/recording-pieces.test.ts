// 7.1.36: the recording window repeats only a numbered piece lost on its way to the PC, in place and with a limit.
// Owns: these assertions. Never: real time, sound devices or a PC (the actual files are checked in recording.test.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LOST_TEXT } from '../../../src/ui/lib/rpc-error.ts';
import { RecordingFeed } from '../../../src/ui/meeting/recording-feed.ts';
import { recordingPieces } from '../../../src/ui/meeting/recording-pieces.ts';

const flush = () => new Promise<void>((done) => setImmediate(done));
const never = () => new Promise<void>(() => {});
const lost = () => Promise.reject(new Error(LOST_TEXT));

function page(reply: (n: number) => Promise<void>, numbered?: boolean) {
  const calls: Array<{ method: string; input: { id: string; piece?: number; data?: string } }> = [];
  const call = (method: string, input: typeof calls[number]['input']) => reply(calls.push({ method, input }));
  const send = recordingPieces(call as unknown as Parameters<typeof recordingPieces>[0], 'rec', numbered);
  return { calls, send };
}

test('a change of way silently loses a request: even the last queued sound waits for it, then comes in order', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { calls, send } = page(async (n) => { if (n === 1) return never(); }, true);
  const errors: unknown[] = [];
  const feed = new RecordingFeed({ ...send, failed: (error) => { errors.push(error); } });
  feed.sound(async () => Uint8Array.of(1));
  feed.sound(async () => Uint8Array.of(2));
  const finished = feed.end();
  await flush();
  t.mock.timers.tick(4999);
  await flush();
  assert.equal(calls.length, 1);
  t.mock.timers.tick(1);
  await finished;
  assert.deepEqual(calls.map(({ input }) => [input.piece, input.data]), [[1, 'AQ=='], [1, 'AQ=='], [2, 'Ag==']]);
  assert.deepEqual(errors, []);
});

test('the first answer arrives while its repeat hangs: no third try, no second wait', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let done = () => {};
  const first = new Promise<void>((resolve) => { done = resolve; });
  const { calls, send } = page((n) => n === 1 ? first : never(), true);
  const sent = send.speech({ turn: 1, name: 'Anna', at: 100, done: true });
  await flush();
  t.mock.timers.tick(5000);
  await flush();
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0], calls[1]);
  done();
  await sent;
  t.mock.timers.tick(20_000);
  assert.equal(calls.length, 2);
});

test('an older PC gets the old request once, and a refusal is never a loss', async () => {
  const older = page(lost);
  await assert.rejects(older.send.audio('AAAA'), { message: LOST_TEXT });
  assert.deepEqual(older.calls, [{ method: 'calls.recordAudio', input: { id: 'rec', data: 'AAAA' } }]);
  const now = page(async () => { throw new Error('The disk is full.'); }, true);
  await assert.rejects(now.send.audio('AAAA'), /disk is full/);
  assert.equal(now.calls.length, 1);
});

for (const silent of [true, false]) test('three losses in a row end the recording once: ' + (silent ? 'no answer' : 'broken link'), async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { calls, send } = page(silent ? never : lost, true);
  const errors: unknown[] = [];
  const feed = new RecordingFeed({ ...send, failed: (error) => { errors.push(error); } });
  feed.sound(async () => Uint8Array.of(1));
  feed.sound(async () => Uint8Array.of(2));
  const ended = feed.end();
  await flush();
  for (let i = 0; i < 3; i++) {
    t.mock.timers.tick(silent ? 5000 : 500);
    await flush();
  }
  await ended;
  assert.deepEqual(calls.map(({ input }) => input.piece), [1, 1, 1]);
  assert.equal(errors.length, 1);
  assert.match(String(errors[0]), silent ? /did not answer/ : /was lost/);
});
