// 11.12.2026 (follow-up to cli-path-gone.test.ts): accounts.detect served its cached report, so an agent that called it to
// diagnose a broken account read a Claude Code or Codex program that was removed meanwhile as still installed. A read of the
// cache now asks the finder (the periodic account check's own lookup, which looks at the program's files) about each installed
// CLI of the report; one gone, moved or newly installed → a new scan. A report whose programs are all there stays a cache read (no scan, no login round trip).
// Owns: these assertions only. Never: a real CLI (scripted processes and a map of what is installed).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ExecutableFinder } from '../../../src/runtime/accounts/executables.ts';
import { fakeFinder } from '../engines/fakes.ts';
import { harness } from './harness.ts';

test('accounts.detect: a program removed after the last scan shows as not installed, without a forced scan', async () => {
  const h = harness();
  const first = await h.service.detect();
  assert.equal(first.clis.find((cli) => cli.provider === 'claude')?.path, '/bin/claude');

  h.clock.advance(1_000);
  h.clis.claude = null; // removed while the app runs
  const again = await h.service.detect();
  assert.equal(again.clis.find((cli) => cli.provider === 'claude')?.path, undefined, 'not installed any more');
  assert.equal(again.clis.find((cli) => cli.provider === 'codex')?.path, '/bin/codex', 'the others are still there');
  assert.notEqual(again.checkedAt, first.checkedAt, 'a new scan, not the old report');
});

test('accounts.detect: programs that are all still there come from the cache – no scan, no process started', async () => {
  const h = harness();
  const first = await h.service.detect();
  const processes = h.calls.length;
  h.clock.advance(60_000);
  const again = await h.service.detect();
  assert.equal(again.checkedAt, first.checkedAt);
  assert.equal(h.calls.length, processes, 'no login round trip');
});

test('accounts.detect: a program that moved to another path shows at the new path', async () => {
  const h = harness();
  const first = await h.service.detect();
  h.clock.advance(1_000);
  h.clis.claude = '/opt/claude'; // reinstalled somewhere else
  const again = await h.service.detect();
  assert.equal(again.clis.find((cli) => cli.provider === 'claude')?.path, '/opt/claude');
  assert.notEqual(again.checkedAt, first.checkedAt, 'a new scan');
});

test('accounts.detect: a program installed after a scan that found none is found, and the detect after that is a cache read', async () => {
  const h = harness({ clis: { claude: null } });
  const first = await h.service.detect();
  assert.equal(first.clis.find((cli) => cli.provider === 'claude')?.path, undefined);

  h.clock.advance(1_000);
  h.clis.claude = '/bin/claude'; // installed while the app runs
  const found = await h.service.detect();
  assert.equal(found.clis.find((cli) => cli.provider === 'claude')?.path, '/bin/claude');
  assert.notEqual(found.checkedAt, first.checkedAt, 'a new scan');

  h.clock.advance(1_000);
  const processes = h.calls.length;
  const next = await h.service.detect();
  assert.equal(next.checkedAt, found.checkedAt, 'right after a rescan the report is current: no second scan');
  assert.equal(h.calls.length, processes, 'no login round trip');
});

test('accounts.detect: no second scan right after the scan that saw a program go', async () => {
  const h = harness();
  await h.service.detect();
  h.clock.advance(1_000);
  h.clis.claude = null;
  const rescan = await h.service.detect();
  h.clock.advance(1_000);
  const processes = h.calls.length;
  const next = await h.service.detect();
  assert.equal(next.checkedAt, rescan.checkedAt);
  assert.equal(h.calls.length, processes);
});

test('accounts.detect: a finder that throws keeps the cached report – no scan, no rejected call', async () => {
  const real = fakeFinder({ codex: '/bin/codex', claude: '/bin/claude' });
  let broken = false;
  const finder = { ...real, find: async (id: Parameters<ExecutableFinder['find']>[0]) => { if (broken) throw new Error('finder failed'); return real.find(id); } } as unknown as ExecutableFinder;
  const h = harness({ finder });
  const first = await h.service.detect();
  h.clock.advance(1_000);
  broken = true;
  const again = await h.service.detect();
  assert.equal(again.checkedAt, first.checkedAt, 'the cache, not a scan');
  assert.equal(again.clis.find((cli) => cli.provider === 'claude')?.path, '/bin/claude', 'not shown as gone');
});
