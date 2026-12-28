// Dictation through a hidden Claude Code (runtime/voice/claude/ear.ts), against a stand-in that draws the same screens and
// calls the same hooks (claude-ear-stand-in.mjs): all the words or an error, never a part; no prompt reaches a model; and
// nothing keeps running or lying around, whenever a take is ended.
// Owns: these assertions. Never: starts the real program, opens a microphone, or uses the network beyond this PC.

import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Supervisor } from '../../../src/runtime/system/supervisor.ts';
import { ClaudeEar, ClaudeEarError, type ClaudeEarDeps, type EarReason } from '../../../src/runtime/voice/claude/ear.ts';

const STAND_IN = fileURLToPath(new URL('./claude-ear-stand-in.mjs', import.meta.url));
/** Short where it waits in every run, long where only a slow PC would reach it. */
const TIMES: NonNullable<ClaudeEarDeps['times']> = {
  start: 12_000, open: 10_000, calm: 80, sure: 40, settle: 50, listen: 1500, words: 1500, still: 100, back: 400, talking: 150, early: 100, round: 8000, silence: 8000, warm: 8000, leave: 1500,
};

const CLEAR = '\x15';

interface Round { words?: string; shows?: Array<[number, string]>; stopsAfter?: number; diesAfter?: number; note?: string; refuses?: string; nothing?: boolean; mute?: boolean }
interface Plan { dialogs?: string[]; rounds?: Round[]; exits?: boolean; staysOpen?: boolean; hookGone?: boolean; putsBackAfter?: number | null; keepsText?: boolean }
interface Start { pid: number; args: string[]; cwd: string; env: Record<string, string>; settings: Record<string, unknown> }

async function setup(t: TestContext, plan: Plan, times: ClaudeEarDeps['times'] = {}, deps: Partial<ClaudeEarDeps> = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'claude-ear-test-'));
  const home = path.join(root, 'home');
  await mkdir(home);
  await writeFile(path.join(home, 'scenario.json'), JSON.stringify(plan));
  const logs: string[] = [];
  const write = (message: string, data?: Record<string, unknown>) => { logs.push(JSON.stringify([message, data])); };
  const supervisor = new Supervisor({});
  const ear = new ClaudeEar({
    supervisor,
    executables: { find: async () => ({ command: process.execPath, prefixArgs: [STAND_IN], path: STAND_IN }) } as unknown as ClaudeEarDeps['executables'],
    tempDir: root,
    log: { warn: write, info: write },
    times: { ...TIMES, ...times },
    terminal: (program) => program,
    ...deps,
  });
  const lines = async <T>(name: string): Promise<T[]> => {
    const text = await readFile(path.join(home, name), 'utf8').catch(() => '');
    return text.split('\n').filter(Boolean).map((line) => JSON.parse(line) as T);
  };
  const starts = () => lines<Start>('starts.txt');
  const keys = () => lines<[string, string]>('keys.txt');
  /** Without those that empty the line after a take: they come when its words are already here. */
  const pressed = async () => (await keys()).map(([key]) => key).filter((key) => key !== CLEAR);
  t.after(async () => {
    await ear.close();
    assert.equal(existsSync(path.join(home, 'model.txt')), false, 'a prompt got past the hooks');
    assert.equal(existsSync(path.join(root, 'claude-ear')), false, 'its folder is still there');
    for (const { pid } of await starts()) assert.equal(runs(pid), false, 'it still runs');
    assert.deepEqual(supervisor.leases(), [], 'its guard still runs');
    assert.ok((await keys()).every(([key, where]) => key !== ' ' || where !== 'text'), 'a Space was typed into a text');
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  return { ear, home, root, logs, starts, keys, pressed };
}

function runs(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch { return false; }
}

const pause = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms); });
const because = (reason: EarReason) => (error: unknown) => {
  assert.ok(error instanceof ClaudeEarError, String(error));
  assert.equal(error.reason, reason);
  assert.deepEqual(error.details, { reason });
  assert.doesNotMatch(error.message, /[\\/]|\x1b|stand-in/, 'a sentence for a person');
  return true;
};
const cancelled = { code: 'cancelled' };

test('words come back, and nobody but the hook gets them', async (t) => {
  const { ear, home, logs, starts, pressed } = await setup(t, { rounds: [{ shows: [[20, 'please call the']], words: 'Please call the dentist tomorrow.' }] });
  await ear.start({ take: 'a', home, language: 'de-AT' });
  await pause(80);
  assert.equal(await ear.stop('a'), 'Please call the dentist tomorrow.');
  assert.deepEqual(await pressed(), [' ', ' ']);
  const [start] = await starts();
  assert.equal(start?.settings.language, 'de');
  assert.equal(start?.env.CLAUDE_CONFIG_DIR, home);
  assert.doesNotMatch(logs.join(), /dentist/);
});

test('one or two words wait in the input line and are fetched with Enter', async (t) => {
  const { ear, home, pressed } = await setup(t, { rounds: [{ shows: [[10, 'good']], words: 'Good morning.' }] });
  await ear.start({ take: 'a', home });
  await pause(50);
  assert.equal(await ear.stop('a'), 'Good morning.');
  assert.deepEqual(await pressed(), [' ', ' ', '\r']);
});

test('no words are an empty text', async (t) => {
  const { ear, home } = await setup(t, { rounds: [{}] });
  await ear.start({ take: 'a', home });
  assert.equal(await ear.stop('a'), '');
});

test('it says why it does not listen', async (t) => {
  const cases: Array<[Plan, EarReason]> = [
    [{ rounds: [{ nothing: true }] }, 'silent'],
    [{ rounds: [{ refuses: 'Microphone access is denied. To enable it, go to Settings → Privacy → Microphone' }] }, 'microphone'],
    [{ rounds: [{ refuses: 'Voice recording requires the native audio module, which could not be loaded.' }] }, 'unsupported'],
    [{ rounds: [{ refuses: 'Voice mode needs a Claude.ai account. Run /login to sign in.' }] }, 'login'],
    [{ rounds: [{ refuses: '/voice needs a Claude subscription' }] }, 'login'],
    [{ rounds: [{ refuses: "Voice mode is disabled by your organization's policy" }] }, 'login'],
    [{ dialogs: ['login'] }, 'login'],
    [{ dialogs: ['setup'] }, 'program'],
    [{ dialogs: ['stuck'] }, 'program'],
    [{ exits: true }, 'program'],
  ];
  for (const [plan, reason] of cases) {
    await t.test(`${JSON.stringify(plan)} → ${reason}`, async (t) => {
      const { ear, home, starts } = await setup(t, plan, { open: 1500, listen: 600 });
      await assert.rejects(ear.start({ take: 'a', home }), because(reason));
      await assert.rejects(ear.stop('a'), cancelled);
      await pause(plan.exits ? 0 : 50);
      assert.equal((await starts()).length <= 1, true);
    });
  }
  await t.test('no program', async (t) => {
    const { ear, home } = await setup(t, {}, {}, { executables: { find: async () => null } as unknown as ClaudeEarDeps['executables'] });
    await assert.rejects(ear.start({ take: 'a', home }), because('program'));
  });
  await t.test('no such login', async (t) => {
    const { ear, root, starts } = await setup(t, {});
    await assert.rejects(ear.start({ take: 'a', home: path.join(root, 'gone') }), because('login'));
    assert.deepEqual(await starts(), []);
  });
});

test('start has a hard end; the program may go on opening for the next take', async (t) => {
  const { ear, home, starts } = await setup(t, { dialogs: ['stuck'] }, { start: 300 });
  const from = Date.now();
  await assert.rejects(ear.start({ take: 'a', home }), because('silent'));
  assert.ok(Date.now() - from < 1500);
  await assert.rejects(ear.start({ take: 'b', home }), because('silent'));
  assert.ok((await starts()).length <= 1);
});

test('it answers the trust question with yes and closes the Autocompact question without choosing', async (t) => {
  const { ear, home, keys, starts } = await setup(t, { dialogs: ['trust', 'autocompact'], rounds: [{ words: 'one two three' }] });
  await ear.start({ take: 'a', home });
  assert.equal(await ear.stop('a'), 'one two three');
  assert.deepEqual((await keys()).filter(([key]) => key !== CLEAR), [['\x1b[B', 'trust'], ['\r', 'trust'], ['\x1b', 'autocompact'], [' ', 'empty'], [' ', 'recording']]);
  assert.equal(path.basename((await starts())[0]?.cwd ?? ''), 'work');
});

test('it dies in the middle: stop rejects, and the next take starts it anew', async (t) => {
  const { ear, home, starts } = await setup(t, { rounds: [{ shows: [[10, 'half a']], diesAfter: 60 }] });
  await ear.start({ take: 'a', home });
  await pause(300);
  await assert.rejects(ear.stop('a'), because('stopped'));
  await writeFile(path.join(home, 'scenario.json'), JSON.stringify({ rounds: [{ words: 'here I am again' }] }));
  await ear.start({ take: 'b', home });
  assert.equal(await ear.stop('b'), 'here I am again');
  assert.equal((await starts()).length, 2);
});

test('it stops by itself while the take goes on: it listens again, and the texts are joined', async (t) => {
  const { ear, home, pressed } = await setup(t, { rounds: [
    { shows: [[10, 'First sentence']], stopsAfter: 500 },
    { stopsAfter: 100 },
    { shows: [[300, 'and the']], words: 'and the last one.' },
  ] });
  await ear.start({ take: 'a', home });
  await pause(2400);
  assert.equal(await ear.stop('a'), 'First sentence and the last one.');
  assert.deepEqual(await pressed(), [' ', '\r', ' ', ' ', ' ']);
});

test('words that may be missing are an error, never a part', async (t) => {
  const cases: Array<[string, Round[], ClaudeEarDeps['times']]> = [
    ['somebody was still speaking when it stopped by itself', [{ shows: [[250, 'and then we']], stopsAfter: 300 }], { talking: 2000 }],
    ['somebody spoke before it listened again', [{ stopsAfter: 50 }, { shows: [[10, 'late words']], words: 'late words here' }], { early: 2000 }],
    ['it does not start listening again', [{ shows: [[10, 'one two three']], stopsAfter: 400 }, { nothing: true }], { listen: 500 }],
    ['it shows words and hands over none', [{ shows: [[10, 'one two three']], mute: true, words: '' }], { still: 5000 }],
    ['the connection fails', [{ shows: [[10, 'one two']], stopsAfter: 400, note: 'Voice connection failed' }], {}],
    ['nobody speaks for minutes', [{ stopsAfter: 50 }, { stopsAfter: 50 }, { stopsAfter: 50 }], { silence: 200 }],
  ];
  for (const [name, rounds, times] of cases) {
    await t.test(name, async (t) => {
      const { ear, home } = await setup(t, { rounds }, times);
      await ear.start({ take: 'a', home });
      await pause(1100);
      await assert.rejects(ear.stop('a'), because('stopped'));
    });
  }
});

test('the first hook cannot be reached: the second blocks the prompt, and stop rejects', async (t) => {
  const { ear, home } = await setup(t, { hookGone: true, rounds: [{ words: 'nobody may read this' }] });
  await ear.start({ take: 'a', home });
  await assert.rejects(ear.stop('a'), because('stopped'));
  // the text came back into the line, so Enter was tried once more: blocked again
  const blocked = (await readFile(path.join(home, 'blocked.txt'), 'utf8')).trim().split('\n');
  assert.deepEqual([...new Set(blocked)], ['nobody may read this']);
  assert.ok(blocked.length <= 2);
});

test('cancel closes the microphone and keeps the program for the next take', async (t) => {
  const { ear, home, pressed, starts } = await setup(t, { rounds: [{ shows: [[10, 'never mind this']] }, { words: 'only this counts' }] });
  await ear.start({ take: 'a', home });
  await pause(50);
  ear.cancel('a');
  ear.cancel('a');
  ear.cancel('unknown');
  await assert.rejects(ear.stop('a'), cancelled);
  await ear.start({ take: 'b', home });
  assert.equal(await ear.stop('b'), 'only this counts');
  ear.cancel('b');
  await assert.rejects(ear.stop('b'), cancelled);
  assert.equal((await starts()).length, 1);
  assert.deepEqual(await pressed(), [' ', '\x1b', ' ', ' ']);
});

test('the text of a blocked prompt comes back into the input line and is taken out before the next Space', async (t) => {
  const long = Array.from({ length: 130 }, (_, at) => `word${at}`).join(' ');
  const twice = async (t: TestContext, plan: Plan, times?: ClaudeEarDeps['times']) => {
    const made = await setup(t, { rounds: [{ words: 'one two three' }, { words: 'four five six' }], ...plan }, times);
    await made.ear.start({ take: 'a', home: made.home });
    const first = await made.ear.stop('a');
    await made.ear.start({ take: 'b', home: made.home });
    return { words: [first, await made.ear.stop('b')], starts: (await made.starts()).length, keys: await made.keys() };
  };
  await t.test('a long one, row by row', async (t) => {
    const { words, starts, keys } = await twice(t, { rounds: [{ words: long }, { words: 'four five six' }] });
    assert.deepEqual([words, starts], [[long, 'four five six'], 1]);
    assert.ok(keys.filter(([key]) => key === CLEAR).length >= Math.ceil(long.length / 158));
  });
  await t.test('one that comes back late', async (t) => {
    const { words, starts } = await twice(t, { putsBackAfter: 300 }, { back: 3000 });
    assert.deepEqual([words, starts], [['one two three', 'four five six'], 1]);
  });
  await t.test('a version that puts nothing back', async (t) => {
    const { words, starts } = await twice(t, { putsBackAfter: null });
    assert.deepEqual([words, starts], [['one two three', 'four five six'], 1]);
  });
  await t.test('it cannot be taken out: the next take gets a fresh start', async (t) => {
    const { words, starts } = await twice(t, { keepsText: true }, { listen: 500 });
    assert.deepEqual([words, starts], [['one two three', 'one two three'], 2]);
  });
  await t.test('it cannot be taken out in the middle of a take: an error, not the first part', async (t) => {
    const { ear, home } = await setup(t, { keepsText: true, rounds: [{ shows: [[10, 'one two three']], stopsAfter: 400 }, { words: 'four five six' }] }, { listen: 500 });
    await ear.start({ take: 'a', home });
    await pause(1500);
    await assert.rejects(ear.stop('a'), because('stopped'));
  });
});

test('cancel, stop, close and a second start during a start', async (t) => {
  await t.test('cancel', async (t) => {
    const { ear, home } = await setup(t, { rounds: [{ words: 'one two three' }] });
    const started = ear.start({ take: 'a', home });
    ear.cancel('a');
    await assert.rejects(started, cancelled);
  });
  await t.test('stop: what was said before it listened is not heard', async (t) => {
    const { ear, home } = await setup(t, { rounds: [{ words: 'one two three' }] });
    const started = ear.start({ take: 'a', home });
    started.catch(() => undefined);
    await assert.rejects(ear.stop('a'), because('silent'));
    await assert.rejects(started, because('silent'));
  });
  for (const wait of [0, 60, 250]) {
    await t.test(`close after ${wait} ms`, async (t) => {
      const { ear, home, root } = await setup(t, { dialogs: ['trust'] }, { calm: 500 });
      const started = ear.start({ take: 'a', home });
      started.catch(() => undefined);
      await pause(wait);
      await ear.close();
      await assert.rejects(started, cancelled);
      assert.equal(existsSync(path.join(root, 'claude-ear')), false);
    });
  }
  await t.test('a second start', async (t) => {
    const { ear, home, starts } = await setup(t, { rounds: [{ words: 'one two three' }] });
    const first = ear.start({ take: 'a', home });
    first.catch(() => undefined);
    await ear.start({ take: 'b', home });
    await assert.rejects(first, cancelled);
    assert.equal(await ear.stop('b'), 'one two three');
    assert.equal((await starts()).length, 1);
  });
});

test('a second start ends a take that listens, and gets none of its words', async (t) => {
  const { ear, home } = await setup(t, { rounds: [{ shows: [[10, 'words of the first']] }, { words: 'words of the second' }] });
  await ear.start({ take: 'a', home });
  await pause(50);
  await ear.start({ take: 'b', home });
  await assert.rejects(ear.stop('a'), cancelled);
  assert.equal(await ear.stop('b'), 'words of the second');
});

test('close ends even a program that does not leave, also after stop and twice; a later start works', async (t) => {
  const { ear, home, root, starts } = await setup(t, { staysOpen: true, rounds: [{ words: 'one two three' }] }, { leave: 200 });
  await ear.start({ take: 'a', home });
  const stopped = ear.stop('a');
  stopped.catch(() => undefined);
  await Promise.all([ear.close(), ear.close()]);
  await assert.rejects(stopped, cancelled);
  assert.equal(existsSync(path.join(root, 'claude-ear')), false);
  assert.equal(runs((await starts())[0]?.pid ?? 0), false);
  await ear.start({ take: 'b', home });
  assert.equal(await ear.stop('b'), 'one two three');
});

test('the program is kept for the next take, not for another language, and not for long', async (t) => {
  const { ear, home, root, starts } = await setup(t, { rounds: [{ words: 'one two three' }, { words: 'four five six' }] }, { warm: 700 });
  await ear.start({ take: 'a', home, language: 'en' });
  assert.equal(await ear.stop('a'), 'one two three');
  await ear.start({ take: 'b', home, language: 'en-GB' });
  assert.equal(await ear.stop('b'), 'four five six');
  assert.equal((await starts()).length, 1);
  await ear.start({ take: 'c', home, language: 'fr' });
  assert.equal(await ear.stop('c'), 'one two three');
  const all = await starts();
  assert.deepEqual(all.map((start) => start.settings.language), ['en', 'fr']);
  assert.equal(runs(all[0]?.pid ?? 0), false);
  for (let i = 0; i < 60 && existsSync(path.join(root, 'claude-ear')); i += 1) await pause(100);
  assert.equal(runs(all[1]?.pid ?? 0), false);
});
