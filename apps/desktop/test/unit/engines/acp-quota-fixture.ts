// A plan CLI whose answers are given, for the tests of engines/acp/quota.ts (2.1.118).
// Owns: that launch and its clock. Never: a real CLI, sign-in or address outside this PC.

import { AcpLaunches, type AcpPlanProvider } from '../../../src/runtime/engines/acp/providers.ts';
import type { QuotaReader } from '../../../src/runtime/engines/acp/quota.ts';
import { fakeFinder, fakeSpawn, testSupervisor } from './fakes.ts';

type Conn = Parameters<QuotaReader>[0];

/** The agent's connection for a CLI whose reading must not use it. */
export const unasked: Conn = { request: async () => { throw new Error('the agent was asked'); } };

/**
 * A launch of `provider` whose CLI answers `answers[<arguments>]`: its output, or its exit code with none. A command in
 * `staying` keeps running after its answer, until it is ended.
 */
export async function quotaLaunch(provider: AcpPlanProvider, answers: Record<string, string | number>, staying: string[] = []) {
  const clock = { now: Date.parse('2026-12-22T10:00:00Z') };
  const { spawn, calls } = fakeSpawn((call) => {
    const command = call.args.join(' '), answer = answers[command] ?? '';
    setImmediate(() => {
      if (typeof answer === 'string') call.child.stdout.write(answer);
      if (!staying.includes(command)) setImmediate(() => call.child.exit(typeof answer === 'number' ? answer : 0));
    });
  });
  const launches = new AcpLaunches({
    finder: fakeFinder({ agy: '/bin/agy', gemini: '/bin/gemini', grok: '/bin/grok', kimi: '/bin/kimi', copilot: '/bin/copilot' }),
    supervisor: testSupervisor(spawn), cwd: '/tmp/neutral', env: { GEMINI_API_KEY: 'not-passed-on' }, now: () => clock.now,
  });
  const found = (await launches.resolve({ provider }))!;
  calls.length = 0;
  return { found, calls, clock, launches };
}
