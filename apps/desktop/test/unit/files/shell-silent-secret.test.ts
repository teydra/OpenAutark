// 6.1.14 (23.12.2026): a silent command shows the end of its output, because a question stands there. A program that writes in blocks
// can stop in the middle of a stored value, and a password may hold the very characters a question ends in. Then the end stays out,
// wherever it could show: the answer of its call while it runs, the word it sends by itself, a wait on it, its end at its limit.
// Owns: these assertions only. Never: starts a real shell, or holds a real value.

import { EventEmitter } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import type { QuietHears } from '../../../src/runtime/agents/quiet-commands.ts';
import { Redactor } from '../../../src/runtime/secrets/redact.ts';
import type { ShellSpawn } from '../../../src/runtime/tools/builtin/files.ts';
import { ShellOutput } from '../../../src/runtime/tools/builtin/shell-output.ts';
import type { ToolContext, ToolOutput } from '../../../src/runtime/tools/types.ts';
import { CALL_SECONDS } from '../../../src/runtime/waits/late.ts';
import { shellExec } from '../tools/late-shell.ts';

const LIMIT = { timeout: 30_000 };
const VALUE = 'orangeviolet:rest?of(it)all';
const QUESTION = 'Overwrite the old archive? (y/n) ';
const textOf = (out: ToolOutput) => out.content.map((part) => (part.type === 'text' ? part.text : '')).join('\n');
const logOf = (file: string) => { try { return readFileSync(file, 'utf8'); } catch { return ''; } };
const flush = async () => { for (let i = 0; i < 20; i++) await new Promise<void>((resolve) => setImmediate(resolve)); };

/** Runs a command that writes `out` and `err` and falls silent: what is shown of it where its call is answered while it runs, in
 *  the word it sends by itself, to a wait on it, and at the end its limit makes. */
async function hang(t: TestContext, out: string, err = '', secrets: Record<string, unknown> = {}): Promise<{ answered: string; word: string; waited: string; ended: string }> {
  t.mock.timers.reset();
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
  const data = mkdtempSync(path.join(os.tmpdir(), 'silent-secret-'));
  t.after(() => rmSync(data, { recursive: true, force: true, maxRetries: 5 }));
  const redactor = new Redactor();
  redactor.set('fixture', VALUE);
  const children: Array<{ stdout: EventEmitter; stderr: EventEmitter }> = [];
  const hears: QuietHears[] = [];
  const wakes: string[] = [];
  const shell: ShellSpawn = (_command, options) => {
    const child = Object.assign(new EventEmitter(), { pid: 100, stdout: new EventEmitter(), stderr: new EventEmitter(), kill: () => true });
    options.signal?.addEventListener('abort', () => child.emit('close', null), { once: true });
    children.push(child);
    return child as unknown as ReturnType<ShellSpawn>;
  };
  const ctx = {
    agent: { id: 'ag_ada', name: 'Ada' }, runId: 'run_1', taskId: 'task_1', mode: 'coding', signal: new AbortController().signal, status() {},
    services: {
      paths: { workspace: process.cwd(), data }, wakes: { wake: (wake: { note: string }) => wakes.push(wake.note) },
      secrets: { redact: (text: string) => redactor.redact(text), unfinished: (text: string) => redactor.unfinished(text), ...secrets },
      quietCommands: { watch: (_pid: number, one: QuietHears) => { hears.push(one); return { output() {}, limitIn() {}, works: async () => false, end() {} }; } },
    },
  } as unknown as ToolContext;
  const call = (args: Record<string, unknown>) => shellExec(shell).run(args, ctx);
  const told = async (count: number) => { for (let i = 0; i < 2000 && wakes.length < count; i++) await flush(); return wakes[count - 1]; };
  /** Started and answered while it runs; its lines are in its log then. */
  const goesOn = async () => {
    const first = call({ command: 'node job.js', timeoutSeconds: 1200 }); await flush();
    const child = children.at(-1)!;
    child.stdout.emit('data', `step 1\n${'.'.repeat(600)}\n${out}`);
    if (err) child.stderr.emit('data', err);
    t.mock.timers.tick(CALL_SECONDS * 1000);
    const answered = textOf(await first);
    const [, id, file] = /as (bg_\w+)[\s\S]*Its log: (.+?) \(files/.exec(answered)!;
    for (let i = 0; i < 2000 && !logOf(file).includes('step 1'); i++) await flush();
    return { answered, id };
  };
  const silent = () => hears.at(-1)!.quiet({ ms: 300_000, processes: 2, data: true });

  const { answered } = await goesOn();
  silent();
  const word = await told(1);
  const { id } = await goesOn();
  const waiting = call({ wait: id, seconds: 600 }); await flush();
  silent();
  const waited = textOf(await waiting);
  t.mock.timers.tick(1_200_000);
  const ended = await told(2);
  await told(3);
  return { answered, word, waited, ended };
}

test('a question shows to its end wherever the command is read', LIMIT, async (t) => {
  const { word, waited, ended } = await hang(t, QUESTION);
  assert.ok(word.endsWith(`\n${QUESTION}`), word.slice(-200));
  assert.ok(waited.endsWith(`\n${QUESTION}`), waited.slice(-200));
  assert.ok(ended.endsWith(`\n${QUESTION}`), ended.slice(-200));
});

test('a stored password cut in two after a colon, a question mark or a bracket shows in none of them', LIMIT, async (t) => {
  for (const half of ['orangeviolet:', 'orangeviolet:rest?', 'orangeviolet:rest?of(it)', 'orangevio']) {
    const { answered, word, waited, ended } = await hang(t, `Use ${half}`);
    assert.match(answered, /\nstep 1\n[\s\S]*its last 512 characters not shown yet\]$/);
    assert.match(word, /No sign of work|no sign of work/);
    assert.match(waited, /sign of work[\s\S]*\nstep 1\n/);
    assert.match(ended, /exit timeout\nstep 1\n[\s\S]*its last 512 characters left out\]$/);
    for (const said of [answered, word, waited, ended]) assert.ok(!said.includes('orange'), half);
  }
});

test('nor when its rest stands on the other pipe', LIMIT, async (t) => {
  const said = await hang(t, 'Use orangeviolet:', 'rest?');
  for (const text of Object.values(said)) assert.doesNotMatch(text, /orange|rest\?/);
});

test('where nobody can say whether a value begins there, the end stays out', LIMIT, async (t) => {
  for (const unfinished of [undefined, () => { throw new Error('fixture'); }]) {
    const { answered, word, waited, ended } = await hang(t, QUESTION, '', { unfinished });
    for (const said of [answered, word, waited, ended]) assert.ok(!said.includes('Overwrite'), said);
    for (const said of [answered, waited, ended]) assert.ok(said.includes('step 1'), said);
  }
});

test('a long value: all of its half is left out, also of a pipe that outgrew its budget', () => {
  const long = Array.from({ length: 900 }, (_, index) => `k${index}`).join('');
  const redactor = new Redactor();
  redactor.set('fixture', long);
  const redact = (text: string) => redactor.redact(text);
  const starts = (raw: string) => redactor.unfinished(raw);
  for (const before of [40_000, 600 * 1024]) {
    const [out, err] = [new ShellOutput(), new ShellOutput()];
    out.append(`${'.'.repeat(before)}\n`);
    out.append(long.slice(0, 2_000));
    err.append('Continue? ');
    assert.equal(out.half(starts), 2_000);
    const [shown, other] = ShellOutput.sofar([out, err], redact, starts, 'running', true);
    assert.ok(!shown!.includes('k0k1') && !shown!.includes('k100'), String(before));
    assert.match(shown!, /its last 16000 characters not shown yet\]$/);
    assert.match(other!, /^\n… \[still running: its last 10 characters not shown yet\]$/);
  }
});
