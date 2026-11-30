// Einfach-Runde 2, point 2 (30.11.2026): reading the quotas costs no process cycle. Before, with no turn the monitor read
// Codex every 10 min through a server it started, and the server's 10-min idle stop ended it 3 s before the next read
// (29.11.: stop 12:53:57, cold start "account-check" 12:54:00, stop 13:04:00, start 13:04:03 – 603 of 615 cold starts in four
// days), each stop followed by a process listing for orphans. Now an idle reading starts a Codex process for itself alone,
// which ends right after it by closing its input: no idle timer, no kill, no warning, no listing. The real monitor, engine and
// supervisor over a scripted app-server; time is a manual clock with the monitor's one timer.
// Owns: these assertions only. Never: a real Codex binary.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AccountMonitor, QUIET_MS } from '../../../src/runtime/accounts/monitor.ts';
import { CodexEngine } from '../../../src/runtime/engines/codex/engine.ts';
import { Supervisor } from '../../../src/runtime/system/supervisor.ts';
import { Bus } from '../../../src/runtime/bus.ts';
import { ManualClock } from '../fakes.ts';
import { account, fakeFinder, fakeOs, fakeSpawn } from '../engines/fakes.ts';
import type { Account } from '../../../src/shared/model/providers.ts';

const T0 = Date.UTC(2026, 10, 29, 12, 54);
const HOUR = 3_600_000;

test('two idle hours: a Codex reading every 15 min, each on a short process of its own that ends by itself – no cycle, no warning, no listing', async () => {
  const clock = new ManualClock(T0);
  const { spawn, calls } = fakeSpawn(({ child }) => {
    child.stdin.on('end', () => setImmediate(() => child.exit(0))); // Codex ends with its input
    child.onLine = (msg) => {
      if (msg.id === undefined) return;
      if (msg.method === 'initialize') child.send({ id: msg.id, result: { userAgent: 'codex_cli_rs/0.167.0' } });
      else if (msg.method === 'account/read') child.send({ id: msg.id, result: { account: { type: 'chatgpt', email: 'a@b.c', planType: 'plus' } } });
      else if (msg.method === 'account/rateLimits/read') child.send({ id: msg.id, result: { rateLimits: { primary: { usedPercent: 10, windowDurationMins: 300, resetsAt: T0 / 1000 + 3600 } } } });
    };
  });
  const lines: string[] = [];
  const listings: number[] = [];
  const supervisor = new Supervisor({
    spawn, os: fakeOs('win32'), killTree: async () => { lines.push('kill'); }, reapOrphans: async (root) => { listings.push(root.pid); return 0; },
    log: { warn: (message) => lines.push(`warn ${message}`), info: (message) => lines.push(`info ${message}`) },
  });
  const engine = new CodexEngine({ supervisor, finder: fakeFinder({ codex: '/bin/codex' }), cwd: '/tmp', version: '0.2.0', now: () => clock.now(), idleMs: 10 * 60_000, log: (message) => lines.push(`warn ${message}`) });
  const plan: Account = account({ id: 'acc_codex', checkedAt: T0 });
  let stored = plan;
  let timer: { run: () => void; at: number } | undefined;
  const bus = new Bus((error) => { throw error; });
  const monitor = new AccountMonitor({ clock, bus,
    schedule: (run, delay) => { const scheduled = { run, at: clock.now() + delay }; timer = scheduled; return () => { if (timer === scheduled) timer = undefined; }; },
    accounts: { list: () => [stored], get: () => stored,
      check: async (_id, _background, details) => {
        const result = await engine.checkAccount(stored, { details });
        stored = { ...stored, state: result.state, checkedAt: clock.now(), ...(result.limits ? { limits: result.limits } : {}) };
        return stored;
      },
    },
  });
  const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve)); };
  monitor.start();
  await monitor.idle(); await settle();
  for (let at = clock.now(); at < T0 + 2 * HOUR; at = clock.now()) {
    const next = timer!;
    assert.ok(next.at - clock.now() <= QUIET_MS, 'the quiet cadence: about every 15 min');
    clock.advance(next.at - clock.now());
    timer = undefined; next.run();
    await monitor.idle(); await settle();
    assert.ok(stored.limits?.windows.length, 'usage stays visible while Autark is idle');
  }
  monitor.stop();
  assert.equal(calls.length, 9, 'the start-up reading and eight quiet ones: one short process each (before: a server kept alive, restarted every 10 min)');
  assert.ok(calls.every(({ child }) => child.stdin.writableEnded && child.exitCode === 0 && !child.killed), 'each ended by itself after its input closed');
  assert.deepEqual(listings, [], 'no process listing after a reading (before: one per idle stop)');
  assert.deepEqual(lines, [], 'no warning, no kill, no diagnostic line');
  await engine.dispose();
});
