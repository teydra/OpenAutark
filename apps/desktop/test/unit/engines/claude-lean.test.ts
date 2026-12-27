// B-049 F2: every Claude Code turn starts one way – our stable prompt replaces Claude Code's (`--system-prompt-file`), built-in
// tools cut to the execution core for an agent turn and to none for a helper turn (`--tools`), no skills/slash commands, no hooks
// (`--settings`), no CLAUDE.md/auto memory/git workflow text/"you must" tool line (env), the hub's tools upfront (alwaysLoad). The live context is the
// first block of every user message, never in the prompt file. A CLI that refuses one of these flags fails the turn (no second form).
// Owns: nothing in production. Never starts a real binary (scripted CLI from claude-fixture.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AGENT_ENV, CliFlags, CORE_TOOLS, FIRST_HELP_MS, HUB_CALL_MS, LEAN_ENV, LEAN_SETTINGS, promptArgs, REMOVED_TOOL_TEXT } from '../../../src/runtime/engines/claude/lean.ts';
import { RUN_TOKENS } from '../../../src/runtime/agents/compact.ts';
import { tick, turnInput } from './fakes.ts';
import { claudeAccount, claudeSetup, until, type ClaudeScript } from './claude-fixture.ts';

const HUB = { url: 'http://127.0.0.1:4555/mcp', token: 'hub-token-for-test' };
const flag = (args: string[], name: string) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const input = (patch: Record<string, unknown> = {}) => turnInput({ model: 'claude-opus-5-5', account: claudeAccount(), cwd: '/fake-home/Workforce', ...patch });

function assertLean(args: string[], label: string, tools: readonly string[] = CORE_TOOLS): void {
  assert.ok(flag(args, '--system-prompt-file'), `${label}: our prompt replaces Claude Code's`);
  assert.equal(args.includes('--append-system-prompt-file'), false, `${label}: nothing appended to Claude Code's prompt`);
  assert.equal(args.filter((arg) => arg === '--tools').length, 1, `${label}: one tool list`);
  assert.deepEqual(flag(args, '--tools')!.split(',').filter(Boolean), tools, `${label}: only these built-in tools`);
  assert.ok(args.includes('--disable-slash-commands'), `${label}: no skills or slash commands`);
  assert.deepEqual(JSON.parse(flag(args, '--settings')!), { disableAllHooks: true }, `${label}: only a narrowing setting`);
}

test('claude lean: the core tools offer file operations and search, but never a native shell', () => {
  assert.deepEqual(CORE_TOOLS, ['Read', 'Edit', 'Write', 'Glob', 'Grep', 'WebSearch']);
  for (const gone of ['Bash', 'PowerShell', 'WebFetch', 'Agent', 'Task', 'TodoWrite', 'TaskCreate', 'NotebookEdit', 'Skill', 'ToolSearch', 'Monitor', 'CronCreate', 'LSP']) {
    assert.equal(CORE_TOOLS.includes(gone), false, `${gone} is not offered`);
  }
  assert.deepEqual(promptArgs('/p.md', CORE_TOOLS), ['--system-prompt-file', '/p.md', '--tools', 'Read,Edit,Write,Glob,Grep,WebSearch', '--disable-slash-commands', '--settings', LEAN_SETTINGS]);
  assert.deepEqual(promptArgs(undefined, []), ['--tools', '', '--disable-slash-commands', '--settings', LEAN_SETTINGS], 'no prompt: Claude Code\'s own, still no built-in tool');
});

test('claude lean: a new hub turn – the stable prompt only, the live context first in the message, core tools, hub upfront, no CLAUDE.md/memory/git text', async () => {
  const h = claudeSetup();
  const result = await h.engine.run(input({ mcp: HUB }).input);
  assert.equal(result.stop, 'done');
  const [call] = h.cli.of('turn');
  assertLean(call.args, 'hub turn');
  assert.equal(h.written.get(flag(call.args, '--system-prompt-file')!), 'STABLE', 'never the live context in the prompt file');
  const user = call.child.lines.find((line: any) => line?.type === 'user') as any;
  assert.equal(user.message.content[0].text, '<live>\nVOLATILE\n</live>', 'a new session gets it in the message too');
  const config = JSON.parse(h.written.get(flag(call.args, '--mcp-config')!)!);
  assert.equal(config.mcpServers.workforce.alwaysLoad, true, 'startup waits for the hub, its tools are in the first request');
  assert.equal(config.mcpServers.workforce.timeout, HUB_CALL_MS, 'a long hub call is not cut at the CLI\'s 60 s');
  assert.equal(flag(call.args, '--permission-mode'), 'bypassPermissions', 'Claude Code never asks');
  assert.ok(call.args.includes('--strict-mcp-config'));
  assert.deepEqual(flag(call.args, '--setting-sources'), 'user');
  for (const [name, value] of Object.entries(LEAN_ENV)) assert.equal(call.options.env?.[name], value, `${name}=${value}`);
  assert.deepEqual(Object.keys(LEAN_ENV).sort(), ['CLAUDE_CODE_DISABLE_AUTO_MEMORY', 'CLAUDE_CODE_DISABLE_CLAUDE_MDS', 'CLAUDE_CODE_DISABLE_GIT_INSTRUCTIONS', 'CLAUDE_CODE_REMOVE_PROMPT_STRINGS', 'CLAUDE_CODE_RESTORE_CONFIG_FROM_BACKUP']);
  assert.equal(LEAN_ENV.CLAUDE_CODE_RESTORE_CONFIG_FROM_BACKUP, '1');
  assert.deepEqual(JSON.parse(call.options.env!.CLAUDE_CODE_REMOVE_PROMPT_STRINGS!), REMOVED_TOOL_TEXT, 'the CLI takes the cut texts as a JSON list');
  assert.ok(REMOVED_TOOL_TEXT.includes('- You must Read the file in this conversation before editing, or the call will fail.\n'), 'CEO 20.12.2026: Edit\'s "you must" line is cut, with its line end');
  assert.deepEqual(AGENT_ENV, { CLAUDE_CODE_PROMPT_CACHE_TTL: '1h', MCP_TIMEOUT: '120000' });
  assert.equal(call.options.env?.MCP_TIMEOUT, '120000', 'a loaded PC: the turn waits for the hub instead of starting without tools after 30 s');
  assert.equal(call.options.env?.CLAUDE_CODE_PROMPT_CACHE_TTL, '1h', 'KI-Runde 17.11.2026: an agent turn asks for the one-hour cache, whatever login the account has');
  assert.equal(call.options.env?.CLAUDE_CODE_DISABLE_CRON, '1', 'the CLI cron stays off');
  assert.equal(call.args.includes('--autocompact'), false, 'its --help does not list the flag');
});

const COMPACTS = '  --autocompact <auto|tokens>  Auto-compact window size\n';
const LIMIT = String(RUN_TOKENS + 33_000);

test('claude lean (Runde "Halb"): --autocompact from the first turn after an app start on, when the CLI\'s --help lists it – one look per version; a CLI without it never gets it', async () => {
  const h = claudeSetup({ version: '2.1.329', help: COMPACTS });
  await Promise.all(['run_1', 'run_2', 'run_3'].map((runId) => h.engine.run(input({ runId, mcp: HUB }).input)));
  await h.engine.run(input({ runId: 'run_4', mcp: HUB }).input);
  await h.engine.run(input({ runId: 'run_5', tools: [] }).input);
  const turns = h.cli.of('turn');
  const helper = turns.pop()!;
  assert.deepEqual(turns.map((turn) => flag(turn.args, '--autocompact')), [LIMIT, LIMIT, LIMIT, LIMIT], 'every session compacts near the run ceiling, not at the window\'s edge');
  assert.equal(helper.args.includes('--autocompact'), false, 'a helper turn keeps Claude Code\'s own window');
  await tick(); await tick();
  assert.equal(h.cli.of('help').length, 1, 'one look for all that start together, and per CLI version');

  const helpers = claudeSetup({ version: '2.1.329', help: COMPACTS, firstHelp: 'hangs' });
  assert.equal((await helpers.engine.run(input({ tools: [] }).input)).stop, 'done', 'a helper turn waits for no look');

  const old = claudeSetup({ version: '2.1.200' });
  await old.engine.run(input({ mcp: HUB }).input);
  await until(() => old.cli.of('help').length > 1);
  await tick(); await tick();
  const result = await old.engine.run(input({ runId: 'run_2', mcp: HUB }).input);
  assert.equal(result.stop, 'done');
  assert.equal(old.cli.of('turn')[1].args.includes('--autocompact'), false, 'a CLI that does not list the flag never gets it');
});

test('claude lean: a first look that fails costs the turns that waited their limit only; the look after them gives it to the next', async (t) => {
  const broken = claudeSetup({ version: '2.1.329', help: COMPACTS, firstHelp: 'breaks' });
  assert.equal((await broken.engine.run(input({ mcp: HUB }).input)).stop, 'done');
  await until(() => broken.cli.of('help').length > 1);
  await tick(); await tick();
  await broken.engine.run(input({ runId: 'run_2', mcp: HUB }).input);
  assert.deepEqual(broken.cli.of('turn').map((turn) => flag(turn.args, '--autocompact')), [undefined, LIMIT]);

  t.mock.timers.enable({ apis: ['setTimeout'] });
  const slow = claudeSetup({ help: COMPACTS, firstHelp: 'hangs' });
  const running = slow.engine.run(input({ mcp: HUB }).input);
  await until(() => slow.cli.of('help').length > 0);
  t.mock.timers.tick(FIRST_HELP_MS - 1);
  await tick(); await tick();
  assert.equal(slow.cli.of('turn').length, 0, 'it waits for the look');
  t.mock.timers.tick(1);
  await until(() => slow.cli.of('turn').length > 0);
  assert.equal(slow.cli.of('turn').length, 1, 'a CLI that does not answer holds no turn longer');
  t.mock.timers.reset();
  assert.equal((await running).stop, 'done');
});

test('claude lean: a helper turn that named the CLI version first takes no limit from the agent turn right after it', async () => {
  const h = claudeSetup({ version: '2.1.329', help: COMPACTS, firstHelp: 'hangs' });
  await h.engine.run(input({ tools: [] }).input);
  assert.equal(h.cli.of('help').length, 1, 'the look after the helper turn runs and has not answered yet');
  const agent = h.engine.run(input({ runId: 'run_2', mcp: HUB }).input);
  await tick(); await tick();
  assert.equal(h.cli.of('turn').length, 1, 'the agent turn waits for that look');
  const [look] = h.cli.of('help');
  look.child.stdout.write(COMPACTS);
  await tick();
  look.child.exit(0);
  assert.equal((await agent).stop, 'done');
  assert.equal(flag(h.cli.of('turn')[1].args, '--autocompact'), LIMIT);
  assert.equal(h.cli.of('help').length, 1);
});

/** A Claude Code without the flag takes the place of the one that had it. */
const OLDER = { version: '2.1.200', help: 'Usage: claude [options]\n', refuse: (args: string[]) => args.includes('--autocompact') };

for (const late of [false, true]) {
  test(`claude lean: Claude Code replaced after a Stop during the look – the old one's yes${late ? ', also one that comes only then,' : ''} counts for nothing`, async () => {
    const script: ClaudeScript = { version: '2.1.356', help: COMPACTS, firstHelp: 'hangs' };
    const h = claudeSetup(script);
    const stop = new AbortController();
    const first = h.engine.run(input({ mcp: HUB, signal: stop.signal }).input);
    await until(() => h.cli.of('help').length > 0);
    stop.abort();
    assert.equal((await first).stop, 'interrupted');
    const [look] = h.cli.of('help');
    const yes = async () => { look.child.stdout.write(COMPACTS); await tick(); look.child.exit(0); await tick(); await tick(); };
    if (!late) await yes();
    Object.assign(script, OLDER);
    await h.engine.cliChanged();
    if (late) await yes();
    for (const [runId, patch] of [['helper', { tools: [] }], ['agent', { mcp: HUB }], ['helper_2', { tools: [] }], ['agent_2', { mcp: HUB }]] as const) {
      assert.equal((await h.engine.run(input({ runId, ...patch }).input)).stop, 'done', runId);
    }
    assert.equal(h.cli.of('turn').some((turn) => turn.args.includes('--autocompact')), false);
    assert.equal(h.cli.of('turn').length, 4, 'none started twice');
    assert.equal(h.cli.of('help').length, 2, 'the new one was asked itself, once');
  });
}

test('claude lean: Claude Code replaced and nobody noticed – another version is asked itself, and a turn that ends on the refused flag runs once more without it', async () => {
  const start = async () => {
    const script: ClaudeScript = { version: '2.1.356', help: COMPACTS };
    const h = claudeSetup(script);
    await h.engine.run(input({ mcp: HUB }).input);
    assert.equal(flag(h.cli.of('turn')[0].args, '--autocompact'), LIMIT);
    Object.assign(script, OLDER);
    return h;
  };
  const named = await start();
  await named.engine.run(input({ runId: 'helper', tools: [] }).input);
  assert.equal((await named.engine.run(input({ runId: 'run_2', mcp: HUB }).input)).stop, 'done');
  assert.deepEqual(named.cli.of('turn').map((turn) => flag(turn.args, '--autocompact')), [LIMIT, undefined, undefined]);

  const unnamed = await start();
  assert.equal((await unnamed.engine.run(input({ runId: 'run_2', mcp: HUB }).input)).stop, 'done');
  assert.equal((await unnamed.engine.run(input({ runId: 'run_3', mcp: HUB }).input)).stop, 'done');
  assert.deepEqual(unnamed.cli.of('turn').map((turn) => flag(turn.args, '--autocompact')), [LIMIT, LIMIT, undefined, undefined], 'refused once, never again');
});

test('claude lean: a CLI that ends without a line whatever its flags are is started twice at most', async () => {
  const h = claudeSetup({ version: '2.1.356', help: COMPACTS, refuse: () => true });
  const failed = await h.engine.run(input({ mcp: HUB }).input);
  assert.match(failed.error?.message ?? '', /older than Autark needs/);
  assert.deepEqual(h.cli.of('turn').map((turn) => flag(turn.args, '--autocompact')), [LIMIT, undefined]);
  assert.equal(h.cli.of('help').length, 1, 'the second start needs no look, so it waits for none');
});

test('claude lean: a resumed turn refused for its flag runs once more at once, also when the next look hangs', async () => {
  const script: ClaudeScript = { version: '2.1.356', help: COMPACTS };
  const h = claudeSetup(script);
  const { session } = await h.engine.run(input({ mcp: HUB }).input);
  Object.assign(script, OLDER, { firstHelp: 'hangs' });
  let done = false;
  const again = h.engine.run(input({ runId: 'run_2', mcp: HUB, session }).input).then((result) => { done = true; return result; });
  await until(() => h.cli.of('help').length > 1);
  await until(() => done);
  assert.equal((await again).stop, 'done');
  assert.deepEqual(h.cli.calls.map((call) => call.args.includes('--help') ? 'help' : 'turn'), ['help', 'turn', 'turn', 'turn', 'help'], 'the look comes after the turn');
  assert.equal(flag(h.cli.of('turn')[2].args, '--resume'), session!.ref);
});

for (const found of ['old', 'new'] as const) {
  test(`claude lean: Claude Code changed while a turn looked it up, and the lookup answers with the ${found} one – the turn asks the program it starts, and the next turn runs the new one`, async () => {
    const script: ClaudeScript = { ...OLDER };
    const h = claudeSetup(script);
    const { deps } = h.engine as unknown as { deps: { finder: { find(id: string): Promise<{ command: string; path: string; prefixArgs: string[] } | null> } } };
    await h.engine.run(input({ mcp: HUB }).input);
    await until(() => h.cli.of('help').length > 1);
    await tick(); await tick(); // the old one is known not to take the flag
    const old = (await deps.finder.find('claude'))!;
    const fresh = { ...old, command: '/updated/claude', path: '/updated/claude' };
    let answer: ((exe: typeof old) => void) | undefined;
    deps.finder = { find: () => new Promise((resolve) => { answer = resolve; }) };
    const crossing = h.engine.run(input({ runId: 'run_2', mcp: HUB }).input);
    await until(() => answer !== undefined);
    assert.ok(answer, 'the lookup is held');
    Object.assign(script, { version: '2.1.356', help: COMPACTS, refuse: undefined });
    deps.finder = { find: async () => fresh };
    await h.engine.cliChanged();
    answer(found === 'old' ? old : fresh);
    assert.equal((await crossing).stop, 'done');
    const turn = h.cli.of('turn').at(-1)!;
    assert.equal(turn.command, found === 'old' ? old.command : '/updated/claude');
    assert.equal(h.cli.of('help').at(-1)!.command, turn.command);
    assert.equal(flag(turn.args, '--autocompact'), LIMIT);
    assert.equal(h.cli.of('turn').length, 2, 'started once');
    await h.engine.run(input({ runId: 'run_3', mcp: HUB }).input);
    assert.equal(h.cli.of('turn').at(-1)!.command, '/updated/claude');
    assert.equal(flag(h.cli.of('turn').at(-1)!.args, '--autocompact'), LIMIT);
  });
}

for (const where of ['another path', 'the same shim']) {
  test(`claude lean: the lookup finds the updated Claude Code (${where}) before the update is noticed – the turn asks the new one, not the old one's answer`, async () => {
    const script: ClaudeScript = { ...OLDER };
    const h = claudeSetup(script);
    const { deps } = h.engine as unknown as { deps: { finder: { find(id: string): Promise<{ command: string; path: string; prefixArgs: string[] } | null> } } };
    await h.engine.run(input({ mcp: HUB }).input);
    await until(() => h.cli.of('help').length > 1);
    await tick(); await tick(); // the old one is known not to take the flag
    const fresh = { ...(await deps.finder.find('claude'))!, command: '/updated/claude', ...(where === 'another path' ? { path: '/updated/claude' } : {}) };
    Object.assign(script, { version: '2.1.356', help: COMPACTS, refuse: undefined });
    deps.finder = { find: async () => fresh };
    assert.equal((await h.engine.run(input({ runId: 'run_2', mcp: HUB }).input)).stop, 'done');
    const turn = h.cli.of('turn').at(-1)!;
    assert.equal(turn.command, '/updated/claude');
    assert.equal(flag(turn.args, '--autocompact'), LIMIT);
  });
}

test('claude lean: Claude Code replaced at its own path while a turn prepares its folder – the turn starts with the new one\'s flags', async () => {
  const script: ClaudeScript = { ...OLDER };
  const h = claudeSetup(script);
  await h.engine.run(input({ mcp: HUB }).input);
  await until(() => h.cli.of('help').length > 1);
  await tick(); await tick();
  const { mkdir } = h.files;
  let release: (() => void) | undefined;
  h.files.mkdir = () => new Promise<void>((resolve) => { release = resolve; });
  const crossing = h.engine.run(input({ runId: 'run_2', mcp: HUB }).input);
  await until(() => release !== undefined);
  Object.assign(script, { version: '2.1.356', help: COMPACTS, refuse: undefined });
  await h.engine.cliChanged();
  h.files.mkdir = mkdir;
  release!();
  assert.equal((await crossing).stop, 'done');
  assert.equal(flag(h.cli.of('turn').at(-1)!.args, '--autocompact'), LIMIT);
});

test('claude lean: a Stop during the look leaves no file and no mark on the session, so a resumed one stays warm', async () => {
  const marks: string[] = [];
  const managed = { transcript: () => undefined, pending: (key: { ref: string }) => { marks.push(key.ref); }, seal: () => {}, check: async () => false } as never;
  const script: ClaudeScript = { version: '2.1.356', help: COMPACTS, firstHelp: 'hangs' };
  const h = claudeSetup(script, { managed });
  const stopped = async (runId: string, patch: Record<string, unknown> = {}) => {
    const looks = h.cli.of('help').length;
    const files = h.written.size;
    const stop = new AbortController();
    const running = h.engine.run(input({ runId, mcp: HUB, signal: stop.signal, ...patch }).input);
    await until(() => h.cli.of('help').length > looks);
    marks.length = 0;
    stop.abort();
    const result = await running;
    assert.equal(result.stop, 'interrupted');
    assert.equal(h.written.size, files, 'nothing written');
    assert.deepEqual(marks, [], 'no session marked');
    assert.equal(result.session, undefined);
  };
  await stopped('run_1');
  await h.engine.cliChanged();
  const ran = await h.engine.run(input({ runId: 'run_2', mcp: HUB }).input);
  await until(() => marks.length > 1);
  assert.deepEqual([...new Set(marks)], [ran.session!.ref], 'a turn that ran marks its session');
  await h.engine.cliChanged();
  script.firstHelp = 'hangs';
  await stopped('run_3', { session: { ref: ran.session!.ref, generation: 1 } });
});

test('claude lean: the wait for the first look has an end of its own, also when the help never settles; no later turn waits again, and a late answer still counts', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const flags = CliFlags.of({ command: 'claude', path: 'claude', prefixArgs: [] }, undefined);
  let answer = (_text: string) => {};
  let looks = 0;
  const help = () => { looks++; return new Promise<string>((resolve) => { answer = resolve; }); };
  let gone = 0;
  const waiting = flags.first(help, new AbortController().signal).then(() => { gone++; });
  t.mock.timers.tick(FIRST_HELP_MS - 1);
  await tick();
  assert.equal(gone, 0);
  t.mock.timers.tick(1);
  await waiting;
  assert.equal(flags.args().includes('--autocompact'), false);
  await flags.first(help, new AbortController().signal);
  assert.equal(looks, 1);
  answer(COMPACTS);
  await tick();
  assert.equal(flags.args().includes('--autocompact'), true);
});

test('claude lean: a Stop during the first look ends the turn at once, and the others still get the answer', async () => {
  const h = claudeSetup({ help: COMPACTS, firstHelp: 'hangs' });
  const stop = new AbortController();
  const running = h.engine.run(input({ mcp: HUB, signal: stop.signal }).input);
  await until(() => h.cli.of('help').length > 0);
  stop.abort();
  assert.equal((await running).stop, 'interrupted');
  assert.equal(h.cli.of('turn').length, 0, 'no process starts for it');
  const [look] = h.cli.of('help');
  const other = h.engine.run(input({ runId: 'run_2', mcp: HUB }).input);
  look.child.stdout.write(COMPACTS);
  await tick();
  look.child.exit(0);
  assert.equal((await other).stop, 'done');
  assert.equal(flag(h.cli.of('turn')[0].args, '--autocompact'), LIMIT);
});

test('claude lean: a resumed hub turn has the same prompt file; the live context travels in the message', async () => {
  const h = claudeSetup();
  const fresh = await h.engine.run(input({ mcp: HUB }).input);
  const resumed = await h.engine.run(input({ runId: 'run_2', mcp: HUB, session: fresh.session }).input);
  assert.equal(resumed.stop, 'done');
  const second = h.cli.of('turn')[1];
  assertLean(second.args, 'resumed turn');
  assert.equal(flag(second.args, '--resume'), fresh.session!.ref);
  assert.equal(h.written.get(flag(second.args, '--system-prompt-file')!), 'STABLE');
  const user = second.child.lines.find((line: any) => line?.type === 'user') as any;
  assert.equal(user.message.content[0].text, '<live>\nVOLATILE\n</live>');
});

test('claude lean: an agent turn without the hub is lean too (nothing that would prompt runs: --permission-prompts none)', async () => {
  const h = claudeSetup();
  await h.engine.run(input().input);
  const [call] = h.cli.of('turn');
  assertLean(call.args, 'turn without hub');
  assert.equal(flag(call.args, '--permission-prompts'), 'none');
  assert.equal(call.args.includes('--no-session-persistence'), false);
});

test('claude lean: an agent with empty standing instructions still supplies its own prompt file', async () => {
  const h = claudeSetup();
  await h.engine.run(input({ mcp: HUB, system: { stable: '', volatile: 'LIVE' } }).input);
  const [call] = h.cli.of('turn');
  assertLean(call.args, 'empty standing instructions');
  assert.equal(h.written.get(flag(call.args, '--system-prompt-file')!), '');
});

test('claude lean: helper turns run on our system prompt only, with no built-in tool, without CLAUDE.md and memory', async () => {
  const h = claudeSetup();
  await h.engine.run(input({ tools: [] }).input);
  const schema = { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'], additionalProperties: false };
  await h.engine.run(input({ runId: 'run_2', tools: [], outputSchema: schema }).input);
  const [reader, decision] = h.cli.of('turn');
  for (const [call, label] of [[reader, 'helper turn'], [decision, 'schema turn']] as const) {
    assertLean(call.args, label, []);
    assert.ok(call.args.includes('--no-session-persistence'), `${label}: no transcript`);
    for (const [name, value] of Object.entries(LEAN_ENV)) assert.equal(call.options.env?.[name], value);
    assert.equal(call.options.env?.CLAUDE_CODE_PROMPT_CACHE_TTL, undefined, `${label}: never resumed – it keeps Claude Code's own cache lifetime`);
    assert.equal(call.args.includes('--autocompact'), false, `${label}: short, it keeps Claude Code's own compact window`);
  }
  assert.equal(h.written.get(flag(reader.args, '--system-prompt-file')!), 'STABLE');
});

test('claude lean: a helper turn without a system prompt runs on Claude Code\'s own, still without any built-in tool', async () => {
  const h = claudeSetup();
  await h.engine.run(input({ tools: [], system: { stable: '', volatile: '' } }).input);
  const [call] = h.cli.of('turn');
  assert.equal(flag(call.args, '--system-prompt-file'), undefined);
  assert.equal(call.args.includes('--append-system-prompt-file'), false);
  assert.equal(flag(call.args, '--tools'), '', 'no built-in tool at all');
});

test('claude lean: an agent turn with an output schema starts the same way (the schema keeps its answer tool)', async () => {
  const h = claudeSetup({ turn: (_call, session) => [{ type: 'result', subtype: 'success', is_error: false, result: '{}', structured_output: { ok: true }, session_id: session }] });
  await h.engine.run(input({ mcp: HUB, outputSchema: { type: 'object' } }).input);
  const [call] = h.cli.of('turn');
  assertLean(call.args, 'agent schema turn');
  assert.ok(flag(call.args, '--json-schema'));
});

test('claude lean: a CLI that refuses a flag every turn needs fails the turn clearly – no second start in another form', async () => {
  const h = claudeSetup({ refuse: () => true });
  const failed = await h.engine.run(input({ mcp: HUB }).input);
  assert.equal(failed.stop, 'error');
  assert.match(failed.error?.message ?? '', /older than Autark needs/, 'says that updating Claude Code fixes it');
  assert.equal(h.cli.of('turn').length, 1, 'one start');
  assert.ok(h.removed.includes(flag(h.cli.of('turn')[0].args, '--system-prompt-file')!), 'temp files deleted');
});
