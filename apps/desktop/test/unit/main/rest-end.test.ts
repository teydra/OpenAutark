// The end of a company that stood still (main/shutdown.ts rest, asked by main/company-rest.ts): the same orderly quit as a
// person's – release, drafts, goodbye, runtime, wake helper, tray, launcher task – with the run state saying that it rests
// and the goodbye telling the linked PCs so. An update, an install or a quit under way goes first: then nothing happens
// and the watch hears that it does not rest.
// 24.12.2026 (review of 12.1.14): whatever fails or takes too long on the way, a rest ends with the wake helper started and
// the due start written, or nothing would bring the company back. And a quit that arrives while a rest is ending takes that
// one drain over: the run state, the goodbye and what follows are then the quit's.
// A start that arrives while the company is ending finds the old process still there and ends itself: the company then starts
// anew once the old one has ended – once, with a window when a person asked, and never against a quit that came later.
// Owns: these assertions only. Never: Electron, a helper process or a runtime (stop-harness.ts).

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launchFlags, secondStart } from '../../../src/main/app-paths.ts';
import { startCompanyAfterQuit } from '../../../src/main/companies.ts';
import { RUN_STATE_FILE, WORK_STATE_FILE } from '../../../src/shared/model/launch.ts';
import { beginLaunch, readRunState } from '../../../src/main/launcher.ts';
import { SESSION_END_LINE } from '../../../src/main/shutdown.ts';
import { stopHarness } from './stop-harness.ts';

const tmp = (t: TestContext) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'rest-end-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};

test('a rest is an orderly end: everything is saved, the linked PCs hear it, and the wake helper takes over', async (t) => {
  const dir = tmp(t);
  const byes: unknown[][] = [];
  const h = stopHarness(dir, { bye: async (reason, _ms, rests) => { byes.push([reason, rests]); h.calls.push(reason); return { sleeper: true }; } });
  assert.equal(h.stop.rest(false), true);
  await h.done;
  assert.deepEqual(h.calls, ['commit', 'disable-gpu-process-crash-limit', 'drafts', 'quit', 'stop', 'helper', 'power', 'tray', 'due:rest', 'finished']);
  assert.deepEqual(byes, [['quit', true]]);
  assert.ok(h.lines.includes('quitting: rest'), h.lines.join('\n'));
  const run = readRunState(dir);
  assert.equal(run?.state, 'quit');
  assert.equal(run?.by, 'rest');
  assert.equal('awake' in run!, false, 'the PC may sleep');
});

test('a company that keeps its PC awake says so to the helper that goes on for it', async (t) => {
  const dir = tmp(t);
  const h = stopHarness(dir);
  assert.equal(h.stop.rest(true), true);
  await h.done;
  assert.equal(readRunState(dir)?.awake, true);
});

test('the helper starts even when no linked PC answered the goodbye', async (t) => {
  const h = stopHarness(tmp(t), { bye: async () => { throw new Error('no answer'); } });
  assert.equal(h.stop.rest(false), true);
  await h.done;
  assert.ok(h.calls.includes('helper'));
});

test('a person\'s quit tells the linked PCs nothing of a rest', async (t) => {
  const byes: unknown[][] = [];
  const h = stopHarness(tmp(t), { bye: async (reason, _ms, rests) => { byes.push([reason, Boolean(rests)]); return { sleeper: true }; } });
  h.stop.requestStop('person');
  await h.done;
  assert.deepEqual(byes, [['quit', false]]);
});

test('an install in progress, an update ready to go and a quit under way go first: no rest, nothing written', async (t) => {
  const installing = stopHarness(tmp(t), { installLockTime: () => 0 });
  assert.equal(installing.stop.rest(false), false);
  assert.deepEqual([installing.calls, installing.writes(), installing.marks.by], [[], 0, undefined]);

  const updating = stopHarness(tmp(t), { updates: { phase: 'drained', commitQuit() { throw new Error('not a quit'); } } });
  assert.equal(updating.stop.rest(false), false);
  assert.deepEqual([updating.calls, updating.writes(), updating.marks.by], [[], 0, undefined]);

  const quitting = stopHarness(tmp(t));
  quitting.stop.requestStop('person');
  assert.equal(quitting.stop.rest(false), false);
  await quitting.done;
  assert.equal(quitting.marks.by, 'person', 'the person closed it, and it stays closed');
});

test('a runtime that fails to stop, or never does, takes no resting company its comeback', async (t) => {
  const failed = stopHarness(tmp(t), { stopRuntime: async () => { throw new Error('runtime'); } });
  failed.stop.rest(false);
  await failed.done;
  assert.deepEqual(failed.calls.slice(-5), ['helper', 'power', 'tray', 'due:rest', 'finished']);
  assert.ok(failed.lines.some((line) => line.includes('"runtime" failed')), failed.lines.join('\n'));

  const entered = Promise.withResolvers<number>();
  const hung = stopHarness(tmp(t), { stopRuntime: (ms) => { entered.resolve(ms); return new Promise(() => {}); } });
  hung.stop.rest(false);
  const budget = await entered.promise;
  assert.equal(hung.timers.length, 1, 'the wait for the runtime has a limit of its own');
  assert.ok(hung.timers[0]!.ms > budget, 'later than the runtime\'s own budget, so that is used first');
  hung.timers[0]!.fn();
  await hung.done;
  assert.deepEqual(hung.calls.slice(-5), ['helper', 'power', 'tray', 'due:rest', 'finished']);
  assert.equal(hung.timers.length, 2, 'the forced exit too: a process that stayed would keep every start of the company out');
  hung.timers[1]!.fn();
  assert.equal(hung.calls.at(-1), 'exit');

  const own = stopHarness(tmp(t), { stopRuntime: async () => { throw new Error('runtime'); } });
  own.stop.requestStop('person');
  await own.done;
  assert.equal(own.timers.length, 0, 'a person\'s quit that is not confirmed is still never forced');
});

test('a slow rest still writes its due start, with a limit of its own', async (t) => {
  const limits: number[] = [];
  const h = stopHarness(tmp(t), {
    stopRuntime: async () => { h.at(25_000); },
    armDueStart: async (by, ms) => { h.calls.push('due:' + by); limits.push(ms); },
  });
  h.stop.rest(false);
  await h.done;
  assert.deepEqual(h.calls.slice(-5), ['helper', 'power', 'tray', 'due:rest', 'finished']);
  assert.deepEqual(limits, [5000]);
  assert.equal(h.timers.at(-1)!.ms, 10_000, 'the forced exit leaves the due start its time');
});

/** A rest that a quit from `source` interrupts during `step`; `byes`: what the linked PCs heard, in order. */
async function interrupted(t: TestContext, step: 'drafts' | 'bye' | 'runtime' | 'due', source: 'person' | 'system', over: Parameters<typeof stopHarness>[1] = {}) {
  const dir = tmp(t);
  const byes: unknown[][] = [];
  let open = true;
  const quit = (at: typeof step) => { if (at === step && open) { open = false; if (source === 'person') h.stop.beforeQuit(h.event); else h.stop.requestStop(source); } };
  const h = stopHarness(dir, {
    flushDrafts: async () => { h.calls.push('drafts'); quit('drafts'); return true; },
    bye: async (reason, _ms, rests) => { byes.push([reason, rests]); await null; quit('bye'); return { sleeper: reason === 'quit' }; }, // the quit comes while the answer is awaited
    stopRuntime: async () => { h.calls.push('stop'); quit('runtime'); },
    armDueStart: async (by) => { h.calls.push('due:' + by); quit('due'); },
    ...over,
  });
  assert.equal(h.stop.rest(true), true);
  await h.done;
  for (const once of ['commit', 'drafts', 'stop', 'power', 'tray', 'finished']) assert.equal(h.calls.filter((call) => call === once).length, 1, `${step}: one ${once}`);
  return { h, byes, run: readRunState(dir), count: (call: string) => h.calls.filter((one) => one === call).length };
}

test('a person who quits while the rest is ending has closed the company: one drain, and it is theirs', async (t) => {
  const heard = { drafts: [['quit', false]], bye: [['quit', true], ['quit', false]], runtime: [['quit', true]], due: [['quit', true]] };
  for (const step of ['drafts', 'bye', 'runtime', 'due'] as const) {
    const { h, byes, run, count } = await interrupted(t, step, 'person');
    assert.deepEqual([run?.state, run?.by, run?.awake], ['quit', 'person', undefined], step);
    assert.equal(h.marks.by, 'person');
    assert.deepEqual(byes, heard[step], `${step}: the linked PCs hear it as long as the runtime can say it`);
    assert.equal(count('helper'), 1, `${step}: one wake helper`);
    assert.equal(h.calls.findLast((call) => call.startsWith('due:')), 'due:person', `${step}: the time in the Windows task goes with the rest`);
    assert.equal(count('due:rest'), step === 'due' ? 1 : 0);
  }
});

test('a person who quits a rest without a linked PC gets no wake helper, as at any quit of theirs', async (t) => {
  const { count } = await interrupted(t, 'drafts', 'person', { bye: async () => ({ sleeper: false }) });
  assert.equal(count('helper'), 0);
});

test('Windows signs out while the rest is ending: its goodbye goes out at once, and nothing is started any more', async (t) => {
  const late = await interrupted(t, 'bye', 'system');
  assert.deepEqual(late.byes, [['quit', true], ['session-end', false]]);
  assert.deepEqual([late.run?.by, late.count('helper')], ['system', 0]);
  assert.ok(late.h.lines.includes(SESSION_END_LINE));

  const saved = Promise.withResolvers<boolean>();
  const byes: unknown[][] = [];
  const early = stopHarness(tmp(t), { flushDrafts: () => saved.promise, bye: async (reason, _ms, rests) => { byes.push([reason, rests]); return {}; } });
  early.stop.rest(false);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(byes, []);
  early.stop.requestStop('system');
  assert.deepEqual(byes, [['session-end', false]], 'Windows may end the process before the drafts are saved');
  saved.resolve(true);
  await early.done;
  assert.equal(byes.length, 1, 'and it is said once');
  assert.equal(early.calls.includes('helper'), false);
});

test("another company's installer closes this one while its rest is ending: the update's quit, no wake helper in its way", async (t) => {
  let lock: number | undefined;
  const dir = tmp(t);
  const h = stopHarness(dir, { installLockTime: () => lock, flushDrafts: async () => { lock = 0; h.stop.beforeQuit(h.event); return true; } });
  assert.equal(h.stop.rest(false), true);
  await h.done;
  assert.equal(readRunState(dir)?.by, 'update');
  assert.equal(h.calls.includes('helper'), false);
  assert.equal(h.calls.findLast((call) => call.startsWith('due:')), 'due:update');
});

type Step = 'drafts' | 'bye' | 'runtime' | 'due';
/** An end by `source` during whose `step` something happens (`then`). */
async function during(t: TestContext, source: 'rest' | 'person', step: Step, then: (h: ReturnType<typeof stopHarness>) => void, over: Parameters<typeof stopHarness>[1] = {}) {
  let open = true;
  const at = (now: Step) => { if (now === step && open) { open = false; then(h); } };
  const h = stopHarness(tmp(t), {
    flushDrafts: async () => { at('drafts'); return true; },
    bye: async () => { await null; at('bye'); return { sleeper: true }; },
    stopRuntime: async () => { at('runtime'); },
    armDueStart: async () => { at('due'); },
    ...over,
  });
  h.stop.requestStop(source);
  await h.done;
  assert.equal(open, false, `${step} was reached`);
  return { h, again: h.calls.filter((call) => call.startsWith('again:')) };
}
const steps: Step[] = ['drafts', 'bye', 'runtime', 'due'];

test('a start that comes while the company is ending to rest brings it back once it has ended, whenever it came', async (t) => {
  for (const step of steps) {
    const { h, again } = await during(t, 'rest', step, ({ stop }) => {
      assert.equal(stop.startAgain(false), true, 'nothing is shown any more');
      assert.equal(stop.startAgain(false), true);
    });
    assert.deepEqual(again, ['again:background'], `${step}: once`);
    assert.deepEqual(h.calls.slice(-2), ['again:background', 'finished'], `${step}: after everything else`);
    h.timers.at(-1)!.fn();
    assert.deepEqual(h.calls.slice(-2), ['finished', 'exit'], `${step}: the forced exit starts no second one`);
  }
});

test('a person who opens a company that is ending to rest gets its window', async (t) => {
  for (const click of [false, true]) {
    const { again } = await during(t, 'rest', 'runtime', ({ stop }) => {
      stop.startAgain(false);
      stop.startAgain(true, click);
      stop.startAgain(false);
    });
    assert.deepEqual(again, ['again:window'], 'the window wins over the helper\'s start');
  }
});

test('a start after the last step still brings the company back; without one nothing starts', async (t) => {
  const h = stopHarness(tmp(t));
  assert.equal(h.stop.startAgain(true), false, 'a running company shows its window as ever');
  h.stop.rest(false);
  await h.done;
  assert.equal(h.calls.some((call) => call.startsWith('again:')), false);
  h.stop.startAgain(false);
  h.stop.startAgain(false);
  h.stop.startAgain(true);
  assert.deepEqual(h.calls.slice(-3), ['finished', 'again:background', 'again:window']);
});

test('the later word counts: a quit after the start keeps the company closed', async (t) => {
  for (const step of steps) for (const quit of ['person', 'system'] as const) {
    const { h, again } = await during(t, 'rest', step, ({ stop }) => { stop.startAgain(true); stop.requestStop(quit); });
    assert.deepEqual([again, h.marks.by], [[], quit], `${step}, ${quit}`);
  }
  const twice = await during(t, 'person', 'runtime', ({ stop }) => { stop.startAgain(true); stop.requestStop('person'); });
  assert.deepEqual(twice.again, []);
});

test('Autark opened again while a person\'s quit is still ending comes back; a click on what is left of it does not', async (t) => {
  for (const step of steps) {
    const opened = await during(t, 'person', step, ({ stop }) => { assert.equal(stop.startAgain(true), true); });
    assert.deepEqual([opened.again, opened.h.marks.by], [['again:window'], 'person'], step);
    const clicked = await during(t, 'person', step, ({ stop }) => { assert.equal(stop.startAgain(true, true), true); });
    assert.deepEqual(clicked.again, [], step);
  }
});

test('Windows signing out or an update install: no start comes in between', async (t) => {
  const out = stopHarness(tmp(t));
  out.stop.requestStop('system');
  assert.equal(out.stop.startAgain(true), true);
  await out.done;
  assert.equal(out.calls.some((call) => call.startsWith('again:')), false);

  let lock: number | undefined;
  const { again } = await during(t, 'rest', 'due', ({ stop }) => { stop.startAgain(true); lock = 0; }, { installLockTime: () => lock });
  assert.deepEqual(again, [], 'the install needs the program\'s files');
});

test('an end that hangs is forced, and the start that came meanwhile is not lost', async (t) => {
  for (const source of ['rest', 'person'] as const) {
    const entered = Promise.withResolvers<void>();
    const h = stopHarness(tmp(t), { armDueStart: () => { entered.resolve(); return new Promise(() => {}); } });
    h.stop.requestStop(source);
    await entered.promise;
    assert.equal(h.stop.startAgain(false), true);
    assert.equal(h.calls.some((call) => call.startsWith('again:')), false, `${source}: it still runs`);
    h.timers.at(-1)!.fn();
    assert.deepEqual(h.calls.slice(-2), ['again:background', 'exit'], source);
  }
});

test('a start after the last step stays out of an install\'s way', async (t) => {
  let lock: number | undefined;
  const h = stopHarness(tmp(t), { installLockTime: () => lock });
  h.stop.rest(false);
  await h.done;
  lock = 0;
  assert.equal(h.stop.startAgain(true), true);
  assert.equal(h.calls.at(-1), 'finished', 'the installer starts the app itself');
});

test('Linux: opened from the desktop, or at the sign-in there, a company on a virtual screen ends in order and starts anew, once', async (t) => {
  for (const [argv, again] of [[[], 'again:window'], [['--background', '--sign-in'], 'again:background']] as const) {
    const dir = tmp(t), h = stopHarness(dir);
    let here = true; // takeScreen: true once, then the app no longer counts as one on a virtual screen
    const start = () => secondStart(argv, h.stop, () => assert.fail('no window where nobody looks'), () => here && !(here = false));
    start();
    start(); // a second click while it ends
    await h.done;
    assert.deepEqual(h.calls.filter((call) => /^(?:drafts|stop|helper|again|finished)/.test(call)), ['drafts', 'stop', 'helper', again, 'finished']);
    assert.equal(readRunState(dir)?.by, 'person');
  }
});

test('a start that cannot be prepared does not keep the company from ending', async (t) => {
  const { h } = await during(t, 'rest', 'bye', ({ stop }) => { stop.startAgain(false); }, { again: () => { throw new Error('no helper'); } });
  assert.equal(h.calls.at(-1), 'finished');
  assert.ok(h.lines.includes('starting again failed: Error: no helper'), h.lines.join('\n'));
});

const automatic = ['--background', '--rest-only'];
const work = (dir: string, removed = false) => writeFileSync(path.join(dir, WORK_STATE_FILE),
  JSON.stringify({ v: 1, at: 1, open: false, next: null, ...(removed ? { removed: true } : {}) }));
const deliver = (stop: ReturnType<typeof stopHarness>['stop'], argv = automatic) =>
  secondStart(argv, stop, () => assert.fail('no window'));
const lockWon = (dataDir: string, argv = automatic) =>
  beginLaunch({ dataDir, source: 'person', restOnly: !!launchFlags(argv).restOnly, now: 10, bootAt: 0, pid: 3 });

test('an automatic wake on its way when Quit takes over: neither delivery to the old process nor a new lock opens it', async t => {
  for (const before of [true, false]) {
    const dir = tmp(t), h = stopHarness(dir);
    work(dir);
    h.stop.rest(false);
    if (before) deliver(h.stop);
    h.stop.requestStop('person');
    if (!before) deliver(h.stop);
    await h.done;
    deliver(h.stop); // still holding the lock
    assert.ok(!h.calls.some(call => call.startsWith('again:')));
    assert.equal(lockWon(dir).start, false);
    assert.equal(readRunState(dir)?.by, 'person');
    assert.equal(lockWon(dir, ['--background']).start, true, 'a due task or explicit start still goes on');
  }
});

test('a rest-only wake reaching the old process stays conditional all the way to its successor', async t => {
  for (const quit of [true, false]) {
    const dir = tmp(t), starts: string[][] = [];
    const h = stopHarness(dir, { again: window => startCompanyAfterQuit('company-2', window, () => {}, next => { starts.push(next.args); }) });
    work(dir); // a peer can ask without any timer
    h.stop.rest(false);
    deliver(h.stop);
    await h.done;
    assert.deepEqual(starts, [['--company=company-2', ...automatic]]);
    if (quit) h.stop.requestStop('person'); // the handoff is already underway
    assert.equal(lockWon(dir, starts[0]!).start, !quit);
  }
});

test('no automatic return after removal, or without readable run and work states', async t => {
  const dir = tmp(t), h = stopHarness(dir);
  work(dir);
  h.stop.rest(false);
  deliver(h.stop);
  work(dir, true);
  await h.done;
  assert.ok(!h.calls.includes('again:rest'));
  assert.equal(lockWon(dir).start, false);
  writeFileSync(path.join(dir, WORK_STATE_FILE), '{');
  assert.equal(lockWon(dir).start, false);
  work(dir);
  rmSync(path.join(dir, RUN_STATE_FILE));
  assert.equal(lockWon(dir).start, false);
});

test('a due or explicit start wins over a rest-only one, in either order', async t => {
  for (const before of [true, false]) {
    const dir = tmp(t), h = stopHarness(dir);
    work(dir);
    h.stop.rest(false);
    if (before) deliver(h.stop);
    deliver(h.stop, ['--background']);
    if (!before) deliver(h.stop);
    await h.done;
    assert.deepEqual(h.calls.filter(call => call.startsWith('again:')), ['again:background']);
  }
});
