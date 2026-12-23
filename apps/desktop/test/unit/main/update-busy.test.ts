// 2.1.190 (23.12.2026): a PC whose agents work day and night gets its update all the same. The agents' work holds a ready
// update back for WORK_WAIT_MS at most, a person for as long as they are busy; a newer version takes the place of one that
// is ready, and an install called off after the drain comes again.
// Owns: these checks of the service and its gate over the fakes. Never: electron, a real timer, the drain itself
// (update-share.test.ts, lifecycle.test.ts) or how a cut-off turn goes on (agents/restart-note.test.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BUSY_RECHECK_MS, COUNTDOWN_MS, WORK_WAIT_MS, evaluateGate, type GateInput } from '../../../src/main/updates/restart-gate.ts';
import { BETA_INTERVAL_MS, CHECK_INTERVAL_MS, FOCUS_GAP_MS } from '../../../src/main/updates/update-service.ts';
import { InstallRefused } from '../../../src/main/updates/updater.ts';
import { TYPING_MS, restartReadiness } from '../../../src/runtime/compose/restart-readiness.ts';
import { harness, settle } from './update-fakes.ts';

type Harness = ReturnType<typeof harness>;

/** Time passes in steps no longer than a recheck, as the timers see it. */
async function pass(h: Harness, ms: number): Promise<void> {
  for (let left = ms; left > 0; left -= BUSY_RECHECK_MS) await h.clock.advance(Math.min(left, BUSY_RECHECK_MS));
}

/** An update is ready, and agents work without a break. */
async function ready(options: Parameters<typeof harness>[0] = {}): Promise<Harness & { script: { version?: string | null } }> {
  const script = { version: '0.3.0', ...options.script };
  const h = harness({ autoDownload: () => true, ...options, script });
  h.facts.runtimeReady = false;
  await h.service.check();
  await settle();
  assert.equal(h.service.state.status, 'downloaded');
  assert.equal(h.service.state.restartAt, undefined, 'the agents work: no countdown yet');
  return Object.assign(h, { script });
}

test('the gate: agents hold a ready update back only for a while, a person as long as they are busy', () => {
  const base: GateInput = { packaged: true, automaticInstall: true, autoDownload: true, deferred: false, rendererReady: true, idleSeconds: 600, runtimeReady: false, personBusy: false, readyMs: 0 };
  assert.deepEqual(evaluateGate({ ...base, readyMs: WORK_WAIT_MS - 1 }), { action: 'wait', recheckMs: BUSY_RECHECK_MS, reasons: ['runtime-busy'] });
  assert.deepEqual(evaluateGate({ ...base, readyMs: WORK_WAIT_MS }), { action: 'restart' });
  const long = { ...base, readyMs: WORK_WAIT_MS * 100 };
  assert.deepEqual(evaluateGate({ ...long, personBusy: true }), { action: 'wait', recheckMs: BUSY_RECHECK_MS, reasons: ['person-busy'] }, 'a call or typing');
  assert.deepEqual(evaluateGate({ ...long, idleSeconds: 5 }), { action: 'wait', recheckMs: 55_000, reasons: ['user-active'] }, 'someone works at this PC');
  assert.deepEqual(evaluateGate({ ...long, rendererReady: false }), { action: 'wait', recheckMs: null, reasons: ['ui-busy'] }, 'a form is open');
  assert.deepEqual(evaluateGate({ ...long, deferred: true }), { action: 'never' });
});

test('agents that never stop: the update installs by itself once the time is up, not before', async () => {
  const h = await ready();
  await pass(h, WORK_WAIT_MS - BUSY_RECHECK_MS);
  assert.equal(h.calls.install, 0, 'still within the time');
  assert.equal(h.service.state.restartAt, undefined);
  await pass(h, BUSY_RECHECK_MS);
  assert.ok(h.service.state.restartAt, 'the countdown is announced');
  await pass(h, COUNTDOWN_MS);
  assert.equal(h.calls.install, 1);
  assert.deepEqual(h.order, ['drain'], 'everything stops cleanly first');
  h.service.dispose();
});

test('a person in a call is never cut off; when it ends, the update installs', async () => {
  const h = await ready();
  h.facts.personBusy = true;
  await pass(h, WORK_WAIT_MS * 4);
  assert.equal(h.calls.install, 0);
  h.facts.personBusy = false;
  await pass(h, BUSY_RECHECK_MS + COUNTDOWN_MS);
  assert.equal(h.calls.install, 1);
  h.service.dispose();
});

test('a call that starts in the countdown stops the restart', async () => {
  const h = await ready();
  await pass(h, WORK_WAIT_MS);
  assert.ok(h.service.state.restartAt);
  h.facts.personBusy = true;
  await pass(h, COUNTDOWN_MS * 3);
  assert.equal(h.calls.install, 0);
  assert.equal(h.service.state.restartAt, undefined, 'the countdown is taken back');
  h.service.dispose();
});

test('a newer version takes the place of one that is ready, and the time already waited counts', async () => {
  const h = await ready();
  await pass(h, WORK_WAIT_MS / 3);
  h.script.version = '0.3.1';
  await h.service.check();
  await settle();
  assert.deepEqual([h.service.state.status, h.service.state.availableVersion, h.calls.download], ['downloaded', '0.3.1', 2]);
  await pass(h, WORK_WAIT_MS - WORK_WAIT_MS / 3 + COUNTDOWN_MS + BUSY_RECHECK_MS);
  assert.equal(h.calls.install, 1, 'the wait did not begin again');
  h.service.dispose();
});

test('right before the restart it looks once more, so one restart brings the newest version', async () => {
  const h = await ready();
  h.script.version = '0.3.2'; // published while the agents worked
  assert.ok(WORK_WAIT_MS >= FOCUS_GAP_MS, 'the last check is old by then');
  await pass(h, WORK_WAIT_MS);
  assert.deepEqual([h.service.state.availableVersion, h.calls.download, h.calls.install], ['0.3.2', 2, 0]);
  await pass(h, COUNTDOWN_MS);
  assert.equal(h.calls.install, 1);
  h.service.dispose();
});

test('without a connection right before the restart, the version that is ready installs', async () => {
  const h = await ready();
  h.fail.check = 9;
  await pass(h, WORK_WAIT_MS + BUSY_RECHECK_MS + COUNTDOWN_MS);
  assert.ok(h.calls.check > 1, 'it looked');
  assert.equal(h.calls.install, 1);
  h.service.dispose();
});

test('a check that brings nothing newer leaves the ready update as it is', async () => {
  for (const version of ['0.3.0', '0.2.9', null]) {
    const h = await ready();
    h.script.version = version;
    await h.service.check();
    await settle();
    assert.deepEqual([h.service.state.status, h.service.state.availableVersion, h.calls.check, h.calls.download], ['downloaded', '0.3.0', 2, 1], String(version));
    h.fail.check = 1;
    await h.service.check();
    assert.deepEqual([h.service.state.status, h.service.state.message], ['downloaded', undefined], `${version}: a failed check says nothing`);
    h.service.dispose();
  }
});

test('Update refused while an automatic look still waits for its facts: no countdown inside the wait', async () => {
  let hold: Promise<void> | undefined;
  let refuses = true;
  const facts = { rendererReady: false, idleSeconds: 600, runtimeReady: true, personBusy: false };
  const h = harness({
    autoDownload: () => true, facts: async () => { const read = { ...facts }; await hold; return read; },
    prepareInstall: async () => { h.order.push('drain'); if (refuses) throw new InstallRefused('The update waits: “Beta” cannot restart now.', 'retry'); },
  });
  await h.service.check();
  await settle();
  facts.rendererReady = true;
  let go = () => {};
  hold = new Promise<void>((resolve) => { go = resolve; });
  const look = h.service.evaluateRestart();
  await settle();
  await assert.rejects(h.service.apply(), /cannot restart now/);
  hold = undefined;
  go();
  await look;
  await settle();
  assert.equal(h.service.state.restartAt, undefined, 'the late facts announce nothing');
  refuses = false;
  await pass(h, WORK_WAIT_MS + COUNTDOWN_MS + BUSY_RECHECK_MS);
  assert.deepEqual([h.order.filter((step) => step === 'drain').length, h.calls.install], [2, 1], 'it comes again after the wait');
  h.service.dispose();
});

test('Update pressed while a check runs is not lost', async () => {
  const h = await ready();
  let go = () => {};
  (h.script as { hold?: Promise<void> }).hold = new Promise<void>((resolve) => { go = resolve; });
  const checking = h.service.check();
  await settle();
  await h.service.apply();
  assert.equal(h.calls.install, 0);
  go();
  await checking;
  assert.equal(h.calls.install, 1);
  h.service.dispose();
});

test('the person comes back while everything stops: the work goes on, and the update comes again later', async () => {
  let back = true;
  const h = await ready({ prepareInstall: async () => { if (back) h.facts.idleSeconds = 0; } });
  await pass(h, WORK_WAIT_MS + COUNTDOWN_MS);
  assert.deepEqual([h.calls.install, h.order], [0, ['resume']]);
  back = false;
  h.facts.idleSeconds = 600;
  await h.service.evaluateRestart(); // a word from the window
  await pass(h, WORK_WAIT_MS - BUSY_RECHECK_MS);
  assert.equal(h.calls.install, 0, 'each try cuts every turn, so not again at once');
  await pass(h, BUSY_RECHECK_MS * 2 + COUNTDOWN_MS);
  assert.equal(h.calls.install, 1);
  h.service.dispose();
});

test('a company that cannot stop now only puts the automatic install off', async () => {
  let refuses = true;
  const h = await ready({ prepareInstall: async () => { if (refuses) throw new InstallRefused('The update waits: “Beta” cannot restart now.', 'retry'); } });
  await pass(h, WORK_WAIT_MS + COUNTDOWN_MS);
  assert.deepEqual([h.calls.install, h.service.state.status], [0, 'downloaded']);
  refuses = false;
  await pass(h, WORK_WAIT_MS + BUSY_RECHECK_MS + COUNTDOWN_MS);
  assert.equal(h.calls.install, 1);
  h.service.dispose();
});

test('a click that a company refuses: the restart comes again by itself soon, not with the next check', async () => {
  let refuses = true;
  const h = await ready({ prepareInstall: async () => { if (refuses) throw new InstallRefused('The update waits: “Beta” cannot restart now.', 'retry'); } });
  await assert.rejects(h.service.apply(), /“Beta” cannot restart now/);
  refuses = false;
  await pass(h, WORK_WAIT_MS + BUSY_RECHECK_MS + COUNTDOWN_MS);
  assert.equal(h.calls.install, 1);
  h.service.dispose();
});

test('a window or runtime too slow to stop only puts the restart off; an installer that failed is not started again by itself', async () => {
  let slow = true;
  const h = await ready({ prepareInstall: async () => { if (slow) throw new Error('The window did not confirm that its drafts are saved.'); } });
  await pass(h, WORK_WAIT_MS + COUNTDOWN_MS);
  assert.deepEqual([h.calls.install, h.order, h.service.state.status, h.service.state.failure], [0, ['resume'], 'downloaded', 'restart']);
  slow = false;
  await pass(h, WORK_WAIT_MS + BUSY_RECHECK_MS + COUNTDOWN_MS);
  assert.equal(h.calls.install, 1);
  h.emit('error', new Error('the installer did not start'));
  await pass(h, CHECK_INTERVAL_MS);
  assert.equal(h.calls.install, 1);
  h.service.dispose();
});

test('a form closes while the facts are still on their way: the restart is looked at once more', async () => {
  let hold: Promise<void> | undefined;
  const facts = { rendererReady: false, idleSeconds: 600, runtimeReady: true, personBusy: false };
  const h = harness({ autoDownload: () => true, facts: async () => { const read = { ...facts }; await hold; return read; } });
  await h.service.check();
  await settle();
  let go = () => {};
  hold = new Promise<void>((resolve) => { go = resolve; });
  const first = h.service.evaluateRestart();
  await settle();
  hold = undefined;
  facts.rendererReady = true;
  await h.service.evaluateRestart(); // the window's word
  go();
  await first;
  assert.ok(h.service.state.restartAt, 'the countdown is announced');
  h.service.dispose();
});

test('with betas off, a beta that the official feed names leaves the update that is ready alone', async () => {
  const h = await ready();
  h.script.version = '0.3.1-beta.1';
  await h.service.check();
  assert.deepEqual([h.service.state.status, h.service.state.availableVersion], ['downloaded', '0.3.0']);
  await pass(h, WORK_WAIT_MS + BUSY_RECHECK_MS + COUNTDOWN_MS);
  assert.equal(h.calls.install, 1);
  h.service.dispose();
});
test('a runtime too slow to answer is asked again', async () => {
  let answers = false;
  const h = harness({ autoDownload: () => true, facts: async () => { if (!answers) throw new Error('timed out'); return { rendererReady: true, idleSeconds: 600, runtimeReady: true, personBusy: false }; } });
  await h.service.check();
  await settle();
  assert.equal(h.service.state.restartAt, undefined);
  answers = true;
  await pass(h, 60_000 + COUNTDOWN_MS);
  assert.equal(h.calls.install, 1);
  h.service.dispose();
});

test('with beta versions on it looks every hour', async () => {
  for (const [beta, every] of [[true, BETA_INTERVAL_MS], [false, CHECK_INTERVAL_MS]] as const) {
    const h = harness({ beta: () => beta, script: { version: null } });
    await h.service.check();
    assert.deepEqual(h.clock.pending(), [every]);
    h.service.dispose();
  }
});

test('the runtime tells the work of agents from a person who is busy', () => {
  const none = { working: [], call: false, typedAt: -Infinity, now: 1_000_000 };
  assert.deepEqual(restartReadiness(none), { ready: true, reasons: [], personBusy: false });
  assert.deepEqual(restartReadiness({ ...none, working: [{ agentId: 'a' }, { agentId: 'a' }, { agentId: 'b' }, { agentId: 'a', split: { id: 's' } }] }),
    { ready: false, reasons: ['2 agents are working', '1 split is running'], personBusy: false });
  assert.deepEqual(restartReadiness({ ...none, call: true }), { ready: false, reasons: ['a person is in a call'], personBusy: true });
  assert.deepEqual(restartReadiness({ ...none, typedAt: none.now - 1000 }), { ready: false, reasons: ['a person is typing'], personBusy: true });
  assert.equal(restartReadiness({ ...none, typedAt: none.now - TYPING_MS }).ready, true);
});
