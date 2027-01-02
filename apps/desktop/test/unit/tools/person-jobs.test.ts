// Who is working: live command rows, masked detail and a stop confined to one company and one job.
// Owns: these assertions. Never: spawns a process or opens a company.

import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { test, type TestContext } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import { commandDetail, commandJobs, stopCommandJob } from '../../../src/runtime/tools/builtin/background.ts';
import type { ShellSpawn } from '../../../src/runtime/tools/builtin/files.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import { shellExec } from './late-shell.ts';

async function until(check: () => boolean | Promise<boolean>) {
  for (let i = 0; i < 200; i++) {
    if (await check()) return;
    await pause(10);
  }
  assert.fail('The command did not reach the expected state');
}

async function setup(t: TestContext) {
  const data = await mkdtemp(path.join(os.tmpdir(), 'person-jobs-'));
  const children: { stdout: PassThrough; signal: AbortSignal }[] = [];
  const shell: ShellSpawn = (_, { signal }) => {
    const stdout = new PassThrough();
    children.push({ stdout, signal });
    return Object.assign(new EventEmitter(), { stdout, stderr: null, kill: () => true });
  };
  const events: unknown[] = [], wakes: unknown[] = [], ends: string[] = [];
  const ctx = {
    agent: { id: 'agent-a' }, signal: new AbortController().signal, status() {},
    services: {
      db: { run: () => ({ changes: 1 }), tx: (fn: () => void) => fn() },
      paths: { data, workspace: data }, bus: { emit: (name: string, value: unknown) => events.push([name, value]) },
      secrets: { redact: (text: string) => text.replaceAll('private-value', '[secret]'), unfinished: () => 0 },
      wakes: { wake: (request: unknown) => wakes.push(request) },
      splits: { commandStarted: () => true, get: () => undefined, commandEnded: (_part: string, _id: string, note: string) => { ends.push(note); return true; } },
    },
  } as unknown as ToolContext;
  const s = ctx.services;
  t.after(async () => {
    for (const job of commandJobs(s)) stopCommandJob(s, job);
    await until(() => !commandJobs(s).length);
    await rm(data, { recursive: true, force: true, maxRetries: 5 });
  });
  const tool = shellExec(shell);
  const start = (args: Record<string, unknown>, as: ToolContext = ctx) => tool.run({ ...args, background: true }, as);
  return { ctx, s, children, start, events, wakes, ends, data };
}

test('person: a part and another command of the same agent, no raw command, no other company, stop only one', async (t) => {
  const { ctx, s, children, start, events, wakes, ends, data } = await setup(t);
  const input = { cwd: data, command: 'internal-script --hidden' };
  await start({ ...input, why: 'Checks\nprivate-value' }, { ...ctx, split: { splitId: 'part-a', parentConversationId: 'chat_a' } as NonNullable<ToolContext['split']> });
  await start(input);
  await until(() => children.length === 2);
  const [part, other] = commandJobs(s);
  assert.deepEqual(part, { id: part.id, agentId: 'agent-a', kind: 'command', label: 'Checks [secret]', startedAt: part.startedAt, state: 'running' });
  assert.equal(other.label, 'Background command');
  const hidden = (chat?: string) => chat === 'chat_a';
  assert.deepEqual(commandJobs(s, hidden), [other]);
  assert.equal(await commandDetail(s, part, hidden), undefined);
  assert.equal(stopCommandJob(s, part, hidden), false);
  const foreign = { ...s, db: { ...s.db } as typeof s.db };
  assert.deepEqual(commandJobs(foreign), []);
  assert.equal(await commandDetail(foreign, part), undefined);
  assert.equal(stopCommandJob(foreign, part), false);
  for (const ref of [{ ...part, kind: 'cloud' as const }, { ...part, startedAt: part.startedAt + 1 }, { ...part, agentId: 'agent-b' }]) {
    assert.equal(await commandDetail(s, ref), undefined);
    assert.equal(stopCommandJob(s, ref), false);
  }
  children[0].stdout.write('progress private-value\n');
  await until(async () => Boolean((await commandDetail(s, part))?.output));
  assert.deepEqual(await commandDetail(s, part), { output: 'progress [secret]' });
  assert.equal(stopCommandJob(s, part), true);
  assert.equal(stopCommandJob(s, part), true);
  assert.equal(commandJobs(s)[0].state, 'stopping');
  assert.equal(children[0].signal.aborted, true);
  assert.equal(children[1].signal.aborted, false);
  await until(() => commandJobs(s).length === 1);
  assert.deepEqual(commandJobs(s), [other]);
  assert.match(ends[0], /stopped by the person/);
  assert.equal(stopCommandJob(s, part), false);
  assert.equal(await commandDetail(s, part), undefined);
  assert.deepEqual(wakes, []);
  assert.deepEqual(events, Array(4).fill(['jobs.changed', {}]));
});

test('person: the row keeps its identity when memory becomes available', async (t) => {
  const { s, start, children, events, data } = await setup(t);
  let admit!: (release: () => void) => void;
  const wait = new Promise<() => void>((resolve) => { admit = resolve; });
  Object.assign(s, { heavyCommands: { enter: () => ({ wait }) } });
  await start({ cwd: data, command: 'npm test', why: 'Checks the app' });
  const [before] = commandJobs(s);
  assert.equal(before.label, 'Checks the app');
  assert.equal(before.state, 'queued');
  assert.equal(children.length, 0);
  admit(() => {});
  await until(() => children.length === 1);
  assert.deepEqual(commandJobs(s), [{ ...before, state: 'running' }]);
  assert.deepEqual(events, Array(2).fill(['jobs.changed', {}]));
  assert.equal(stopCommandJob(s, before), true);
  await until(() => !commandJobs(s).length);
});
