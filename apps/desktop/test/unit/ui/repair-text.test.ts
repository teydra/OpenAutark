// Start notice wording (ui/repair/repair-text.ts, D2 20.12.2026): one title per start problem, no buttons to name – no
// Try again, restore, export or other version; a failed safety copy says the data was not changed; the keyring notice
// says why it is needed and that Autark opens by itself; a lost device key on Linux points back to KDE.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { problemText } from '../../../src/ui/repair/repair-text.ts';
import type { StartProblem } from '../../../src/shared/model/repair.ts';

const problem = (code: StartProblem['code'], extra: Partial<StartProblem> = {}): StartProblem => ({ code, version: '0.3.0', at: 1, ...extra });
const ALL = ['migration_failed', 'schema_newer', 'backup_failed', 'data_unreadable', 'device_key_unavailable', 'keyring_unavailable', 'keyring_locked', 'crash_loop'] as const;

test('no notice names a button that is gone', () => {
  for (const code of ALL) {
    const text = [problemText(problem(code)).title, ...problemText(problem(code), true).body].join(' ');
    assert.doesNotMatch(text, /Try again|Restore|Export|Other version|Start fresh|Keep my old data|More…/, code);
  }
});

test('the problems that wait on this PC have their own titles; the rest say nothing was deleted', () => {
  const titles = new Set((['backup_failed', 'device_key_unavailable', 'keyring_unavailable', 'keyring_locked', 'crash_loop'] as const).map((code) => problemText(problem(code)).title));
  assert.equal(titles.size, 5);
  assert.match(problemText(problem('backup_failed')).body.join(' '), /Your data was not changed.*Free some disk space/);
  assert.match(problemText(problem('crash_loop', { attempts: 3 })).body[0]!, /stopped 3 times in a row.*starts again by itself/);
  for (const code of ['migration_failed', 'schema_newer', 'data_unreadable'] as const) assert.match(problemText(problem(code)).body.join(' '), /Nothing was deleted/, code);
});

test('an unavailable password store says why it is needed, without assuming a password prompt', () => {
  const { title, body } = problemText(problem('keyring_unavailable', { detail: 'D-Bus could not reach Secret Service.' }));
  assert.equal(title, 'Autark can’t open your computer’s password store');
  assert.match(body[0]!, /saved logins and keys.*needs one to start/); // B9: one line says why a keyring is needed
  assert.doesNotMatch(body.join(' '), /D-Bus|Secret Service|password window/i);
});

test('a waiting password store points to the system window and says Autark opens on its own', () => {
  const { title, body } = problemText(problem('keyring_locked'), true);
  assert.equal(title, 'Autark is waiting for your password');
  assert.match(body.join(' '), /computer’s password window.*opens on its own/);
});

test('a lost device key on Linux points back to KDE; other systems never read it', () => {
  const lost = problem('device_key_unavailable');
  assert.equal(problemText(lost, true).body[1], 'Set up under KDE? Start Autark in KDE again.');
  assert.doesNotMatch(problemText(lost).body.join(' '), /KDE/);
});
