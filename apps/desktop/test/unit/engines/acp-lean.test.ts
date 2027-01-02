// B-049 F3: ACP plan CLIs launch as lean as their docs allow – each lean flag only when the CLI's own --help lists
// it (Gemini CLI: only our hub among MCP servers; Copilot CLI: no custom instructions, no built-in MCP server, no
// ask_user, no built-ins outside the core; Kimi Code: nothing, `kimi acp` documents no option), and Gemini CLI's
// built-in system prompt replaced by ACP_SYSTEM_PROMPT (GEMINI_SYSTEM_MD) once the app gives a prompt folder.
// The account service hands its prompt folder on, and the composition root wires <data>/engine-prompts (B-049 finish).
// Owns: nothing in production. Never starts a real CLI; only the wiring test writes, into an OS temp folder it removes.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as path from 'node:path';
import { ACP_PROVIDERS, ACP_SYSTEM_PROMPT, AcpLaunches, COPILOT_EXCLUDED_TOOLS, GOOGLE_SIGN_IN_ONLY, acpArgs } from '../../../src/runtime/engines/acp/providers.ts';
import { fakeFinder, fakeSpawn, testSupervisor } from './fakes.ts';
const COPILOT = ACP_PROVIDERS.copilot;
const GEMINI_HELP = 'Options:\n  --experimental-acp  Starts the agent in ACP mode [boolean]\n  --allowed-mcp-server-names  Allowed MCP server names [array]\n';
const COPILOT_HELP = 'Options:\n  --acp  Start as Agent Client Protocol server\n  --no-custom-instructions  Disable loading of custom instructions\n'
  + '  --disable-builtin-mcps  Disable all built-in MCP servers\n  --no-ask-user  Disable the ask_user tool\n  --excluded-tools=TOOL ...  These tools will not be available\n';
const PROMPTS = path.resolve('fake-data', 'engine-prompts');

test('acp lean: Copilot CLI drops its custom instructions, built-in MCP server, ask_user and the built-ins outside the core – each only when listed', () => {
  assert.deepEqual(acpArgs(COPILOT, COPILOT_HELP), ['--acp', '--no-custom-instructions', '--disable-builtin-mcps', '--no-ask-user',
    '--excluded-tools=web_fetch,task,list_agents,read_agent,write_agent,skill']);
  assert.deepEqual(acpArgs(COPILOT, 'Options:\n  --acp  ACP\n  --no-custom-instructions  Disable custom instructions\n'), ['--acp', '--no-custom-instructions']);
  assert.deepEqual(acpArgs(COPILOT, 'Options:\n  --acp  ACP\n'), ['--acp']);
  for (const core of ['bash', 'powershell', 'view', 'create', 'edit', 'apply_patch', 'glob', 'grep', 'rg']) {
    assert.equal(COPILOT_EXCLUDED_TOOLS.includes(core), false, `${core} stays (execution core)`);
  }
  assert.equal(COPILOT.systemPromptEnv, undefined, 'Copilot CLI documents no way to replace its system prompt');
});

function launches(options: { promptDir?: string; failWrites?: number } = {}) {
  const written: Array<[string, string]> = [];
  let fail = options.failWrites ?? 0;
  const help: Record<string, string> = { '/bin/gemini': GEMINI_HELP, '/bin/copilot': COPILOT_HELP };
  const cli = fakeSpawn((call) => {
    if (!call.args.includes('--help')) return;
    setImmediate(() => { call.child.stdout.write(help[call.command] ?? ''); setImmediate(() => call.child.exit(0)); });
  });
  const acp = new AcpLaunches({
    finder: fakeFinder({ gemini: '/bin/gemini', copilot: '/bin/copilot' }), supervisor: testSupervisor(cli.spawn), cwd: '/fake-data/engine-cwd', env: { PATH: '/bin' },
    promptDir: options.promptDir,
    writeFile: async (file, text) => { if (fail > 0) { fail--; throw new Error('disk full'); } written.push([file, text]); },
  });
  return { acp, written, cli };
}

test('acp lean: with a prompt folder Gemini CLI starts with GEMINI_SYSTEM_MD = our prompt file, written once; its sign-in variables stay', async () => {
  const h = launches({ promptDir: PROMPTS });
  const first = await h.acp.resolve({ provider: 'gemini-cli' });
  const again = await h.acp.resolve({ provider: 'gemini-cli' });
  const file = path.join(PROMPTS, 'gemini-cli-system.md');
  assert.equal(first?.env?.GEMINI_SYSTEM_MD, file);
  assert.equal(again?.env?.GEMINI_SYSTEM_MD, file);
  assert.deepEqual(h.written, [[file, `${ACP_SYSTEM_PROMPT}\n`]], 'one write per provider and process');
  for (const name of Object.keys(GOOGLE_SIGN_IN_ONLY)) assert.equal(first?.env?.[name], '', `${name} still set empty`);
  assert.deepEqual(first?.args, ['--experimental-acp', '--allowed-mcp-server-names', 'workforce']);
  const copilot = await h.acp.resolve({ provider: 'copilot' });
  assert.equal(copilot?.env, undefined, 'Copilot CLI: no prompt variable, no environment change');
  assert.equal(h.cli.calls.filter((call) => call.args.includes('--help')).length, 2, '--help once per CLI');
});
