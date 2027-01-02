// B-049 F2: every Claude Code turn starts one way – our stable prompt replaces Claude Code's (`--system-prompt-file`), built-in
// tools cut to the execution core for an agent turn and to none for a helper turn (`--tools`), no skills/slash commands, no hooks
// (`--settings`), no CLAUDE.md/auto memory/git workflow text/"you must" tool line (env), the hub's tools upfront (alwaysLoad). The live context is the
// first block of every user message, never in the prompt file. A CLI that refuses one of these flags fails the turn (no second form).
// Owns: nothing in production. Never starts a real binary (scripted CLI from claude-fixture.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AGENT_ENV, CORE_TOOLS, HUB_CALL_MS, LEAN_ENV, LEAN_SETTINGS, promptArgs, REMOVED_TOOL_TEXT } from '../../../src/runtime/engines/claude/lean.ts';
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

/** A Claude Code without the flag takes the place of the one that had it. */
const OLDER = { version: '2.1.200', help: 'Usage: claude [options]\n', refuse: (args: string[]) => args.includes('--autocompact') };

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
