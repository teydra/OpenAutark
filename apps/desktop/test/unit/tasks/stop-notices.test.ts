// 2.1.204 (23.12.2026): the person's "Stop all" ends the background command and the cloud job of a task, then the turn that ran
// ends as stopped and pauses its own task – which took the word of that stop away with the task's other wakes. The word waits
// with the paused task and is read once when work on it goes on; it never wakes paused work.
// Owns: these checks with the real task service, ownership, wake queue, latch and jobs. Never: a real shell, a real machine.

import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { bindWorkStop, WorkStop } from '../../../src/runtime/agents/work-stop.ts';
import { cloudTools } from '../../../src/runtime/cloud/tools.ts';
import { createCloud, stopCloud } from '../../../src/runtime/compose/cloud.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { fileTools } from '../../../src/runtime/tools/builtin/files.ts';
import type { ToolContext, ToolOutput } from '../../../src/runtime/tools/types.ts';
import type { CloudJob } from '../../../src/shared/model/cloud-machine.ts';
import { isPaused } from '../../../src/shared/model/tasks.ts';
import { agent, harness } from '../chat/harness.ts';
import { FakeMachine, machineRow } from '../cloud/fake.ts';
import { HeldClock } from '../cloud/part-world.ts';

const said = (out: ToolOutput) => out.content.map((part) => (part.type === 'text' ? part.text : '')).join('\n');
const ticks = async () => { for (let i = 0; i < 40; i++) await new Promise<void>((resolve) => { setImmediate(resolve); }); };

function world(t: TestContext) {
  const data = mkdtempSync(path.join(os.tmpdir(), 'stop-notice-'));
  const h = harness();
  h.db.run('PRAGMA foreign_keys = OFF'); // the fake org keeps its agents in memory, not in the agents table
  h.org.add(agent('ag_one', 'Mira'));
  const off = h.ownership.start();
  const task = h.tasks.create({ title: 'Build', assigneeKind: 'agent', assigneeId: 'ag_one', createdBy: 'human' });
  h.db.run('DELETE FROM wakes'); // its turn runs: what woke it is read
  const kv = new KvRepo(h.db);
  kv.set('cloud.machines', 'cm_one', machineRow(), 0);
  const clock = new HeldClock();
  const machine = new FakeMachine(clock);
  machine.plan = () => ({ ms: 5 * 60_000 });
  clock.held = () => kv.list<CloudJob>('cloud.jobs').some(({ value }) => value.state === 'running' && !value.stopping);
  // like the dispatcher: the halted turn ends a moment after the stop, its task pauses then (agents/turn-finish.ts)
  let ends = () => {};
  const haltAll = () => { ends = () => h.ownership.afterTurn({ taskId: task.id, agentId: 'ag_one', outcome: 'stopped' } as never); return { runIds: ['run_1'] }; };
  Object.assign(h.services, { paths: { data, workspace: data, temp: data, accounts: data, resources: data }, secrets: { redact: (text: string) => text }, accounts: { get: () => undefined, list: () => [] } });
  Object.assign(h.services.dispatcher, { setHalted() {}, haltAll });
  const stop = new WorkStop({ services: () => h.services });
  bindWorkStop(h.services, stop);
  createCloud(h.services, { supervisor: {} as never, finder: { find: async () => null }, channel: machine, clock });
  t.after(async () => { stopCloud(h.services); clock.go(); off(); await ticks(); rmSync(data, { recursive: true, force: true, maxRetries: 5 }); });
  const exec = fileTools({ shell: (_command, options) => {
    const child = Object.assign(new EventEmitter(), { pid: 100, stdout: new EventEmitter(), stderr: null, kill: () => true });
    options.signal?.addEventListener('abort', () => setImmediate(() => child.emit('close', null)), { once: true });
    return child as never;
  } }).find((item) => item.name === 'shell.exec')!;
  const ctx = () => ({ agent: { id: 'ag_one', name: 'Mira' }, runId: 'run_1', mode: 'manager', services: h.services, signal: new AbortController().signal, status() {}, taskId: task.id }) as unknown as ToolContext;
  const command = async () => /as (bg_\w+)/.exec(said(await exec.run({ command: 'npm test', background: true } as never, ctx())))![1];
  const job = async () => { const id = /^Job (cj_\w+)/.exec(said(await cloudTools[0].run({ script: 'npm test', name: 'Tests' }, ctx())))![1]; await ticks(); return id; };
  /** How often the wakes of the agent tell of `id`. */
  const told = (id: string) => h.wakeRows().filter((row) => row.agent_id === 'ag_one').map((row) => row.note ?? '').join('\n').split(id).length - 1;
  const kept = () => kv.list('stop.notice').length;
  const taskNow = () => h.tasks.get(task.id)!;
  return { h, task, stop, command, job, told, kept, taskNow, turnEnds: async () => { ends(); await ticks(); } };
}

for (const kind of ['command', 'job'] as const) {
  for (const order of ['turn ends last', 'turn ends first'] as const) {
    test(`"Stop all", ${kind}, ${order}: the word waits with the paused task and is read once when work on it goes on`, async (t) => {
      const w = world(t);
      const id = await w[kind]();
      w.stop.stop();
      if (order === 'turn ends last') { await ticks(); assert.equal(w.told(id), 1); }
      await w.turnEnds();
      assert.equal(isPaused(w.taskNow()), true);
      await ticks();
      w.stop.resume(); await ticks();
      assert.equal(w.told(id), 0, 'paused work does not start by itself');
      w.h.tasks.resume(w.task.id, 'human'); await ticks();
      assert.equal(w.told(id), 1);
      w.h.db.run('DELETE FROM wakes'); // its turn reads it
      w.h.tasks.pause(w.task.id, 'human'); w.h.tasks.resume(w.task.id, 'human'); await ticks();
      assert.deepEqual([w.told(id), w.kept()], [0, 0], 'once, and nothing stays behind');
    });
  }
}

test('"Stop all" and a task that is dropped while it is paused: nobody goes on with it, so nobody is told', async (t) => {
  const w = world(t);
  const [command, job] = [await w.command(), await w.job()];
  w.stop.stop(); await ticks(); await w.turnEnds();
  assert.equal(w.kept(), 2);
  w.h.tasks.finish(w.task.id, { status: 'dropped', summary: 'Not needed' }, 'human'); await ticks();
  w.stop.resume(); await ticks();
  assert.deepEqual([w.told(command), w.told(job), w.kept()], [0, 0, 0]);
});
