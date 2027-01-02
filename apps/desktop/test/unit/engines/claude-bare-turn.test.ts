// X08: a runtime helper turn on Claude Code (no hub, no tools – decisions, verifier, compaction,
// the quarantined reader) keeps no transcript (`--no-session-persistence`) and passes `--tools ''`, so
// none of Claude Code's own tools run, also those that never prompt (a schema turn keeps the answer
// tool --json-schema uses, measured live 02.11.2026). An agent turn keeps its session and, since B-049 F2,
// the built-in execution core (`--tools` with the core list, lean.ts).
// Owns: nothing in production. Never starts a real binary (scripted CLI from claude-fixture.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { READING_TOOLS } from '../../../src/runtime/engines/claude/lean.ts';
import { turnInput } from './fakes.ts';
import { claudeAccount, claudeSetup } from './claude-fixture.ts';

const input = (patch: Record<string, unknown> = {}) => turnInput({ model: 'claude-haiku-5-5', account: claudeAccount(), cwd: '/fake-temp/workforce', ...patch });

async function argsOf(patch: Record<string, unknown>): Promise<string[]> {
  const h = claudeSetup();
  const result = await h.engine.run(input(patch).input);
  assert.equal(result.stop, 'done');
  return h.cli.of('turn')[0].args;
}

test('claude: a read-only agent turn (a private phone call) keeps no built-in tool that writes a file', async () => {
  const args = await argsOf({ readOnly: true });
  assert.deepEqual(args[args.indexOf('--tools') + 1].split(','), READING_TOOLS);
  assert.deepEqual(READING_TOOLS.filter((tool) => tool === 'Edit' || tool === 'Write'), []);
});

test('claude: a turn stopped before its CLI starts starts none and makes no model call (as codex/turn.ts)', async () => {
  const h = claudeSetup();
  const stop = new AbortController();
  stop.abort();
  const result = await h.engine.run(input({ tools: [], signal: stop.signal }).input);
  assert.equal(result.stop, 'interrupted');
  assert.deepEqual(h.cli.of('turn'), [], 'no CLI process for the turn');
});
