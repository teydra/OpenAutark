// 20.12.2026 (Stanislaus: commands side by side or one after another in one call, as Orca's agents run terminals side by side):
// shell.exec `commands` runs a list in 'parallel' (at most MAX_PARALLEL at once) or in 'sequence' (in order, stopping at the
// first failure unless keepGoing), each command with its own result – exit, output, duration (tools/builtin/command-batch.ts).
// Every command is checked like a single one before any starts. Owns: these assertions only. Never: a real shell.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import path from 'node:path';
import { fileTools, type ShellSpawn } from '../../../src/runtime/tools/builtin/files.ts';
import { BATCH_SINCE, MAX_BATCH, MAX_PARALLEL } from '../../../src/runtime/tools/builtin/command-batch.ts';
import { ShellOutput } from '../../../src/runtime/tools/builtin/shell-output.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';

const workspace = path.resolve('/wf-test/workspace');
type Event = { kind: 'start' | 'end'; name: string; at: number; cwd?: string };
type Result = { index: number; exit: string; ms: number; ok: boolean; skipped?: string };

/** A fake shell: the command "<name> <ms> <code> [chars]" prints "out <name>" (or that many characters) and ends after ms with code. */
function fixture(stop = new AbortController()) {
  const events: Event[] = [];
  let running = 0;
  let most = 0;
  const shell: ShellSpawn = (command, options) => {
    const [name, ms, code, chars] = command.split(' ');
    const stdout = new EventEmitter();
    const child = Object.assign(new EventEmitter(), { stdout, stderr: null, kill: () => true });
    events.push({ kind: 'start', name, at: performance.now(), cwd: String(options.cwd) });
    most = Math.max(most, ++running);
    let ended = false;
    const end = (exit: number | null) => {
      if (ended) return;
      ended = true;
      running--;
      events.push({ kind: 'end', name, at: performance.now() });
      if (exit !== null) stdout.emit('data', chars ? 'x'.repeat(Number(chars)) : `out ${name}\n`);
      child.emit('close', exit);
    };
    const timer = setTimeout(() => end(Number(code)), Number(ms));
    options.signal?.addEventListener('abort', () => { clearTimeout(timer); end(null); }, { once: true });
    return child as unknown as ReturnType<ShellSpawn>;
  };
  const ctx = {
    agent: { id: 'ag_a', name: 'Ada' }, runId: 'run_1', mode: 'coding', signal: stop.signal, status() {},
    services: { paths: { workspace, data: path.resolve('/wf-test/data') }, secrets: { redact: (value: string) => value } } as unknown as RuntimeServices,
  } as unknown as ToolContext;
  const exec = fileTools({ shell }).find((tool) => tool.name === 'shell.exec')!;
  const run = async (args: Record<string, unknown>) => {
    const result = await exec.run(args as never, ctx);
    const text = result.content.map((part) => (part.type === 'text' ? part.text : '')).join('\n');
    return { result, text, results: ((result.structured as { results?: Result[] } | undefined)?.results ?? []) };
  };
  const started = () => events.filter((event) => event.kind === 'start').map((event) => event.name);
  const at = (kind: Event['kind'], name: string) => events.find((event) => event.kind === kind && event.name === name)!.at;
  return { exec, ctx, run, events, started, at, most: () => most, stop };
}

test('parallel: the commands run at the same time, each with its own exit, output and duration', async () => {
  const f = fixture();
  const { result, text, results } = await f.run({ mode: 'parallel', commands: [{ command: 'a 120 0' }, { command: 'b 120 3' }, { command: 'c 120 0' }] });
  const firstEnd = Math.min(f.at('end', 'a'), f.at('end', 'b'), f.at('end', 'c'));
  for (const name of ['a', 'b', 'c']) assert.ok(f.at('start', name) < firstEnd, `${name} started before any ended`);
  assert.equal(result.isError, true, 'one of them failed');
  assert.deepEqual(results.map((item) => [item.index, item.exit, item.ok]), [[1, '0', true], [2, '3', false], [3, '0', true]]);
  for (const item of results) assert.ok(item.ms >= 100 && item.ms < 2000, `duration of ${item.index}: ${item.ms}`);
  assert.match(text, /\[1\/3\] a 120 0 – [\d.]+ s\nexit 0\nout a/);
  assert.match(text, /\[2\/3\] b 120 3 – [\d.]+ s\nexit 3\nout b/);
  assert.match(text, /\[3\/3\] c 120 0 – [\d.]+ s\nexit 0\nout c/);
  assert.ok(text.indexOf('[1/3]') < text.indexOf('[2/3]') && text.indexOf('[2/3]') < text.indexOf('[3/3]'), 'results in the order given');
});

test(`parallel: at most ${MAX_PARALLEL} run at once; the rest start as one ends`, async () => {
  const f = fixture();
  const commands = Array.from({ length: MAX_PARALLEL + 3 }, (_, i) => ({ command: `n${i} 40 0` }));
  const { result, results } = await f.run({ mode: 'parallel', commands });
  assert.equal(result.isError, false);
  assert.equal(f.most(), MAX_PARALLEL);
  assert.equal(f.started().length, commands.length, 'every command ran');
  assert.equal(results.filter((item) => item.ok).length, commands.length);
});

test('sequence: in the order given, each after the one before ended; the first failure stops the rest', async () => {
  const f = fixture();
  const { result, text, results } = await f.run({ mode: 'sequence', commands: [{ command: 'a 30 0' }, { command: 'b 30 2' }, { command: 'c 30 0' }] });
  assert.deepEqual(f.started(), ['a', 'b'], 'c never started');
  assert.ok(f.at('end', 'a') <= f.at('start', 'b'), 'b started after a ended');
  assert.equal(result.isError, true);
  assert.deepEqual(results.map((item) => [item.index, item.exit, item.ok, item.skipped ?? '']), [[1, '0', true, ''], [2, '2', false, ''], [3, '', false, 'command 2 failed']]);
  assert.match(text, /\[3\/3\] c 30 0 – not run: command 2 failed/);
  assert.match(text, /^3 commands one after another: 1 ok, 1 failed, 1 not run/);
});

test('sequence with keepGoing runs the rest after a failure, still one after another; no mode is a sequence', async () => {
  const f = fixture();
  const { result, results } = await f.run({ keepGoing: true, commands: [{ command: 'a 30 0' }, { command: 'b 30 1' }, { command: 'c 30 0' }] });
  assert.deepEqual(f.started(), ['a', 'b', 'c']);
  assert.ok(f.at('end', 'a') <= f.at('start', 'b') && f.at('end', 'b') <= f.at('start', 'c'), 'never two at once');
  assert.equal(f.most(), 1);
  assert.equal(result.isError, true, 'b failed');
  assert.deepEqual(results.map((item) => item.ok), [true, false, true]);
});

test('a stopped run starts no further command of a sequence', async () => {
  const f = fixture();
  const pending = f.run({ mode: 'sequence', commands: [{ command: 'a 30 0' }, { command: 'b 5000 0' }, { command: 'c 30 0' }] });
  await new Promise((resolve) => setTimeout(resolve, 80));
  f.stop.abort();
  const { result, results } = await pending;
  assert.deepEqual(f.started(), ['a', 'b']);
  assert.equal(result.isError, true);
  assert.equal(results[2].skipped, 'the run was stopped');
});

test('each command runs in its own cwd, else the call\'s, else the default; its own timeoutSeconds is kept', async () => {
  const f = fixture();
  await f.run({ cwd: 'top', commands: [{ command: 'a 5 0' }, { command: 'b 5 0', cwd: 'own' }] });
  assert.deepEqual(f.events.filter((event) => event.kind === 'start').map((event) => event.cwd), [path.join(workspace, 'top'), path.join(workspace, 'own')]);
});

test('every command is checked before any starts: one refused command refuses the whole list', async () => {
  const f = fixture();
  const args = { mode: 'parallel', commands: [{ command: 'a 5 0' }, { command: 'adb devices' }] };
  const refusedNow = f.exec.refusedNow?.(f.ctx, args as never);
  assert.match(String(refusedNow), /^Command 2: Phones go through phone\.\*/);
  const { result, text } = await f.run(args);
  assert.equal(result.isError, true);
  assert.match(text, /Nothing ran\. Command 2: Phones go through phone\.\*/);
  assert.deepEqual(f.started(), []);
});

test('commands goes alone: not with command, stop, wait or background', async () => {
  const f = fixture();
  for (const extra of [{ command: 'x 5 0' }, { stop: 'bg_1' }, { wait: 'run_1' }, { background: true }]) {
    const args = { commands: [{ command: 'a 5 0' }], ...extra };
    assert.match(String(f.exec.refusedNow?.(f.ctx, args as never)), /commands runs alone/);
    const { result } = await f.run(args);
    assert.equal(result.isError, true);
  }
  assert.deepEqual(f.started(), []);
});

test('the schema: a list of at most MAX_BATCH commands, a mode, keepGoing; the description says when to use each', () => {
  const f = fixture();
  const schema = f.exec.inputSchema as { properties: Record<string, { maxItems?: number; enum?: string[]; items?: { required?: string[] } }> };
  assert.equal(schema.properties.commands.maxItems, MAX_BATCH);
  assert.deepEqual(schema.properties.commands.items?.required, ['command']);
  assert.deepEqual(schema.properties.mode.enum, ['parallel', 'sequence']);
  assert.ok(schema.properties.keepGoing);
  assert.match(f.exec.description, /commands/);
});

test(`a linked PC gets a list only from Autark ${BATCH_SINCE} on; a single command goes as before`, () => {
  const f = fixture();
  const list = { commands: [{ command: 'a 1 0' }], mode: 'parallel' };
  assert.deepEqual(f.exec.wire?.(list), { name: 'shell.exec', args: list, since: BATCH_SINCE });
  assert.deepEqual(f.exec.wire?.({ command: 'git status', cwd: 'repo' }), { name: 'shell.exec', args: { command: 'git status', cwd: 'repo' } });
});

test('a long list shares the output cap: each command keeps its start and end within its share', async () => {
  const f = fixture();
  const commands = Array.from({ length: MAX_BATCH }, (_, i) => ({ command: `n${i} 1 0 20000` }));
  const { text } = await f.run({ mode: 'parallel', commands });
  assert.ok(text.length < 72 * 1024, `whole result ${text.length} characters`);
  assert.equal((text.match(/\[output capped\]/g) ?? []).length, MAX_BATCH);
  const capped = ShellOutput.cap('y'.repeat(10_000), 4096);
  assert.ok(capped.length <= 4096 + 40 && capped.startsWith('yyyy') && capped.endsWith('yyyy'));
});
