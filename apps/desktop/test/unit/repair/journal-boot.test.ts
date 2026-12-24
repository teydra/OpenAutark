// Start guard (repair/journal.ts, repair/boot.ts): an upgrade failure shows the repair screen in
// the same start; other failures and hard crashes count, the start after MAX_ATTEMPTS of them
// shows it (crash_loop); a stable runtime or a clean stop resets the count; the pinned problem
// stays across restarts until Retry (clearRepair) or another app version; errors are one
// redacted line.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { UpgradeError } from '../../../src/runtime/db/upgrade.ts';
import { BackupNotOpened } from '../../../src/runtime/portability/new-company.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { guardedBoot } from '../../../src/runtime/repair/boot.ts';
import { BootJournal, MAX_ATTEMPTS, STABLE_MS } from '../../../src/runtime/repair/journal.ts';

function journalIn(t: { after(fn: () => void): void }): BootJournal {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'wf-journal-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  let now = 0;
  return new BootJournal({ dataDir: dir, now: () => ++now });
}

test('hard crashes before the runtime is stable count; the start after three shows the crash loop', (t) => {
  const journal = journalIn(t);
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    assert.deepEqual(journal.begin('1.0.0'), { attempt });
    if (attempt === 2) journal.up(); // ready, but died before STABLE_MS
  }
  const { problem } = journal.begin('1.0.0');
  assert.equal(problem?.code, 'crash_loop');
  assert.equal(problem?.attempts, MAX_ATTEMPTS);
  assert.equal(journal.begin('1.0.0').problem?.code, 'crash_loop', 'pinned across restarts');
  journal.stopped();
  assert.equal(journal.begin('1.0.0').problem?.code, 'crash_loop', 'a clean stop of the repair runtime keeps it');
  journal.clearRepair();
  assert.deepEqual(journal.begin('1.0.0'), { attempt: 1 }, 'Retry: the next start runs normally');
});

test('a stable runtime and a clean stop reset the count; another version starts fresh', (t) => {
  const journal = journalIn(t);
  journal.begin('1.0.0');
  journal.begin('1.0.0');
  journal.up();
  journal.stable();
  assert.deepEqual(journal.begin('1.0.0'), { attempt: 1 });
  journal.up();
  journal.stopped();
  assert.deepEqual(journal.begin('1.0.0'), { attempt: 1 });
  journal.begin('1.0.0');
  journal.begin('1.0.0');
  assert.deepEqual(journal.begin('1.0.1'), { attempt: 1 }, 'an update starts counting again');
  journal.failed(new UpgradeError('migration_failed', 'x'), '1.0.1');
  assert.deepEqual(journal.begin('1.0.2'), { attempt: 1 }, 'a newer version is tried even after a pinned problem');
});

test('failed(): an upgrade problem pins at once with the schemas; other errors only on the last attempt, redacted', (t) => {
  const journal = journalIn(t);
  journal.begin('2.0.0');
  assert.equal(journal.failed(new Error('listen EADDRINUSE token=abcdef1234567890 at C:\\Users\\anna\\x'), '2.0.0'), undefined);
  assert.equal(journal.read()?.lastError, 'listen EADDRINUSE token=[redacted] at C:\\Users\\[user]\\x');
  journal.begin('2.0.0');
  journal.begin('2.0.0');
  const loop = journal.failed(new Error('boom\nstack line'), '2.0.0');
  assert.deepEqual({ code: loop?.code, attempts: loop?.attempts, detail: loop?.detail }, { code: 'crash_loop', attempts: 3, detail: 'boom' });

  const other = journalIn(t);
  other.begin('2.0.0');
  const error = new UpgradeError('schema_newer', 'newer data', { dataSchema: 99 });
  const problem = other.failed(error, '2.0.0');
  assert.deepEqual({ code: problem?.code, dataSchema: problem?.dataSchema, appSchema: problem?.appSchema, detail: problem?.detail }, { code: 'schema_newer', dataSchema: 99, appSchema: error.appSchema, detail: 'newer data' });
  assert.equal(other.begin('2.0.0').problem?.code, 'schema_newer');
});

test('a backup that did not open as a new company: the start notice comes at once, and the next app start tries again', async (t) => {
  const journal = journalIn(t);
  const start = async () => { throw new BackupNotOpened(new WorkforceError('bad_request', 'The database in this backup is damaged.')); };
  const boot = await guardedBoot({ journal, version: '3.0.0', start, repair: (problem) => `repair:${problem.code}`, later: () => undefined });
  assert.equal(boot.kind === 'repair' && boot.repair, 'repair:backup_not_opened');
  assert.equal(boot.kind === 'repair' && boot.problem.detail, 'The database in this backup is damaged.');
  journal.clearRepair(); // what the repair runtime does when it opens (repair/service.ts)
  assert.deepEqual(journal.begin('3.0.0'), { attempt: 1 });
});

test('guardedBoot: runtime → up + one stable timer; upgrade error → repair in this process; other error → rethrown, repair at the next start', async (t) => {
  const journal = journalIn(t);
  const timers: number[] = [];
  const later = (fn: () => void, ms: number) => { timers.push(ms); fn(); };
  const ok = await guardedBoot({ journal, version: '3.0.0', start: async () => 'runtime', repair: () => 'repair', later });
  assert.deepEqual(ok, { kind: 'runtime', runtime: 'runtime' });
  assert.deepEqual(timers, [STABLE_MS]);
  assert.equal(journal.read()?.phase, 'stable');

  const failing = await guardedBoot({ journal, version: '3.0.0', start: async () => { throw new UpgradeError('migration_failed', 'schema 40 failed', { dataSchema: 40 }); }, repair: (problem) => `repair:${problem.code}`, later });
  assert.equal(failing.kind, 'repair');
  assert.equal(failing.kind === 'repair' && failing.repair, 'repair:migration_failed');

  const fresh = journalIn(t);
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    await assert.rejects(guardedBoot({ journal: fresh, version: '3.0.0', start: async () => { throw new Error('port busy'); }, repair: () => 'repair', later }), /port busy/);
  }
  const next = await guardedBoot({ journal: fresh, version: '3.0.0', start: async () => 'never', repair: (problem) => problem, later });
  assert.equal(next.kind, 'repair', 'the start after three failures shows the repair screen');
  assert.equal(next.kind === 'repair' && next.problem.detail, 'port busy');
});

test('an unavailable Linux keyring shows setup without opening data or marking a crash, and is checked again', async (t) => {
  const journal = journalIn(t);
  const db = path.join(path.dirname(journal.file), 'workforce.db');
  writeFileSync(db, 'sentinel: never opened');
  let keyring = false;
  let starts = 0;
  let stableTimers = 0;
  const deps = {
    journal, version: '3.0.0',
    keyring: { check: async () => keyring ? { available: true as const } : { available: false as const, reason: 'No system keyring is available.' }, answered: () => assert.fail('it answered at once') },
    start: async () => { starts++; return 'full'; },
    repair: (problem: { code: string; detail?: string }) => `${problem.code}: ${problem.detail}`,
    later: () => { stableTimers++; },
  };
  for (let i = 0; i < MAX_ATTEMPTS + 1; i++) {
    const outcome = await guardedBoot(deps);
    assert.equal(outcome.kind, 'repair');
    assert.equal(outcome.kind === 'repair' && outcome.problem.code, 'keyring_unavailable');
    assert.equal(outcome.kind === 'repair' && outcome.repair, 'keyring_unavailable: No system keyring is available.', 'the screen gets the line');
  }
  assert.equal(starts, 0);
  assert.equal(stableTimers, 0);
  assert.equal(journal.read(), undefined);
  assert.equal(readFileSync(db, 'utf8'), 'sentinel: never opened');
  keyring = true;
  assert.deepEqual(await guardedBoot(deps), { kind: 'runtime', runtime: 'full' });
  assert.equal(starts, 1);
  assert.equal(stableTimers, 1);
});
// 3.1.128: a locked login keyring (Linux Mint, after a reboot) ended the runtime every 45 s with "The app did not answer
// (storage.ready)" and nothing named the keyring.
test('a keyring that keeps the start waiting shows why and never ends the process; it starts again once answered', async (t) => {
  const journal = journalIn(t);
  let answer!: () => void;
  const unlocked = new Promise<{ available: true }>((resolve) => { answer = () => resolve({ available: true }); });
  const deadlines: Array<number | undefined> = [];
  let again = 0;
  const outcome = await guardedBoot({ journal, version: '3.0.0',
    keyring: {
      check: (deadlineMs?: number) => {
        deadlines.push(deadlineMs);
        return deadlineMs === 0 ? unlocked : Promise.reject(new WorkforceError('timeout', 'The app did not answer (storage.ready).'));
      },
      answered: () => { again++; },
    },
    start: async () => assert.fail('no data is opened while the keyring waits'),
    repair: (problem) => problem.code,
  });
  assert.equal(outcome.kind === 'repair' && outcome.repair, 'keyring_locked');
  assert.deepEqual(deadlines, [undefined, 0], 'the second ask waits however long the person takes');
  assert.equal(journal.read(), undefined, 'not a crash');
  assert.equal(again, 0);
  answer();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(again, 1);
});
test('an essential device key failure shows its own repair state on the first attempt', async (t) => {
  const journal = journalIn(t);
  const { DeviceKeyUnavailable } = await import('../../../src/runtime/devices/identity.ts');
  const result = await guardedBoot({ journal, version: '1.0.0',
    start: async () => { throw new DeviceKeyUnavailable(); },
    repair: (problem) => problem,
  });
  assert.equal(result.kind, 'repair');
  assert.equal(journal.problem('1.0.0')?.code, 'device_key_unavailable');
  assert.equal(journal.read()?.attempts, 1);
});
