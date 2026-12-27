// The conversations that read the words after "Hey Autark" while the ChatGPT plan cannot (src/runtime/calls/spoken-stand-in.ts),
// and when they are asked (spoken-model.ts): one for each question, one that waits open for the next, none after
// STAND_IN_IDLE_MS, never one that costs money, and no question waits longer than its time; what a locked phone or a doubtful take needs
// besides comes with the question, and a field left empty is the careful answer. What the model really says and how fast is
// measured in test/live/spoken-reading-eval.ts --stand-in.
// Owns: these assertions only. Never: a model, a process or a login.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nameModel, spokenModel, TOTAL_MS } from '../../../src/runtime/calls/spoken-model.ts';
import { nameInput } from '../../../src/runtime/calls/spoken-name.ts';
import { readingInput, readingOf, readingRules, type ReadingAsk } from '../../../src/runtime/calls/spoken-reading.ts';
import { createStandIn, STAND_IN_IDLE_MS, STAND_IN_SCHEMA, STAND_IN_SYSTEM, standInInput, standInOf, STARTS_MS, stopStandIn } from '../../../src/runtime/calls/spoken-stand-in.ts';
import type { ChatOpener } from '../../../src/runtime/decision/engine-runner.ts';

const NOW = Date.parse('2026-12-25T09:00:00Z');
const ask: ReadingAsk = { words: 'Call Thomas.', places: [{ kind: 'chat', id: 'thomas', name: 'Thomas', label: 'Thomas (1:1)' }], now: NOW, zone: 'Europe/Vienna' };
const empty = { want: 'talk', to: '', second: '', at: '', sure: 0.9, risk: '', called: '', meant: '' };

/** Conversations that answer when told to, and timers that run when told to. */
function setup(says: (input: string) => unknown = () => empty) {
  const chats: Array<{ request: Parameters<ChatOpener>[0]; opened: number; closed: number; asked: string[]; limits: Array<{ signal?: AbortSignal; deadlineMs?: number }> }> = [];
  const waiting: Array<() => void> = [];
  let slow = false;
  let age: number | undefined = STARTS_MS;
  const opener = ((request) => {
    const chat: (typeof chats)[number] = { request, opened: 0, closed: 0, asked: [], limits: [] };
    chats.push(chat);
    return {
      open: () => { chat.opened += 1; }, close: () => { chat.closed += 1; }, route: () => undefined, openFor: () => age,
      say: async ({ input, signal, deadlineMs }) => {
        chat.asked.push(input);
        chat.limits.push({ signal, deadlineMs });
        if (slow) await new Promise<void>((resolve) => waiting.push(resolve));
        const said = says(input);
        if (said instanceof Error) throw said;
        return { text: '', structured: said, by: 'claude:claude-haiku-5-5', kept: true };
      },
    };
  }) as ChatOpener;
  const timers = new Map<number, { run: () => void; ms: number }>();
  let next = 0;
  const standIn = createStandIn(opener, { set: (run, ms) => { timers.set(++next, { run, ms }); return next; }, clear: (handle) => { timers.delete(handle as number); } });
  return {
    chats, standIn, timers,
    aged: (ms: number | undefined) => { age = ms; },
    hold: () => { slow = true; }, free: () => { slow = false; for (const go of waiting.splice(0)) go(); },
    quiet: () => { for (const [handle, one] of [...timers]) { timers.delete(handle); one.run(); } },
  };
}

/** Of each conversation, in the order they opened: how many questions it got, and whether it is closed. */
const seen = (chats: ReturnType<typeof setup>['chats']) => chats.map((chat) => [chat.asked.length, chat.closed > 0]);

test('the question for the name opens the conversation the first command runs in; the next one opens at the start of that command', async () => {
  const s = setup();
  s.standIn.warm();
  assert.deepEqual(seen(s.chats), [[0, false]], 'opened before anything is read');
  assert.equal(s.chats[0]!.opened, 1);
  assert.deepEqual(s.chats[0]!.request, { purpose: 'spoken', system: STAND_IN_SYSTEM, effort: 'low', schema: STAND_IN_SCHEMA, needs: { structured: true }, label: 'spoken reading', allowPaid: false });
  s.hold();
  const asked = s.standIn.ask(ask, 5_000);
  assert.deepEqual(seen(s.chats), [[1, false], [0, false]], 'while the answer is still on its way');
  s.free();
  assert.equal(readingOf(await asked, ask)?.want, 'talk');
  assert.deepEqual(seen(s.chats), [[1, true], [0, false]]);
  assert.deepEqual(s.chats[0]!.asked, [readingInput(ask)], 'without a rule of its own a question is the same as on the plan');
});

test('no conversation gets a second question, so what was said near a locked phone never stands beside the next command', async () => {
  const s = setup();
  for (const words of ['Give them my address.', 'Call Thomas.', 'Never mind.']) await s.standIn.ask({ ...ask, words }, 5_000);
  s.hold();
  const both = [s.standIn.ask(ask, 5_000), s.standIn.ask(ask, 5_000)]; // at the same time
  s.free();
  await Promise.all(both);
  assert.deepEqual(seen(s.chats), [[1, true], [1, true], [1, true], [1, true], [1, true], [0, false]], 'and only one waits');
});

test('while the process of a question may still be starting, the next one opens after its answer, not beside it', async () => {
  const first = setup(); // nothing waited
  first.hold();
  const asked = first.standIn.ask(ask, 5_000);
  assert.deepEqual([seen(first.chats), first.chats[0]!.opened], [[[1, false]], 1]);
  first.free();
  await asked;
  assert.deepEqual(seen(first.chats), [[1, true], [0, false]]);
  for (const age of [STARTS_MS - 1, undefined]) { // opened just now at the name, or its process has ended since
    const s = setup();
    s.standIn.warm();
    s.aged(age);
    s.hold();
    const said = s.standIn.ask(ask, 5_000);
    assert.deepEqual([seen(s.chats), s.chats[0]!.opened], [[[1, false]], 2]);
    s.free();
    await said;
    assert.deepEqual(seen(s.chats), [[1, true], [0, false]]);
  }
});

test('each question for a name asks the one that waits to open again: it may have found no model before', () => {
  const s = setup();
  s.standIn.warm();
  s.standIn.warm();
  assert.deepEqual([s.chats.length, s.chats[0]!.opened], [1, 2]);
});

test('the time of a question ends its wait, also when its conversation never gets to it', async () => {
  const s = setup();
  s.hold();
  const alive = setInterval(() => {}, 1_000); // the time limit alone keeps no process running
  try { await assert.rejects(s.standIn.ask(ask, 30), { name: 'TimeoutError' }); } finally { clearInterval(alive); }
  assert.deepEqual(seen(s.chats), [[1, true], [0, false]], 'it is closed, and the next question finds a new one');
  assert.equal(s.chats[0]!.limits[0]!.deadlineMs, 30);
  assert.equal(s.chats[0]!.limits[0]!.signal?.aborted, true, 'the engine hears of it as well');
});

test('a question that fails says so, and its conversation is closed', async () => {
  const s = setup(() => new Error('no model can run'));
  await assert.rejects(s.standIn.ask(ask, 5_000), /no model can run/);
  assert.deepEqual(seen(s.chats), [[1, true], [0, false]]);
});

test('five minutes after the last question the one that waits ends, and the next question opens a new one', async () => {
  const s = setup();
  s.standIn.warm();
  assert.deepEqual([...s.timers.values()].map((one) => one.ms), [STAND_IN_IDLE_MS], 'also when nothing was read after the name');
  s.hold();
  const asked = s.standIn.ask(ask, 5_000);
  s.quiet();
  assert.deepEqual(seen(s.chats), [[1, false], [0, false]], 'not while a question runs');
  s.free();
  await asked;
  s.quiet();
  assert.deepEqual(seen(s.chats), [[1, true], [0, true]]);
  await s.standIn.ask(ask, 5_000);
  assert.deepEqual(seen(s.chats), [[1, true], [0, true], [1, true], [0, false]]);
});

test('after the end nothing is open and nothing opens, also when a question still ran', async () => {
  const s = setup();
  s.standIn.warm();
  s.hold();
  const asked = s.standIn.ask(ask, 5_000);
  s.standIn.stop();
  s.free();
  await asked;
  s.standIn.warm();
  s.quiet();
  assert.deepEqual(seen(s.chats), [[1, true], [0, true]]);
});

test('a reading that comes while the app ends gets no new stand-in, also when there was none before', async () => {
  for (const used of [true, false]) {
    const services = {} as Parameters<typeof standInOf>[0];
    if (used) assert.equal(standInOf(services), standInOf(services), 'one per runtime');
    stopStandIn(services);
    standInOf(services).warm();
    await assert.rejects(standInOf(services).ask(ask, 5_000), /closing/);
  }
});

test('a locked phone and a doubtful take bring their rules with the question; a field left empty is the careful answer', () => {
  const locked = { ...ask, locked: true, doubt: true };
  const input = standInInput(locked);
  assert.equal(readingRules(locked).length, 2);
  for (const rule of readingRules(locked)) { assert.ok(input.includes(rule)); assert.ok(!STAND_IN_SYSTEM.includes(rule), 'only where it holds'); }
  assert.ok(input.endsWith(readingInput(locked)), 'the words come last');
  assert.deepEqual(readingRules(ask), []);
  const careful = readingOf(JSON.stringify(empty), locked);
  assert.equal(careful?.risk, 'odd');
  assert.equal(careful?.meant, 'unsure');
  const plain = readingOf(JSON.stringify({ ...empty, risk: 'money', called: 'Ottawa', meant: 'no' }), ask);
  assert.deepEqual([plain?.want, plain?.risk, plain?.meant], ['talk', undefined, undefined], 'and one nobody asked for says nothing');
});

/** Services whose ChatGPT plan is at its limit; `able`: another model can run. */
function limited(able: boolean) {
  const warned: string[] = [];
  const s = {
    clock: { now: () => NOW }, log: { warn: (text: string) => warned.push(text) }, decisions: { available: () => able },
    accounts: { candidates: () => [], list: () => [], get: () => undefined }, catalog: { list: () => [] }, settings: { get: () => ({ routing: {} }) },
  } as never;
  return { s, warned };
}
const noPlan = (async () => { throw new Error('the plan is at its limit'); }) as never;

test('without the plan the words are read by the stand-in, in the time that is left', async () => {
  const { s, warned } = limited(true);
  const asked: number[] = [];
  const read = spokenModel(s, noPlan, () => ({ ask: async (_ask, ms) => { asked.push(ms); return JSON.stringify({ ...empty, want: 'call', to: 'A1' }); } }));
  assert.equal((await read(ask))?.want, 'call');
  await read({ ...ask, by: NOW + 3_000 });
  assert.equal(await read({ ...ask, by: NOW + 500 }), undefined, 'too late to ask');
  assert.deepEqual(asked, [TOTAL_MS, 3_000]);
  assert.deepEqual(warned, []);
});

test('a stand-in that cannot answer is no error, only no reading; and with no model at all none is opened', async () => {
  const one = limited(true);
  assert.equal(await spokenModel(one.s, noPlan, () => ({ ask: async () => { throw new Error('no answer in time'); } }))(ask), undefined);
  assert.deepEqual(one.warned, ['spoken words not read by a model']);
  const none = limited(false);
  const never = () => { throw new Error('opened'); };
  assert.equal(await spokenModel(none.s, noPlan, never)(ask), undefined);
  assert.equal(await nameModel(none.s, never)(nameInput('Hey Ottawa')), undefined);
  assert.deepEqual(none.warned, []);
});

test('the question for the name opens the stand-in and gets no answer from it: its limit was measured with another model', async () => {
  const { s } = limited(true);
  let warmed = 0;
  assert.equal(await nameModel(s, () => ({ warm: () => { warmed += 1; } }))(nameInput('Hey Ottawa')), undefined);
  assert.equal(warmed, 1);
});
