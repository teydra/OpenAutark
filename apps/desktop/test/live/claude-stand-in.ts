// The Claude stand-in for spoken commands (src/runtime/calls/spoken-stand-in.ts) as the app runs it: the real engine, the real
// kept conversation (decision/engine-runner.ts createChatOpener), one signed-in Claude Code login. For the evals in this folder.
// Owns: the services such a conversation needs, with one account and one model. The account carries its real usage, read as the app reads it, because
// the cost lock lets nothing pass without a reading that shows included quota. Never prints a token or an account id.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ExecutableFinder } from '../../src/runtime/accounts/executables.ts';
import { createStandIn, type StandIn } from '../../src/runtime/calls/spoken-stand-in.ts';
import { createChatOpener, type EngineRunnerDeps } from '../../src/runtime/decision/engine-runner.ts';
import { ClaudeEngine } from '../../src/runtime/engines/claude/engine.ts';
import { Supervisor } from '../../src/runtime/system/supervisor.ts';
import type { Account } from '../../src/shared/model/providers.ts';

/** One line of the log: how long the model took, and whether an open process answered. */
export interface StandInLine { kept?: boolean; ms?: number; use?: { input: number; cached: number; output: number } }

export async function claudeStandIns(home: string, model: string, effort: string): Promise<{ create(): StandIn; lines: StandInLine[]; end(): Promise<void> }> {
  const temp = mkdtempSync(path.join(tmpdir(), 'wf-stand-in-'));
  const supervisor = new Supervisor();
  const engine = new ClaudeEngine({ supervisor, finder: new ExecutableFinder(), tempDir: temp });
  const account: Account = { id: 'live_stand_in', provider: 'claude', label: 'claude', home, auth: 'cli', enabled: true, state: 'ok', priority: 0, detected: false, createdAt: 0 };
  const checked = await engine.checkAccount(account);
  if (checked.state !== 'ok' || !checked.limits) throw new Error(`no usage reading of this Claude login: ${checked.message ?? checked.state}`);
  account.limits = checked.limits;
  const lines: StandInLine[] = [];
  const deps = {
    engines: { get: () => engine },
    router: { route: async () => ({ modelId: `claude:${model}`, engine: 'claude', accountId: account.id, effort, category: 'cheap-chat', reason: 'eval', by: 'rules', alternatives: [] }) },
    accounts: { get: () => account, list: () => [account], markLimited: () => {}, markUnavailable: () => {}, updateLimits: () => {} },
    catalog: { get: () => ({ id: `claude:${model}`, model, engine: 'claude', provider: 'claude', efforts: ['low', 'medium', 'high'] }) },
    settings: { get: () => ({ routing: { allowPaidFallback: false } }) },
    paths: { temp }, clock: { now: Date.now },
    log: { info: (_: string, line: StandInLine) => { lines.push(line); }, warn: () => {} },
  } as unknown as EngineRunnerDeps;
  const made: StandIn[] = [];
  return {
    create: () => { const one = createStandIn(createChatOpener(deps)); made.push(one); return one; },
    lines,
    async end() {
      for (const one of made) one.stop();
      await supervisor.killAll();
      rmSync(temp, { recursive: true, force: true });
    },
  };
}
