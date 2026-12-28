// Sicher-Runde 19.11.2026: Claude Code agent turns in Secure mode – `--permission-mode default`, its questions to the host on stdio,
// `--settings` allow rules for the open folders and a deny for the closed one, read folders as `--add-dir`; each
// `can_use_tool` request is answered from the gate (Bash → commands, Read → read with its file, the hub's tools without
// the gate), a control_cancel_request gets no answer. Trust mode and helper turns keep today's flags.
// Owns: these assertions only. Never starts a real binary (scripted CLI from claude-fixture.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CLAUDE_HOOKS_NOTICE } from '../../../src/ui/settings/providers.ts';
import { LEAN_SETTINGS } from '../../../src/runtime/engines/claude/lean.ts';
import { nativeStep, rulePath, secureArgs, secureSettings } from '../../../src/runtime/engines/claude/permissions.ts';
import { turnInput } from './fakes.ts';
import { TEMP, claudeAccount, claudeSetup, until } from './claude-fixture.ts';
import { WAITING, fakeSecurity } from './security-fake.ts';

const HUB = { url: 'http://127.0.0.1:4555/mcp', token: 'hub-token-for-test' };
const ASKS_HERE = ['--permission-mode', 'default', '--permission-prompts', 'host', '--permission-prompt-tool', 'stdio'];
const flag = (args: string[], name: string) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const input = (patch: Record<string, unknown> = {}) => turnInput({ model: 'claude-opus-5-5', account: claudeAccount(), cwd: '/work', mcp: HUB, ...patch });
const ask = (id: string, tool: string, toolInput: Record<string, unknown>) => ({ type: 'control_request', request_id: id, request: { subtype: 'can_use_tool', tool_name: tool, input: toolInput, tool_use_id: `tu_${id}` } });
const responses = (lines: unknown[]) => lines.filter((line: any) => line?.type === 'control_response') as any[];

test('the Claude Code notice at setup and in Settings matches every agent launch', async () => {
  assert.match(CLAUDE_HOOKS_NOTICE, /Claude Code hooks.*PreToolUse.*Stop.*do not run for Autark agents/);
  for (const mode of ['secure', 'trust'] as const) {
    for (const onPhone of [false, true]) {
      const h = claudeSetup({}, { security: fakeSecurity({ mode, gate: () => ({ ok: true }) }).lookup, onPhone });
      assert.equal((await h.engine.run(input().input)).stop, 'done');
      const [call] = h.cli.of('turn');
      const why = `${mode} (phone: ${onPhone}): check the notice “${CLAUDE_HOOKS_NOTICE}”`;
      assert.equal(call.args.filter((arg) => arg === '--settings').length, 1, why);
      assert.equal(JSON.parse(flag(call.args, '--settings')!).disableAllHooks, true, why);
    }
  }
});

test('claude secure: rule paths are Claude Code\'s absolute form (// + POSIX; Windows drive lower case); parentheses get none', () => {
  assert.equal(rulePath('C:\\Users\\Ann\\Docs\\', 'win32'), '//c/Users/Ann/Docs');
  assert.equal(rulePath('D:\\', 'win32'), '//d');
  assert.equal(rulePath('/home/ann/docs/', 'linux'), '//home/ann/docs');
  assert.equal(rulePath('C:\\Program Files (x86)\\App', 'win32'), undefined);
  assert.equal(rulePath('\\\\server\\share', 'win32'), undefined);
});

test('claude secure: settings allow the open folders, the hub, open switches – and deny edits in the closed folder', () => {
  const chosen = JSON.parse(secureSettings({ mode: 'secure', read: ['/work', '/docs'], write: ['/work'], commands: 'ask', web: 'yes', closed: ['/data/security'] }, 'linux'));
  assert.equal(chosen.disableAllHooks, true, 'still no hooks');
  assert.deepEqual(chosen.permissions.allow, ['mcp__workforce', 'Read(//work/**)', 'Read(//docs/**)', 'Edit(//work/**)', 'WebSearch', 'WebFetch']);
  assert.deepEqual(chosen.permissions.deny, ['Edit(//data/security/**)']);
  const open = JSON.parse(secureSettings({ mode: 'secure', read: 'all', write: 'all', commands: 'yes', web: 'ask', closed: [] }, 'linux'));
  assert.deepEqual(open.permissions.allow, ['mcp__workforce', 'Read', 'Edit', 'Bash', 'PowerShell']);
  assert.equal(open.permissions.ask, undefined);
  const guarded = JSON.parse(secureSettings({ mode: 'secure', read: 'all', write: ['/work'], commands: 'ask', web: 'ask', closed: [], guarded: ['/work/skills'] } as any, 'linux'));
  assert.deepEqual(guarded.permissions.ask, ['Edit(//work/skills/**)'], 'setup inside an open folder still asks');
  assert.deepEqual(secureArgs({ mode: 'secure', read: ['/work', '/docs'], write: [], commands: 'ask', web: 'ask', closed: [] }),
    [...ASKS_HERE, '--add-dir', '/work', '--add-dir', '/docs']);
  assert.deepEqual(secureArgs({ mode: 'secure', read: 'all', write: [], commands: 'ask', web: 'ask', closed: [] }), ASKS_HERE);
});

test('claude secure (25.11.2026): web chosen – a search is allowed, WebFetch only for the chosen sites, the rest goes to the gate', () => {
  const scope = { mode: 'secure' as const, read: ['/work'], write: ['/work'], commands: 'ask' as const, closed: [] as string[] };
  const chosen = JSON.parse(secureSettings({ ...scope, web: 'chosen', sites: ['example.com', 'bad site/x'] }, 'linux'));
  assert.deepEqual(chosen.permissions.allow.filter((rule: string) => rule.startsWith('Web')), ['WebSearch', 'WebFetch(domain:example.com)'], 'a malformed entry makes no rule');
  const asks = JSON.parse(secureSettings({ ...scope, web: 'ask' }, 'linux'));
  assert.deepEqual(asks.permissions.allow.filter((rule: string) => rule.startsWith('Web')), [], 'ask: a search asks too');
  assert.deepEqual(nativeStep('WebFetch', { url: 'https://WWW.Example.com/page', prompt: 'x' }).site, 'example.com');
  assert.equal(nativeStep('WebSearch', { query: 'autark' }).web, 'search', 'a search names no site and passes in chosen');
});

test('claude secure: native tools map to switches with their files', () => {
  assert.deepEqual(nativeStep('Read', { file_path: '/x/a.pdf' }), { capability: 'read', paths: ['/x/a.pdf'], summary: 'Read /x/a.pdf' });
  assert.equal(nativeStep('Grep', { pattern: 'TODO', path: '/x' }).summary, 'Search TODO in /x');
  assert.deepEqual(nativeStep('Write', { file_path: '/x/b.ts', content: '…' }), { capability: 'write', paths: ['/x/b.ts'], summary: 'Write /x/b.ts' });
  assert.equal(nativeStep('Edit', { file_path: '/x/b.ts' }).capability, 'write');
  assert.deepEqual(nativeStep('PowerShell', { command: 'Remove-Item x' }), { capability: 'commands', paths: [], summary: 'Run: Remove-Item x', ask: { detail: 'Remove-Item x' } });
  assert.equal(nativeStep('WebSearch', { query: 'autark' }).capability, 'web');
  assert.equal(nativeStep('Glob', { pattern: '*.md' }, '/elsewhere').paths[0], '/elsewhere', 'the blocked path when the call names none');
  assert.equal(nativeStep('SomethingNew', {}).capability, 'commands', 'an unknown tool asks like a command');
});

test('claude secure: a Trust-mode company and no service keep bypassPermissions and the lean settings', async () => {
  for (const security of [fakeSecurity({ mode: 'trust' }).lookup, undefined]) {
    const h = claudeSetup({}, { security });
    assert.equal((await h.engine.run(input().input)).stop, 'done');
    const [call] = h.cli.of('turn');
    assert.equal(flag(call.args, '--permission-mode'), 'bypassPermissions');
    assert.equal(flag(call.args, '--settings'), LEAN_SETTINGS);
    assert.equal(call.args.includes('--permission-prompts'), false);
    assert.equal(call.args.includes('--add-dir'), false);
  }
});

test('claude secure (25.11.2026): an agent turn in Secure mode runs with TMP, TEMP and TMPDIR at the own temp folder; Trust keeps the PC\'s', async () => {
  for (const mode of ['secure', 'trust'] as const) {
    const h = claudeSetup({}, { security: fakeSecurity({ mode, gate: () => ({ ok: true }) }).lookup });
    await h.engine.run(input().input);
    const env = h.cli.of('turn')[0].options.env ?? {};
    const temps = Object.entries(env).filter(([key]) => /^(tmp|temp|tmpdir)$/i.test(key));
    if (mode === 'secure') assert.deepEqual(temps.sort(), [['TEMP', TEMP], ['TMP', TEMP], ['TMPDIR', TEMP]], 'each once, at <data>/tmp');
    else assert.ok(temps.every(([, value]) => value !== TEMP), 'Trust: the PC\'s own temp, untouched');
  }
});

test('claude on a phone (2.1.101): a Trust turn starts without bypassPermissions, which the CLI refuses as root; its tools are allowed and what it asks gets a yes', async () => {
  const fake = fakeSecurity({ mode: 'trust' });
  const h = claudeSetup({ exit: false, turn: () => [ask('r1', 'Bash', { command: 'git status' }), ask('r2', 'Write', { file_path: '/elsewhere/a.md', content: 'x' })] }, { security: fake.lookup, onPhone: true });
  const running = h.engine.run(input().input);
  await until(() => responses(h.cli.of('turn')[0]?.child.lines ?? []).length >= 2);
  const call = h.cli.of('turn')[0]!;
  assert.equal(call.args.includes('bypassPermissions'), false);
  assert.equal(flag(call.args, '--permission-mode'), 'default');
  assert.equal(flag(call.args, '--permission-prompts'), 'host');
  assert.equal(flag(call.args, '--permission-prompt-tool'), 'stdio', 'without it the CLI refuses by itself and asks nobody');
  const settings = JSON.parse(flag(call.args, '--settings')!);
  assert.equal(settings.disableAllHooks, true, 'still no hooks');
  assert.deepEqual(settings.permissions, { allow: ['mcp__workforce', 'Read', 'Edit', 'Write', 'Bash', 'WebSearch', 'WebFetch'] });
  assert.deepEqual(responses(call.child.lines).map((line) => line.response.response), [
    { behavior: 'allow', updatedInput: { command: 'git status' } },
    { behavior: 'allow', updatedInput: { file_path: '/elsewhere/a.md', content: 'x' } },
  ]);
  assert.equal(fake.gates.length, 0, 'Trust mode asks nobody');
  assert.ok(Object.values(call.options.env ?? {}).every((value) => value !== TEMP), 'the temp folder stays the device\'s');
  call.child.send({ type: 'result', subtype: 'success', is_error: false, result: 'Done.' });
  call.child.exit(0);
  assert.equal((await running).stop, 'done');
});

test('claude on a phone (2.1.101): Secure mode still asks the gate, and a helper turn still asks nobody', async () => {
  const fake = fakeSecurity({ gate: () => ({ ok: false, text: WAITING }) });
  const h = claudeSetup({ exit: false, turn: () => [ask('r1', 'Bash', { command: 'npm install' })] }, { security: fake.lookup, onPhone: true });
  const running = h.engine.run(input().input);
  await until(() => responses(h.cli.of('turn')[0]?.child.lines ?? []).length >= 1);
  const call = h.cli.of('turn')[0]!;
  assert.deepEqual(responses(call.child.lines)[0].response.response, { behavior: 'deny', message: WAITING });
  assert.equal(fake.gates.length, 1);
  call.child.send({ type: 'result', subtype: 'success', is_error: false, result: 'Done.' });
  call.child.exit(0);
  await running;
  const helper = claudeSetup({}, { onPhone: true });
  await helper.engine.run(input({ mcp: undefined, tools: [] }).input);
  assert.equal(flag(helper.cli.of('turn')[0]!.args, '--permission-prompts'), 'none');
});

// 23.12.2026, real Claude Code 2.1.356: a line that comes while an answer ends is replayed after that answer's result and answered on
// its own; with its input ended the CLI cannot ask and refuses every step of it ("Tool permission request failed: AbortError: Stream closed").
const done = (text: string) => ({ type: 'result', subtype: 'success', is_error: false, result: text });
async function lateLine(lateLineMs?: number, signal?: AbortSignal) {
  const h = claudeSetup({ exit: false, turn: () => [ask('r1', 'Bash', { command: 'git status' })] }, { security: fakeSecurity({ gate: () => ({ ok: true }) }).lookup, lateLineMs });
  const running = h.engine.run(input(signal ? { signal } : {}).input);
  await until(() => responses(h.cli.of('turn')[0]?.child.lines ?? []).length === 1);
  const { child } = h.cli.of('turn')[0]!;
  assert.equal(await h.engine.steer('run_1', 'And write it down'), true);
  return { h, running, child, line: child.lines.at(-1) as Record<string, unknown> };
}

test('claude secure: a line that came while the answer ended may still ask; the turn ends with its answer', async () => {
  const { h, running, child, line } = await lateLine();
  child.send(done('Clean.'));
  for (let i = 0; i < 5; i++) await until(() => false, 5);
  assert.equal(child.stdin.writableEnded, false, 'the CLI still has a line to answer');
  assert.equal(await h.engine.steer('run_1', 'One more'), false, 'the next turn reads it');
  child.send({ ...line, isReplay: true });
  child.send(ask('r2', 'Write', { file_path: '/elsewhere/a.md', content: 'x' }));
  await until(() => responses(child.lines).length === 2);
  assert.equal(responses(child.lines)[1].response.response.behavior, 'allow');
  child.send(done('Written.'));
  assert.equal((await running).stop, 'done');
});

test('claude secure: a line taken before the answer ended needs no more: the input ends with that answer', async () => {
  const { running, child, line } = await lateLine();
  child.send({ ...line, isReplay: true });
  child.send(done('Clean, and written down.'));
  await until(() => child.stdin.writableEnded);
  assert.equal(child.stdin.writableEnded, true);
  child.exit(0);
  assert.equal((await running).stop, 'done');
});

test('claude secure: two late lines answered in one: the input ends with that answer', async () => {
  const { h, running, child, line } = await lateLine();
  await h.engine.steer('run_1', 'In English');
  const second = child.lines.at(-1) as Record<string, unknown>;
  child.send(done('Clean.'));
  child.send({ ...line, isReplay: true });
  child.send({ ...second, isReplay: true });
  child.send(done('Written, in English.'));
  await until(() => child.stdin.writableEnded);
  assert.equal(child.stdin.writableEnded, true);
  child.exit(0);
  assert.equal((await running).stop, 'done');
});

test('claude secure: a late line the CLI never takes holds the turn for a moment only, whatever else it prints', async () => {
  const { running, child } = await lateLine(40);
  child.send(done('Clean.'));
  child.send({ type: 'system', subtype: 'status' });
  await until(() => false, 5);
  assert.equal(child.stdin.writableEnded, false);
  await new Promise((resolve) => setTimeout(resolve, 80));
  assert.equal(child.stdin.writableEnded, true);
  child.exit(0);
  assert.equal((await running).stop, 'done');
});
test('claude secure: a Stop while a late line waits withdraws it over the open input, and the turn takes no more', async () => {
  const stop = new AbortController();
  const { h, running, child, line } = await lateLine(undefined, stop.signal);
  child.send(done('Clean.'));
  for (let i = 0; i < 5; i++) await until(() => false, 5);
  assert.equal(child.stdin.writableEnded, false, 'the CLI still has a line to answer');
  child.onLine = () => {}; // like the CLI: an interrupt ends the answer, not the process
  stop.abort();
  await until(() => child.lines.some((one: any) => one?.request?.subtype === 'interrupt'));
  assert.deepEqual(child.lines.slice(-2).map((one: any) => one.request), [{ subtype: 'cancel_async_message', message_uuid: line.uuid }, { subtype: 'interrupt' }], 'a line nobody waits for is withdrawn too');
  assert.equal(await h.engine.steer('run_1', 'Too late'), false, 'the next turn reads it');
  child.exit(0);
  assert.equal((await running).stop, 'interrupted');
});

test('claude secure: a Stop while a late line is answered ends the turn with that answer, and nothing is withdrawn', async () => {
  const stop = new AbortController();
  const { running, child, line } = await lateLine(undefined, stop.signal);
  child.send(done('Clean.'));
  child.send({ ...line, isReplay: true });
  child.send({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Writing' } } });
  for (let i = 0; i < 5; i++) await until(() => false, 5);
  child.onLine = () => {};
  stop.abort();
  await until(() => child.lines.some((one: any) => one?.request?.subtype === 'interrupt'));
  assert.equal(child.lines.some((one: any) => one?.request?.subtype === 'cancel_async_message'), false, 'the CLI is on it already');
  child.send({ type: 'result', subtype: 'error_during_execution', is_error: true });
  assert.equal((await running).stop, 'interrupted');
  child.exit(0);
});

test('claude secure: a helper turn keeps --permission-prompts none in Secure mode', async () => {
  const fake = fakeSecurity();
  const h = claudeSetup({}, { security: fake.lookup });
  await h.engine.run(input({ mcp: undefined, tools: [] }).input);
  const [call] = h.cli.of('turn');
  assert.equal(flag(call.args, '--permission-prompts'), 'none');
  assert.equal(flag(call.args, '--settings'), LEAN_SETTINGS);
  assert.equal(fake.gates.length, 0);
});

test('claude secure: each can_use_tool request is answered from the gate; the hub without it; a cancelled one gets no answer', async () => {
  const fake = fakeSecurity({
    gate: (request) => (request.capability === 'read' ? { ok: true } : request.capability === 'web' ? new Promise<never>((_, reject) => request.signal?.addEventListener('abort', () => reject(new Error('stopped')))) : { ok: false, text: WAITING }),
  });
  const h = claudeSetup({
    exit: false,
    turn: () => [
      ask('r1', 'Bash', { command: 'npm install' }),
      ask('r2', 'Read', { file_path: '/elsewhere/a.pdf' }),
      ask('r3', 'mcp__workforce__tasks__create', { title: 'x' }),
      ask('r4', 'Read', { file_path: '/work/notes.md' }),
      ask('r5', 'WebSearch', { query: 'autark' }),
      { type: 'control_cancel_request', request_id: 'r5' },
    ],
  }, { security: fake.lookup });
  const running = h.engine.run(input().input);
  await until(() => responses(h.cli.of('turn')[0]?.child.lines ?? []).length >= 4);
  const call = h.cli.of('turn')[0];
  assert.equal(flag(call.args, '--permission-mode'), 'default');
  assert.equal(flag(call.args, '--permission-prompts'), 'host');
  assert.equal(flag(call.args, '--permission-prompt-tool'), 'stdio', 'without it the CLI refuses by itself and asks nobody');
  const deny: string[] = JSON.parse(flag(call.args, '--settings')!).permissions.deny;
  assert.equal(deny.length, 1);
  assert.match(deny[0]!, /^Edit\(\/\/(c\/)?data\/security\/\*\*\)$/, 'this platform\'s rule form (Windows resolves /data to C:)');
  const byId = new Map(responses(call.child.lines).map((line) => [line.response.request_id, line.response]));
  assert.deepEqual(byId.get('r1'), { subtype: 'success', request_id: 'r1', response: { behavior: 'deny', message: WAITING } });
  assert.deepEqual(byId.get('r2')!.response, { behavior: 'allow', updatedInput: { file_path: '/elsewhere/a.pdf' } });
  assert.deepEqual(byId.get('r3')!.response, { behavior: 'allow', updatedInput: { title: 'x' } }, 'our tools: the registry gates them');
  assert.deepEqual(byId.get('r4')!.response.behavior, 'allow', 'an open file passes without a request');
  assert.equal(byId.has('r5'), false, 'the CLI no longer waits for a cancelled request');
  assert.deepEqual(fake.gates.map((g) => [g.capability, g.summary, g.path, g.agentId]), [
    ['commands', 'Run: npm install', undefined, 'ag_1'],
    ['read', 'Read /elsewhere/a.pdf', '/elsewhere/a.pdf', 'ag_1'],
    ['web', 'Search the web: autark', undefined, 'ag_1'],
  ]);
  assert.ok(fake.gates.every((g) => g.signal instanceof AbortSignal && g.fingerprint.startsWith('claude:')), 'tied to the turn, with a fingerprint');
  call.child.send({ type: 'result', subtype: 'success', is_error: false, result: 'Done.', session_id: 's' });
  call.child.exit(0);
  assert.equal((await running).stop, 'done');
});

test('claude secure: the same tool with the same input has the same fingerprint', async () => {
  const fake = fakeSecurity();
  const h = claudeSetup({ exit: false, turn: () => [ask('a', 'Bash', { command: 'ls' }), ask('b', 'Bash', { command: 'ls' }), ask('c', 'Bash', { command: 'dir' })] }, { security: fake.lookup });
  const running = h.engine.run(input().input);
  await until(() => responses(h.cli.of('turn')[0]?.child.lines ?? []).length >= 3);
  const [a, b, c] = fake.gates.map((g) => g.fingerprint);
  assert.equal(a, b);
  assert.notEqual(a, c);
  const call = h.cli.of('turn')[0];
  call.child.send({ type: 'result', subtype: 'success', is_error: false, result: 'Done.', session_id: 's' });
  call.child.exit(0);
  await running;
});
