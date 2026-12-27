// 7.1.36: the recording window repeats only a numbered piece lost on its way to the PC, in place and with a limit.
// Owns: these assertions. Never: real time, sound devices or a PC (the actual files are checked in recording.test.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LOST_TEXT } from '../../../src/ui/lib/rpc-error.ts';
import { leaveCall } from '../../../src/ui/chat/call/lost-pc.ts';
import { beforeLeaving, recordingEnd } from '../../../src/ui/meeting/recording-end.ts';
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

function ending(callId: string, end: () => Promise<number>, numbered = true) {
  const calls: string[] = [];
  const errors: unknown[] = [];
  const call = (async (method: string) => { calls.push(method); return { ok: true }; }) as Parameters<typeof leaveCall>[0];
  const recording = recordingEnd(callId, 'r', numbered, {
    call, end, close: () => {}, ended: () => { calls.push('ended'); }, tellEnd: (error) => { errors.push(error); },
  });
  return { ...recording, calls, errors, leave: (id = callId, dropped = false) => leaveCall(call, id, dropped) };
}

test('End does not wait for another call, a failed start or an older PC', async () => {
  const now = ending('live', async () => 400);
  const old = ending('old', async () => 400, false);
  assert.equal(beforeLeaving('old'), undefined);
  const other = now.leave('other');
  const dropped = now.leave('live', true);
  const legacy = old.leave();
  assert.deepEqual(now.calls, ['calls.end', 'calls.end'], 'both asks went at once');
  assert.deepEqual(old.calls, ['calls.end']);
  await Promise.all([other, dropped, legacy, old.finish(true), now.finish(false)]);
  assert.deepEqual(old.calls, ['calls.end', 'ended'], 'an older PC still stops on leave');
  assert.equal(beforeLeaving('live'), undefined);
});

test('Stop already waits for the browser: End shares its last pieces, and the next recording keeps its Stop', async () => {
  let last = () => {};
  const old = ending('same', () => new Promise<number>((resolve) => { last = () => resolve(123); }));
  const stopped = old.finish(false);
  const left = old.leave();
  assert.deepEqual(old.calls, ['ended']);
  const next = ending('same', async () => 300);
  last();
  await Promise.all([stopped, left]);
  assert.deepEqual(old.calls, ['ended', 'calls.recordStop', 'calls.end']);
  await next.leave();
  assert.deepEqual(next.calls, ['ended', 'calls.recordStop', 'calls.end']);
  assert.equal(beforeLeaving('same'), undefined);
});

test('a recorder that never stops cannot hold a hang-up past seven seconds', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const r = ending('stuck', () => new Promise<number>(() => {}));
  const left = r.leave();
  t.mock.timers.tick(6999);
  await flush();
  assert.deepEqual(r.calls, ['ended']);
  t.mock.timers.tick(1);
  await left;
  assert.deepEqual(r.calls, ['ended', 'calls.end']);
  assert.equal(beforeLeaving('stuck'), undefined);
  assert.equal(r.errors.length, 1);
  assert.match(String(r.errors[0]), /may be missing/);
});

test('the last piece fails: say it once and let the call end anyway', async () => {
  const r = ending('failed', async () => 400);
  r.feed.sound(async () => { throw new Error('No last bytes'); });
  await r.leave();
  assert.deepEqual(r.calls, ['ended', 'calls.recordStop', 'calls.end']);
  assert.equal(r.errors.length, 1);
  assert.match(String(r.errors[0]), /No last bytes/);
  assert.equal(beforeLeaving('failed'), undefined);
});

test('each speaker\'s own file has a count of its own, beside the one for sound and speech', async () => {
  const { calls, send } = page(async () => {}, true);
  const track = (n: number) => ({ n, name: 'Anna', at: 0 });
  await send.audio('AA==');
  await send.audio('AA==', track(1));
  await send.audio('AA==', track(2));
  await send.audio('AA==', track(1));
  await send.speech({ turn: 1, name: 'Anna', at: 0 });
  assert.deepEqual(calls.map(({ input }) => input.piece), [1, 1, 1, 2, 2]);
});

test('leaving while a speaker\'s file still waits: the stop goes out before the hang-up gives up, and names it', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const calls: Array<[string, unknown]> = [];
  const call = (async (method: string, input: unknown) => { calls.push([method, input]); return { ok: true }; }) as Parameters<typeof leaveCall>[0];
  const recording = recordingEnd('slow', 'r', true, { call, end: async () => 400, close: () => {}, ended: () => {}, tellEnd: () => {} });
  recording.feed.track(1, () => new Promise<Uint8Array>(() => {}), { n: 3, name: 'Anna', at: 0 });
  const left = leaveCall(call, 'slow', false);
  await flush();
  t.mock.timers.tick(4999);
  await flush();
  assert.deepEqual(calls, []);
  t.mock.timers.tick(1);
  await left;
  assert.deepEqual(calls, [['calls.recordStop', { id: 'r', durationMs: 400, short: [3] }], ['calls.end', { callId: 'slow' }]]);
});

test('14.1.39: sound that fails on the way out: the stop still names the speakers\' files that are not whole', async () => {
  const calls: Array<[string, unknown]> = [];
  const call = (async (method: string, input: unknown) => { if (method === 'calls.recordAudio') throw new Error('gone'); calls.push([method, input]); return { ok: true }; }) as Parameters<typeof leaveCall>[0];
  const recording = recordingEnd('broke', 'r', true, { call, end: async () => { recording.feed.sound(async () => Uint8Array.of(1)); return 400; }, close: () => {}, ended: () => {}, tellEnd: () => {} });
  recording.feed.track(1, () => new Promise<Uint8Array>(() => {}), { n: 3, name: 'Anna', at: 0 });
  await assert.rejects(recording.finish(false), /gone/);
  await flush();
  assert.deepEqual(calls, [['calls.recordStop', { id: 'r', short: [3] }]]);
});
