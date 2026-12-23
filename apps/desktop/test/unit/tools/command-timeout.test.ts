// shell.exec's runner: its time limit, the run's abort, process-tree termination and UTF-8 decoded across reads.
// 0.3.19 (the masked engine shell, tools/builtin/command.ts ShellOutput): output that may end mid-value never leaves the process –
// an aborted command returns "[command output withheld]" instead of its partial output, a timed-out one its masked output
// without its end (16.12.2026); the masking of
// complete output: shell-output.test.ts.
// Owns: these assertions only. Never: runs an install or contacts a model.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import { DEFAULT_BACKGROUND_SECONDS, DEFAULT_COMMAND_SECONDS, MAX_BACKGROUND_SECONDS, MAX_COMMAND_SECONDS, runCommand } from '../../../src/runtime/tools/builtin/command.ts';
import { defaultShell, type ShellSpawn } from '../../../src/runtime/tools/builtin/files.ts';
import { PROGRAM_MARK, PhonePrograms } from '../../../src/runtime/system/phone-programs.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';

const flush = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };
function fixture() {
  const stop = new AbortController();
  const stdout = new EventEmitter();
  const child = Object.assign(new EventEmitter(), { stdout, stderr: null, kill: () => true });
  let spawned = 0;
  let commandSignal: AbortSignal | undefined;
  const shell: ShellSpawn = (_command, options) => { spawned++; commandSignal = options.signal; return child as unknown as ReturnType<ShellSpawn>; };
  const ctx = {
    agent: { id: 'ag_a', name: 'Ada' }, runId: 'r1', mode: 'coding', signal: stop.signal, status() {},
    services: { secrets: { redact: (text: string) => text.replaceAll('sensitive-value', 'secret://s1') } },
  } as unknown as ToolContext;
  return { shell, ctx, child, stdout, stop, spawned: () => spawned, commandSignal: () => commandSignal };
}
const textOf = async (pending: ReturnType<typeof runCommand>) => { const result = await pending; return { result, text: result.content[0].type === 'text' ? result.content[0].text : '' }; };

// 16.12.2026 (research item 3: the agent could not tell what a timed-out command had done and ran it again): its output up
// to then comes back masked as a whole, without its last STOP_CUT characters, where a value may stand cut in two.
test('the time limit ends the command: its own timeoutSeconds, else the default, never above the most (a background command up to a day, 6.1.5); the masked output up to then, its end cut off', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  assert.deepEqual([DEFAULT_COMMAND_SECONDS, MAX_COMMAND_SECONDS, DEFAULT_BACKGROUND_SECONDS, MAX_BACKGROUND_SECONDS], [600, 3600, 3600, 86_400]);
  for (const [asked, limit, background] of [[2, 2, false], [undefined, 600, false], [99_999, 3600, false], [2, 2, true], [undefined, 3600, true], [30_000, 30_000, true], [99_999, 86_400, true]] as const) {
    const f = fixture();
    let log = '';
    const pending = runCommand(f.shell, f.ctx, { command: 'slow', cwd: '.', ...(asked ? { timeoutSeconds: asked } : {}), ...(background ? { log: (part: string) => { log += part; } } : {}) });
    await flush();
    f.stdout.emit('data', `step 1 done sensitive-value\n${'.'.repeat(600)}\nsensitive-v`);
    t.mock.timers.tick(limit * 1000 - 1); await flush();
    assert.equal(f.commandSignal()?.aborted, false, 'still running');
    t.mock.timers.tick(1); await flush();
    const { result, text } = await textOf(pending);
    assert.equal(f.commandSignal()?.aborted, true, 'the abort reaches the shell spawn, which ends the process tree');
    assert.equal(result.isError, true);
    assert.match(text, new RegExp(`time limit of ${limit} s[\\s\\S]*stays done[\\s\\S]*exit timeout\\nstep 1 done secret://s1\\n\\.+\\n… \\[stopped here: its last 512 characters left out\\]$`));
    assert.match(text, background ? /timeoutSeconds \(up to 86400\)\.\n/ : /timeoutSeconds \(up to 3600\), or background: true \(up to 86400\)\.\n/, 'it names what a longer job takes');
    assert.equal(log.startsWith('step 1 done secret://s1\n'), background);
    assert.equal(text.includes('sensitive'), false, 'masked as a whole, and the value cut in two at the end is gone');
  }
});

test('a timed-out command with a stored secret in its env still withholds its output (a value of it may stand cut at the end)', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = fixture();
  Object.assign(f.ctx.services.secrets, { list: () => [{ id: 's1', label: 'key' }], use: async () => 'sensitive-value' });
  const pending = runCommand(f.shell, f.ctx, { command: 'slow', cwd: '.', timeoutSeconds: 2, env: { KEY: 'secret://s1' } });
  await flush();
  f.stdout.emit('data', 'partial output');
  t.mock.timers.tick(2000); await flush();
  const { text } = await textOf(pending);
  assert.match(text, /exit timeout\n\[command output withheld\]$/);
});

test('the run\'s abort releases a command even when its process ignores it; nothing starts after it', async () => {
  const f = fixture();
  const pending = runCommand(f.shell, f.ctx, { command: 'slow', cwd: '.' });
  await flush(); f.stop.abort();
  assert.equal((await pending).isError, true);
  assert.equal(f.commandSignal()?.aborted, true);
  const stopped = await runCommand(f.shell, f.ctx, { command: 'never', cwd: '.' });
  assert.equal(stopped.isError, true); assert.equal(f.spawned(), 1);
});

// B-080 wave 3 (live: command.ts decoded each read on its own – a letter split across two reads became two U+FFFD).
test('B-080 wave 3: a UTF-8 letter split across two reads stays whole', async () => {
  const f = fixture();
  const pending = runCommand(f.shell, f.ctx, { command: 'print', cwd: '.', timeoutSeconds: 60 });
  await flush();
  f.stdout.emit('data', Buffer.from('Gr'));
  f.stdout.emit('data', Buffer.from([0xC3]));
  f.stdout.emit('data', Buffer.from([0xBC, 0xC3]));
  f.stdout.emit('data', Buffer.from([0x9F, 0x65]));
  f.child.emit('close', 0);
  const result = await pending;
  assert.equal(result.content[0].type === 'text' ? result.content[0].text : '', 'exit 0\nGrüße');
});

test('default shell abort closes the real shell and its long-running descendant', { timeout: 30_000 }, async () => {
  const stop = new AbortController();
  const child = defaultShell('node -e "process.stdout.write(\'ready\'); setInterval(() => {}, 1000)"', { cwd: process.cwd(), signal: stop.signal });
  const closed = once(child as unknown as EventEmitter, 'close');
  try {
    await once(child.stdout! as EventEmitter, 'data', { signal: AbortSignal.timeout(20_000) });
    stop.abort();
    await closed;
  } finally { stop.abort(); }
});

// 23.12.2026, on a phone (system/phone-programs.ts): a command Android ended says so; one that failed, was stopped or ends itself never does.
test('on a phone an end by signal 9 nobody asked for is explained, and a stopped command ends with all below it', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const phoned = (command: string, timeoutSeconds = 60) => {
    const f = fixture();
    const killed: number[] = [];
    const phone = new PhonePrograms({ runtime: 1, list: () => [{ pid: 7, parent: 1, group: 7, name: 'sh' }, { pid: 8, parent: 7, group: 8, name: 'node' }], mark: () => undefined, kill: (pid) => { killed.push(pid); } });
    (f.ctx.services as { phonePrograms?: PhonePrograms }).phonePrograms = phone;
    const seen: { options?: Parameters<ShellSpawn>[1] } = {};
    const pending = runCommand((line, options) => { seen.options = options; return f.shell(line, options); }, f.ctx, { command, cwd: '.', timeoutSeconds });
    return { ...f, pending, killed, seen };
  };
  const ended = async (command: string, code: number | null, signal: NodeJS.Signals | null) => {
    const f = phoned(command); await flush();
    f.child.emit('close', code, signal);
    return (await textOf(f.pending)).text;
  };
  assert.match(await ended('npm test', null, 'SIGKILL'), /^Android probably ended this[^\n]+\nexit killed/);
  assert.match(await ended('npm test', 137, null), /^Android probably ended this[^\n]+\nexit 137/);
  assert.match(await ended('npm test', 1, null), /^exit 1/);
  assert.match(await ended('kill -9 $$', null, 'SIGKILL'), /^exit killed/);
  const slow = phoned('npm test', 2); await flush();
  assert.ok(slow.seen.options?.env?.[PROGRAM_MARK], 'marked, so that what loses its parent is still found');
  t.mock.timers.tick(2000); await flush();
  slow.seen.options!.killTree!(7);
  assert.deepEqual(slow.killed.sort(), [7, 8], 'also what took a group of its own');
  slow.child.emit('close', null, 'SIGKILL');
  assert.doesNotMatch((await textOf(slow.pending)).text, /Android/);
});
