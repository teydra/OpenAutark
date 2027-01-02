// shell.exec's soft time limit (Stanislaus 20.12.2026, after an agent's turn sat ~40 minutes in one test call without a word):
// each kind of command gets its own wait (tools/builtin/command-kinds.ts) – a search less than a build. When it is reached,
// the command is not stopped: the call answers "Timeout reached" with the output so far and an id, and the agent waits on
// (`wait`, with or without `seconds`) or ends it (`stop`). The hard limit (`timeoutSeconds`) still ends it. A list of
// commands (command-batch.ts) gives each the same wait and starts none after one is held.
// Owns: these assertions only. Never: starts a real shell.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { fileTools, type ShellSpawn } from '../../../src/runtime/tools/builtin/files.ts';
import { commandKind, SOFT_SECONDS, softSeconds } from '../../../src/runtime/tools/builtin/command-kinds.ts';
import { runCommand } from '../../../src/runtime/tools/builtin/command.ts';
import type { ToolContext, ToolOutput } from '../../../src/runtime/tools/types.ts';

const LIMIT = { timeout: 15_000 }; // a red run fails instead of hanging: the mocked clock never ends a command on its own
const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
const textOf = (result: ToolOutput) => (result.content[0]?.type === 'text' ? result.content[0].text : '');

function fixture(agentId = 'ag_ada') {
  const children: Array<{ stdout: EventEmitter; close: (code: number) => void; signal: () => AbortSignal | undefined }> = [];
  const shell: ShellSpawn = (_command, options) => {
    const stdout = new EventEmitter();
    const child = Object.assign(new EventEmitter(), { stdout, stderr: null, kill: () => true });
    const signal = options.signal;
    signal?.addEventListener('abort', () => child.emit('close', null), { once: true }); // the real spawn ends the tree and closes
    children.push({ stdout, close: (code) => child.emit('close', code), signal: () => signal });
    return child as unknown as ReturnType<ShellSpawn>;
  };
  const tool = fileTools({ shell }).find((item) => item.name === 'shell.exec')!;
  const turn = new AbortController();
  let go = new AbortController(); // of the newest call (McpHub.letGo)
  const ctx = (id = agentId) => ({
    agent: { id, name: 'Ada' }, runId: 'run_1', taskId: 'task_1', mode: 'coding', signal: turn.signal, letGo: (go = new AbortController()).signal, status() {},
    services: { paths: { workspace: process.cwd() }, secrets: { redact: (value: string) => value } },
  }) as unknown as ToolContext;
  const run = (args: Record<string, unknown>, id?: string) => tool.run(args as never, ctx(id));
  return { run, children, turn, called: () => go.abort(), ctx };
}
const idIn = (text: string) => /wait: "(run_\w+)"/.exec(text)?.[1] ?? '';

test('each kind of command gets its own soft wait: a search or a read short, a network call longer, a build or test longest', () => {
  for (const [command, kind] of [
    ['rg -n needle src', 'search'], ['grep -r needle .', 'search'], ['Get-ChildItem -Recurse -Filter *.ts | Select-String needle', 'search'],
    ['findstr /s needle *.ts', 'search'], ['dir /s *.log', 'search'],
    ['Get-Content notes.txt', 'read'], ['git status', 'read'], ['cat a.txt | head -5', 'read'], ['ls', 'read'],
    ['curl -s https://example.com', 'network'], ['git -C repo fetch origin main', 'network'], ['Invoke-WebRequest https://x.test', 'network'],
    ['npm test', 'build'], ['cd apps/desktop && npm run typecheck', 'build'], ['node --test test/unit/a.test.ts', 'build'],
    ['& "C:\\ws\\scripts\\heavy.ps1" -Kind test -Dir x -Log y -Run "node --test a.ts"', 'build'], ['./gradlew assembleDebug', 'build'],
    ['rg needle src; npm run build', 'build'],
    ['python script.py', 'default'], ['Start-Sleep 5', 'default'], ['', 'default'],
  ] as const) assert.equal(commandKind(command), kind, command);
  assert.ok(SOFT_SECONDS.read <= SOFT_SECONDS.search && SOFT_SECONDS.search < SOFT_SECONDS.network
    && SOFT_SECONDS.network <= SOFT_SECONDS.default && SOFT_SECONDS.default < SOFT_SECONDS.build, 'grep shorter than the rest');
  assert.equal(softSeconds('rg x', 600), SOFT_SECONDS.search);
  assert.equal(softSeconds('rg x', SOFT_SECONDS.search), undefined, 'a hard limit at or below the soft wait: the hard one alone, as before');
});

test('a long command returns at its soft wait with its output so far and an id, and keeps running; wait then returns its end', LIMIT, async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const f = fixture();
  const pending = f.run({ command: 'rg -n needle src' });
  await flush();
  const lines = `src/a.ts:1:needle\n${'.'.repeat(600)}\n`; // more than STOP_CUT: the end of output so far stays unshown
  f.children[0].stdout.emit('data', lines);
  t.mock.timers.tick(SOFT_SECONDS.search * 1000 - 1); await flush();
  let early = false;
  void pending.then(() => { early = true; });
  await flush();
  assert.equal(early, false, 'not before its soft wait');
  t.mock.timers.tick(1); await flush();
  const held = await pending;
  const text = textOf(held);
  assert.notEqual(held.isError, true, 'nothing failed: it runs on');
  assert.match(text, new RegExp(`^Timeout reached: the command still runs after ${SOFT_SECONDS.search} s – a search gets ${SOFT_SECONDS.search} s at a time, and nothing was stopped\\. Do you want to keep waiting\\?\\n`));
  const ways = [text.indexOf('background: true} lets it run on without me'), text.indexOf('seconds: N} waits here up to N s'), text.indexOf('} ends it.')];
  assert.ok(ways[0] > 0 && ways[0] < ways[1] && ways[1] < ways[2], `2.1.189: first the way that keeps its agent free, then the short wait, then the end: ${ways}`);
  assert.match(text, /Its time limit ends it in 570 s; so does the end of my turn\. In the background it outlasts both\.\nOutput so far:\n/);
  assert.match(text, /Output so far:\nsrc\/a\.ts:1:needle\n\.+\n… \[still running: its last 512 characters not shown yet\]$/);
  assert.equal(f.children[0].signal()?.aborted, false, 'the command was not stopped');
  const id = idIn(text);
  const waited = f.run({ wait: id });
  await flush();
  f.children[0].stdout.emit('data', 'src/b.ts:9:needle\n');
  f.children[0].close(0); await flush();
  const done = textOf(await waited);
  assert.equal(done, `${id} ended after 30 s.\nexit 0\n${lines}src/b.ts:9:needle\n`);
  const again = await f.run({ wait: id });
  assert.equal(again.isError, true, 'read once: then it is gone');
  assert.match(textOf(again), new RegExp(`No command ${id} of mine`));
});

test('wait with seconds waits that long, wait alone the same soft wait again; the answer repeats the question while it runs', LIMIT, async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const f = fixture();
  const first = f.run({ command: 'npm test', timeoutSeconds: 1800 }); // beyond the waits below: the default 600 s would end it first
  await flush();
  t.mock.timers.tick(SOFT_SECONDS.build * 1000); await flush();
  const id = idIn(textOf(await first));
  assert.ok(id, 'an id to wait on');
  const longer = f.run({ wait: id, seconds: 45 });
  await flush();
  t.mock.timers.tick(44_000); await flush();
  let back = false;
  void longer.then(() => { back = true; });
  await flush();
  assert.equal(back, false, 'it waits the seconds asked for');
  t.mock.timers.tick(1000); await flush();
  assert.match(textOf(await longer), new RegExp(`^Timeout reached: the command still runs after ${SOFT_SECONDS.build + 45} s – a build or test gets ${SOFT_SECONDS.build} s at a time`));
  const same = f.run({ wait: id });
  await flush();
  t.mock.timers.tick(SOFT_SECONDS.build * 1000); await flush();
  assert.match(textOf(await same), new RegExp(`still runs after ${2 * SOFT_SECONDS.build + 45} s`));
  assert.equal(f.children[0].signal()?.aborted, false);
  f.children[0].close(0); await flush();
});

for (const [kind, args] of [['its usual limits', {}], ['a hard limit before its soft wait', { timeoutSeconds: 20 }]] as const) {
  test(`somebody calls its agent: the wait ends at once, the command runs on and its end is read later – ${kind}`, LIMIT, async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
    const f = fixture();
    const pending = f.run({ command: 'npm test', ...args });
    await flush();
    t.mock.timers.tick(3000); await flush();
    f.called(); await flush();
    const text = textOf(await pending);
    assert.match(text, /^Somebody calls me, so this wait ended early: the command still runs after 3 s, and nothing was stopped\. I answer the call first\.\n/);
    assert.equal(f.children[0].signal()?.aborted, false, 'the command was not stopped');
    f.children[0].stdout.emit('data', 'all green\n');
    f.children[0].close(0); await flush();
    assert.equal(textOf(await f.run({ wait: idIn(text) })), `${idIn(text)} ended after 3 s.\nexit 0\nall green\n`);
  });
}

test('somebody calls its agent while it waits again on a held command: that wait ends too; the end of the turn still stops it', LIMIT, async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const f = fixture();
  const pending = f.run({ command: 'rg -n needle src' });
  await flush();
  t.mock.timers.tick(SOFT_SECONDS.search * 1000); await flush();
  const id = idIn(textOf(await pending));
  const waiting = f.run({ wait: id });
  await flush();
  f.called(); await flush();
  const text = textOf(await waiting);
  assert.match(text, /^Somebody calls me, so this wait ended early/);
  assert.equal(idIn(text), id, 'it can be waited for again');
  f.turn.abort(); await flush();
  assert.equal(f.children[0].signal()?.aborted, true);
});

test('stop ends a held command; another agent can neither wait on it nor stop it', LIMIT, async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const f = fixture();
  const first = f.run({ command: 'git fetch origin' });
  await flush();
  t.mock.timers.tick(SOFT_SECONDS.network * 1000); await flush();
  const id = idIn(textOf(await first));
  assert.equal((await f.run({ wait: id }, 'ag_other')).isError, true);
  assert.equal((await f.run({ stop: id }, 'ag_other')).isError, true);
  assert.equal(f.children[0].signal()?.aborted, false, 'still running');
  const stopped = await f.run({ stop: id });
  assert.notEqual(stopped.isError, true);
  assert.equal(textOf(stopped), `Stopped ${id}.`);
  assert.equal(f.children[0].signal()?.aborted, true, 'the abort reaches the shell spawn, which ends the process tree');
  assert.equal((await f.run({ wait: id })).isError, true, 'nothing left to wait on');
});

test('the hard limit still wins: a held command ends at its timeoutSeconds, and the wait returns that end', LIMIT, async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const f = fixture();
  const first = f.run({ command: 'rg needle', timeoutSeconds: 40 });
  await flush();
  f.children[0].stdout.emit('data', `found something\n${'.'.repeat(600)}`);
  t.mock.timers.tick(SOFT_SECONDS.search * 1000); await flush();
  const text = textOf(await first);
  assert.match(text, /Its time limit ends it in 10 s/);
  const waited = f.run({ wait: idIn(text), seconds: 600 });
  await flush();
  t.mock.timers.tick(10_000); await flush();
  const end = await waited;
  assert.equal(end.isError, true);
  assert.match(textOf(end), /ended after 40 s\.\nThe app stopped the command after its time limit of 40 s[\s\S]*exit timeout\nfound something/);
  assert.equal(f.children[0].signal()?.aborted, true);
});

type Listed = { index: number; exit: string; ok: boolean; skipped?: string; held?: string };
const listed = (result: ToolOutput) => (result.structured as { results: Listed[] }).results;

test('a list: each command gets its soft wait; one still running is held and no further command starts, with keepGoing too', LIMIT, async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const f = fixture();
  const pending = f.run({ keepGoing: true, commands: [{ command: 'echo a' }, { command: 'rg -n needle src' }, { command: 'echo c' }] });
  await flush();
  f.children[0].stdout.emit('data', 'a\n');
  f.children[0].close(0); await flush(); await flush();
  assert.equal(f.children.length, 2, 'the second started after the first ended');
  f.children[1].stdout.emit('data', `exit 7\n${'.'.repeat(600)}\n`); // its output so far is no exit of its own
  t.mock.timers.tick(SOFT_SECONDS.search * 1000); await flush(); await flush();
  const out = await pending;
  const text = textOf(out);
  assert.notEqual(out.isError, true, 'nothing failed: one runs on, one waits for it');
  assert.match(text, /^3 commands one after another: 1 ok, 0 failed, 1 still running, 1 not run – 30\.0 s in all\./);
  assert.match(text, /\[2\/3\] rg -n needle src – 30\.0 s\nTimeout reached: the command still runs after 30 s – a search gets 30 s at a time, and nothing was stopped\./);
  assert.match(text, /\[3\/3\] echo c – not run: command 2 still runs – I wait on it, then send the rest/);
  const id = idIn(text);
  assert.deepEqual(listed(out).map((item) => [item.index, item.exit, item.ok, item.held ?? '', item.skipped ?? '']), [
    [1, '0', true, '', ''], [2, 'running', false, id, ''], [3, '', false, '', 'command 2 still runs – I wait on it, then send the rest'],
  ]);
  assert.equal(f.children.length, 2, 'the third never started');
  assert.equal(f.children[1].signal()?.aborted, false, 'the held command was not stopped');
  const waited = f.run({ wait: id });
  await flush();
  f.children[1].close(0); await flush();
  assert.match(textOf(await waited), new RegExp(`^${id} ended after 30 s\\.\\nexit 0\\nexit 7\\n`));
});

test('a parallel list: what already runs ends or is held at its own soft wait; none starts once one is held', LIMIT, async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const f = fixture();
  const commands = [{ command: 'rg needle' }, { command: 'npm test' }, { command: 'python c.py' }, { command: 'python d.py' }, { command: 'python e.py' }];
  const pending = f.run({ mode: 'parallel', timeoutSeconds: 1800, commands });
  await flush();
  assert.equal(f.children.length, 4, 'four at once');
  t.mock.timers.tick(SOFT_SECONDS.search * 1000); await flush(); // the search is held
  f.children[2].close(0); f.children[3].close(0); await flush(); await flush();
  assert.equal(f.children.length, 4, 'the fifth does not start beside a held one');
  let early = false;
  void pending.then(() => { early = true; });
  await flush();
  assert.equal(early, false, 'the test run still has its own soft wait');
  t.mock.timers.tick((SOFT_SECONDS.build - SOFT_SECONDS.search) * 1000); await flush(); await flush();
  const out = await pending;
  assert.notEqual(out.isError, true);
  assert.match(textOf(out), /^5 commands side by side \(at most 4 at once\): 2 ok, 0 failed, 2 still running, 1 not run – 300\.0 s in all\./);
  const results = listed(out);
  assert.deepEqual(results.map((item) => item.exit), ['running', 'running', '0', '0', '']);
  assert.equal(results[4].skipped, 'command 1 still runs – I wait on it, then send the rest');
  assert.ok(results[0].held && results[1].held && results[0].held !== results[1].held, 'each held under its own id');
  for (const index of [0, 1]) {
    assert.equal(f.children[index].signal()?.aborted, false, 'nothing was stopped');
    assert.equal(textOf(await f.run({ stop: results[index].held })), `Stopped ${results[index].held}.`);
    assert.equal(f.children[index].signal()?.aborted, true);
  }
});

test('a quick command answers as before, and runCommand without soft never holds (background commands)', LIMIT, async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const f = fixture();
  const quick = f.run({ command: 'echo hi' });
  await flush();
  f.children[0].stdout.emit('data', 'hi\n');
  f.children[0].close(0); await flush();
  assert.equal(textOf(await quick), 'exit 0\nhi\n');
  let shellSignal: AbortSignal | undefined;
  const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: null, kill: () => true });
  const shell: ShellSpawn = (_c, options) => { shellSignal = options.signal; shellSignal?.addEventListener('abort', () => child.emit('close', null)); return child as unknown as ReturnType<ShellSpawn>; };
  const plain = runCommand(shell, f.ctx(), { command: 'rg needle', cwd: '.', timeoutSeconds: 100 });
  await flush();
  t.mock.timers.tick(SOFT_SECONDS.search * 1000); await flush();
  assert.equal(shellSignal?.aborted, false);
  t.mock.timers.tick(100_000 - SOFT_SECONDS.search * 1000); await flush();
  assert.match(textOf(await plain), /time limit of 100 s/);
});
