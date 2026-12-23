// 23.12.2026: a person's Stop ends what a turn left running, also on a task somebody else marked done. Marking it done cuts
// the turn too (tasks/owners.ts: at once for a person, after its grace for a colleague), and that alone ends no server.
// Every case runs through the real task service, stopRuns, grace timer, dispatcher and end of the turn (integration/world.ts).
// The Stop does so at the press: a turn that waits for memory, throws after it or dies with the app never reaches its own end.
// Owns: these assertions. Never: a real shell, engine or cloud machine.

import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { WorkStop } from '../../../src/runtime/agents/work-stop.ts';
import { RELEASE_MS } from '../../../src/runtime/agents/dispatch-settle.ts';
import { TAKEN_GRACE_MS } from '../../../src/runtime/tasks/owners.ts';
import type { TaskOwnership } from '../../../src/runtime/tasks/ownership.ts';
import { fileTools } from '../../../src/runtime/tools/builtin/files.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import { isPaused } from '../../../src/shared/model/tasks.ts';
import { agent } from '../chat/harness.ts';
import { boot, type TurnContext } from '../integration/world.ts';

/** Mira's turn on her task: it starts a server in the background and a cloud job, and goes on. `deaf`: her engine ignores every abort. */
async function working(t: TestContext, options: { deaf?: boolean; ends?: boolean } = {}) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const data = mkdtempSync(path.join(os.tmpdir(), 'stop-wins-'));
  const servers: Array<{ ended: boolean; end: () => void }> = [];
  const cloudStops: string[] = [];
  const cloud = { jobs: { stopOf: () => { cloudStops.push('of its task'); }, stopAll: () => { cloudStops.push('all'); } } };
  /** `full`: a turn waits for memory until its Stop. */
  const memory = { full: false };
  let said = 'none';
  const exec = fileTools({
    shell: (_command, given) => {
      const child = new EventEmitter();
      const out = new PassThrough();
      const one = { ended: false, end: () => { if (one.ended) return; one.ended = true; out.end(); setImmediate(() => child.emit('close', null)); } };
      given.signal?.addEventListener('abort', one.end, { once: true });
      servers.push(one);
      return Object.assign(child, { stdout: out, stderr: null, kill: () => { one.end(); return true; } }) as never;
    },
  }).find((item) => item.name === 'shell.exec')!;
  const serve = async (turn: TurnContext) => {
    const ctx = { agent: { id: turn.agentId, name: 'Mira' }, runId: turn.runId, taskId: turn.taskId, mode: 'general', services: w.services, signal: new AbortController().signal, status: () => {} };
    said = JSON.stringify(await exec.run({ command: 'node server.js', background: true } as never, ctx as unknown as ToolContext));
  };
  const w = boot({
    agents: [agent('ag_one', 'Mira'), agent('ag_two', 'Noah')],
    brain: async (turn) => {
      if (turn.agentId !== 'ag_one') return { text: 'Fine.' };
      if (!servers.length) {
        await serve(turn);
        if (options.ends) return { text: 'The server runs.' };
      }
      if (options.deaf) await new Promise(() => {});
      return { hang: true };
    },
    memoryGate: {
      acquire: async ({ signal }) => (memory.full ? new Promise<undefined>((resolve) => { signal.addEventListener('abort', () => resolve(undefined), { once: true }); }) : () => {}),
      engineStarts: () => {},
    },
  });
  const settings = w.services.settings.get();
  w.services.settings.get = () => ({ ...settings, routing: { ...settings.routing, allowPaidFallback: true } }); // the world's one account is a paid one
  Object.assign(w.services.paths, { workspace: process.cwd(), data });
  Object.assign(w.services, { cloud });
  const off = (w.services.ownership as TaskOwnership).start();
  w.start();
  t.after(async () => { servers.forEach((one) => one.end()); await w.settle(12); off(); w.crash(); w.db.close(); rmSync(data, { recursive: true, force: true, maxRetries: 5 }); });
  const task = w.tasks.create({ title: 'Build the page', assigneeKind: 'agent', assigneeId: 'ag_one', createdBy: 'human' });
  await w.settle(16);
  assert.equal(servers.length, 1, `the turn started its server (turns: ${w.turns.length}, runs: ${JSON.stringify(w.db.all('SELECT status, error FROM runs'))}, answer: ${said})`);
  const running = () => w.dispatcher.activity().filter((run) => run.agentId === 'ag_one' && run.taskId === task.id);
  const markDone = (by: string) => { w.clock.advance(1000); w.tasks.finish(task.id, { status: 'done', summary: 'Built' }, by); };
  const pass = async (ms: number) => { w.clock.advance(ms); t.mock.timers.tick(ms); await w.settle(16); };
  /** The person's Stop, as the Stop button of the chat gives it. */
  const stop = () => { const run = running()[0]; assert.ok(run, 'a turn runs that can be stopped'); void w.dispatcher.interrupt(run.agentId, run.conversationId); };
  const left = () => ({ server: servers[0].ended ? 'ended' : 'runs', cloud: cloudStops.length ? 'stopped' : 'runs' });
  /** The person writes in the task's thread. */
  const line = async (body: string) => { w.chats.send({ conversationId: task.id, authorId: 'human', body }); await w.settle(16); };
  const now = () => { const { status, ...rest } = w.tasks.get(task.id)!; return isPaused({ status, ...rest }) ? 'paused' : status; };
  return { w, task, cloud, cloudStops, memory, running, markDone, pass, stop, left, line, now };
}

const ALL_ON = { server: 'runs', cloud: 'runs' };
const ALL_OVER = { server: 'ended', cloud: 'stopped' };

for (const deaf of [false, true]) {
  const engine = deaf ? ' (its engine ignores the abort, so the turn is released)' : '';

  test(`the person's Stop in the grace time after a colleague marked the task done ends its server and its cloud job${engine}`, async (t) => {
    const one = await working(t, { deaf });
    one.markDone('ag_two');
    await one.pass(TAKEN_GRACE_MS / 2);
    assert.equal(one.running().length, 1, 'the turn has its grace');
    assert.deepEqual(one.left(), ALL_ON);
    one.stop();
    await one.pass(RELEASE_MS);
    assert.equal(one.running().length, 0);
    assert.deepEqual(one.left(), ALL_OVER);
    assert.equal(one.w.tasks.get(one.task.id)!.status, 'done');
  });

  for (const by of ['human', 'ag_two']) {
    test(`the person's Stop holds when ${by === 'human' ? 'the person' : 'a colleague'} marks the task done before the turn has ended${engine}`, async (t) => {
      const one = await working(t, { deaf });
      one.stop();
      one.markDone(by);
      assert.equal(one.running().length, 1, 'the turn has not ended yet');
      await one.pass(RELEASE_MS);
      assert.equal(one.running().length, 0);
      assert.deepEqual(one.left(), ALL_OVER);
      assert.equal(one.w.tasks.get(one.task.id)!.status, 'done');
    });
  }

  test(`a turn cut after its grace, with no Stop, leaves its server and its cloud job running${engine}`, async (t) => {
    const one = await working(t, { deaf });
    one.markDone('ag_two');
    await one.pass(TAKEN_GRACE_MS);
    await one.pass(RELEASE_MS);
    assert.equal(one.running().length, 0, 'the grace is over, the turn too');
    assert.deepEqual(one.left(), ALL_ON);
  });

  test(`a turn cut because the person marked its task done leaves its server and its cloud job running${engine}`, async (t) => {
    const one = await working(t, { deaf });
    one.markDone('human');
    await one.pass(RELEASE_MS);
    assert.equal(one.running().length, 0);
    assert.deepEqual(one.left(), ALL_ON);
  });
}

test('the person\'s Stop right after they marked the task done, while the turn is still ending, ends its server and its cloud job', async (t) => {
  const one = await working(t, { deaf: true });
  one.markDone('human');
  await one.pass(RELEASE_MS / 2);
  one.stop();
  await one.pass(RELEASE_MS);
  assert.equal(one.running().length, 0);
  assert.deepEqual(one.left(), ALL_OVER);
});

test('the person\'s Stop of a later turn on a task a colleague marked done ends the server of the turn before', async (t) => {
  const one = await working(t, { ends: true });
  one.markDone('ag_two');
  await one.pass(TAKEN_GRACE_MS);
  assert.equal(one.running().length, 0);
  assert.deepEqual(one.left(), ALL_ON);
  await one.line('Is the page up?');
  assert.equal(one.running().length, 1, 'the line woke her on the done task');
  one.stop();
  await one.pass(RELEASE_MS);
  assert.deepEqual(one.left(), ALL_OVER);
  assert.equal(one.w.tasks.get(one.task.id)!.status, 'done');
});

for (const state of ['done', 'open'] as const) {
  /** Her first turn left the server and the job running; the person's line wakes her again, and that turn gets the Stop. */
  const later = async (t: TestContext, full: boolean) => {
    const one = await working(t, { ends: true });
    if (state === 'done') { one.markDone('ag_two'); await one.pass(TAKEN_GRACE_MS); }
    assert.deepEqual([one.running().length, one.left()], [0, ALL_ON]);
    one.memory.full = full;
    await one.line('Is the page up?');
    assert.deepEqual([one.running().length, one.w.turns.filter((turn) => turn.agentId === 'ag_one').length], [1, full ? 1 : 2]);
    return one;
  };
  const after = state === 'done' ? 'done' : 'paused';

  test(`the person's Stop of a turn that still waits for memory, its task ${state}: the server and the cloud job end at once`, async (t) => {
    const one = await later(t, true);
    one.stop();
    assert.deepEqual([one.left(), one.now()], [ALL_OVER, after], 'at the press');
    await one.pass(RELEASE_MS);
    assert.deepEqual([one.running().length, one.left(), one.now()], [0, ALL_OVER, after]);
  });

  test(`the person's Stop of a turn that then throws, its task ${state}: the server and the cloud job end`, async (t) => {
    const one = await later(t, false);
    const errors = t.mock.method(one.w.services.log, 'error', () => {});
    t.mock.method(one.w.services.runs, 'finish', () => { throw new Error('the disk is full'); }, { times: 1 });
    one.stop();
    await one.w.settle(16); // the turn itself ends, before its release would close the run and take the error
    assert.deepEqual(errors.mock.calls.map((call) => (call.arguments as unknown[])[0]), ['turn crashed']);
    assert.deepEqual([one.running().length, one.left(), one.now()], [0, ALL_OVER, after]);
  });

  test(`the person's Stop, and Autark dies before the turn has ended, its task ${state}: the cloud job was stopped, and nothing starts again`, async (t) => {
    const one = await working(t, { deaf: true });
    if (state === 'done') { one.markDone('ag_two'); await one.pass(TAKEN_GRACE_MS / 2); }
    one.stop();
    await one.w.settle(4);
    assert.equal(one.running().length, 1, 'the turn has not ended');
    one.w.crash();
    const next = boot({ agents: [agent('ag_one', 'Mira'), agent('ag_two', 'Noah')], db: one.w.db, clock: one.w.clock, brain: async () => ({ text: 'Fine.' }) });
    next.services.settings.get = one.w.services.settings.get;
    Object.assign(next.services, { cloud: one.cloud });
    const off = (next.services.ownership as TaskOwnership).start();
    next.start();
    await next.settle(16);
    off();
    next.crash();
    assert.deepEqual([one.left(), one.now(), next.turns.length], [ALL_OVER, after, 0]);
  });
}

test('the person stops a turn and at once has the task go on, before that turn has ended: it goes on', async (t) => {
  const one = await working(t, { deaf: true });
  one.stop();
  assert.equal(one.now(), 'paused');
  await one.line('Go on, but with the blue logo.');
  await one.pass(RELEASE_MS);
  assert.equal(one.now(), 'open', 'the end of the stopped turn does not pause it again');
  assert.match(one.w.turns.at(-1)!.input, /blue logo/);
  assert.equal(one.running().length, 1);
});

test('"Stop all" tells each cloud job itself before the work of the tasks ends: one stopped with its task would tell its agent nothing', async (t) => {
  const one = await working(t);
  new WorkStop({ services: () => one.w.services }).stop();
  assert.deepEqual([one.cloudStops[0], one.cloudStops.includes('of its task'), one.now()], ['all', true, 'paused']);
  await one.pass(RELEASE_MS);
  assert.equal(one.running().length, 0);
});
