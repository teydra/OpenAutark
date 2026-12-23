// LIVE (opt-in, calls rebuilt P2, DESIGN calls §9.2): how fast a Stop ends a real Claude Code turn whose own shell tool runs
// a 60-s sleep. The Stop is what messages.stop → stopInChat → the dispatcher's interrupt does to a turn (unit-tested in
// test/unit/calls/live-stop.test.ts): the turn's signal aborts, and engines/claude/turns.ts sends the CLI an interrupt
// request (its 3-s fallback ends the wait if the CLI does not answer). Measured: the ms from the abort to the turn's end, and
// whether the CLI ended it itself. Runs in the Claude Code config dir the person names; prints timings and event kinds only –
// never an account value. A few small turns on the cheapest model (WORKFORCE_LIVE_CLAUDE_MODEL, default haiku).
//   WORKFORCE_LIVE=1 WORKFORCE_LIVE_CLAUDE_HOME=<CLAUDE_CONFIG_DIR of a signed-in account> node --test test/live/claude-stop.test.ts
// Owns: this measurement only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import type { Account } from '../../src/shared/model/providers.ts';
import type { EngineEvent, EngineTurnInput } from '../../src/runtime/engines/types.ts';
import { ClaudeStatus, USER_SETTINGS_ONLY } from '../../src/runtime/engines/claude/status.ts';
import { ClaudeTurns } from '../../src/runtime/engines/claude/turns.ts';
import { Supervisor } from '../../src/runtime/system/supervisor.ts';
import { ExecutableFinder } from '../../src/runtime/accounts/executables.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const home = process.env.WORKFORCE_LIVE_CLAUDE_HOME;
const live = process.env.WORKFORCE_LIVE === '1' && Boolean(home);
const model = process.env.WORKFORCE_LIVE_CLAUDE_MODEL ?? 'haiku';
const RUNS = Number(process.env.WORKFORCE_LIVE_RUNS ?? 3);
/** How long the sleep runs before the Stop: long enough that its shell process surely started. */
const SLEEPING_MS = 2_000;
const FALLBACK_MS = 3_000; // turns.ts: the turn returns after 3 s at the latest

test('a Stop ends a real Claude Code turn that sleeps 60 s in its own shell (opt-in)', { skip: live ? false : 'set WORKFORCE_LIVE=1 and WORKFORCE_LIVE_CLAUDE_HOME', timeout: 600_000 }, async (t) => {
  const exe = await new ExecutableFinder().find('claude');
  assert.ok(exe, 'Claude Code is installed');
  const tempDir = path.join(root, 'test-results', 'claude-stop');
  await mkdir(tempDir, { recursive: true });
  const supervisor = new Supervisor({});
  t.after(() => supervisor.killAll());
  const account: Account = { id: 'live_stop', provider: 'claude', label: 'Claude', auth: 'cli', home, state: 'unknown', priority: 0, enabled: true, detected: false, createdAt: 0 };
  const env = new ClaudeStatus({ supervisor, tempDir }).envFor(account);
  const turns = new ClaudeTurns({ supervisor, graceMs: 2_000, now: () => Date.now(), uuid: randomUUID, noEffort: new Set(), purging: new Map() });
  const args = [...exe.prefixArgs, '-p', ...USER_SETTINGS_ONLY, '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
    '--model', model, '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}', '--permission-mode', 'bypassPermissions', '--no-session-persistence'];
  const content = [{ type: 'text', text: 'Run this one shell command with your own shell tool and wait for it to finish: sleep 60 (in PowerShell: Start-Sleep -Seconds 60). Then say "done".' }];

  const results: Array<{ ms: number; byCli: boolean; tool: string }> = [];
  for (let run = 1; run <= RUNS; run++) {
    const controller = new AbortController();
    const kinds: string[] = [];
    let tool = '';
    let sleeping: (() => void) | undefined;
    const started = new Promise<void>((resolve) => { sleeping = resolve; });
    const onEvent = (event: EngineEvent) => {
      kinds.push(event.type);
      if (event.type === 'tool_start' && event.own && /sleep/i.test(JSON.stringify(event.args ?? ''))) { tool = event.name; sleeping?.(); }
    };
    const input = { runId: `run_live_stop_${run}`, agentId: 'ag_live', account, model, effort: 'low', signal: controller.signal, onEvent, cwd: tempDir } as unknown as EngineTurnInput;
    const attempt = turns.attempt(exe.command, args, env, input, content);
    const first = await Promise.race([started.then(() => 'sleeping' as const), attempt.then(() => 'ended' as const), delay(120_000).then(() => 'timeout' as const)]);
    assert.equal(first, 'sleeping', `run ${run}: the turn started its sleep (events: ${[...new Set(kinds)].join(', ')})`);
    await delay(SLEEPING_MS);
    const stoppedAt = performance.now();
    controller.abort();
    const ended = await attempt;
    const ms = Math.round(performance.now() - stoppedAt);
    assert.equal(ended.interrupted, true);
    results.push({ ms, byCli: ms < FALLBACK_MS - 50, tool });
    t.diagnostic(`run ${run}: ${tool} sleeping ${SLEEPING_MS} ms → Stop → turn ended after ${ms} ms (${ms < FALLBACK_MS - 50 ? 'the CLI ended it' : 'the 3-s fallback'})`);
  }
  const sorted = results.map((one) => one.ms).sort((a, b) => a - b);
  t.diagnostic(`[timing] Stop → Claude Code turn ended: ${sorted.join(', ')} ms (median ${sorted[Math.floor(sorted.length / 2)]} ms) over ${RUNS} runs, model ${model}`);
  assert.ok(sorted.every((ms) => ms <= FALLBACK_MS + 500), 'never longer than the fallback');
});
