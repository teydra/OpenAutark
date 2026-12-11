// 11.12.2026 (follow-up to cli-path-gone.test.ts): accounts.detect served its cached report, so an agent that called it to
// diagnose a broken account read a Claude Code or Codex program that was removed meanwhile as still installed. A read of the
// cache now asks the finder (the periodic account check's own lookup, which looks at the program's files) about each installed
// CLI of the report; one gone or moved → a new scan. A report whose programs are all there stays a cache read (no scan, no login round trip).
// Owns: these assertions only. Never: a real CLI (scripted processes and a map of what is installed).

import { test } from 'node:test';
import assert from 'node:assert/strict';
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
