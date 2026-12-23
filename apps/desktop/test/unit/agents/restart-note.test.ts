// agents/restart-note.ts: the one line a restarted turn reads (owner 29.11.2026: what went wrong, why it runs again) – every cause
// has its line, nothing secret ever gets in (no e-mail address, key, token or link), at most 200 characters, no "the PC" – and the
// wiring: a held split part (splits/holds.ts) names it for its next attempt.
// Owns: these assertions. Never: engines, accounts or timers.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RESTART_MAX, accountName, causeOf, isRestartNote, restartNote, type RestartCause } from '../../../src/runtime/agents/restart-note.ts';
import { SplitHolds } from '../../../src/runtime/splits/holds.ts';
import { stallError } from '../../../src/runtime/agents/stall-watch.ts';
import { CRASH_ERROR } from '../../../src/runtime/store/runs.ts';
import { PROGRAM_ENDED } from '../../../src/runtime/system/phone-programs.ts';

test('each cause gives its own line: what went wrong, then why it runs again', () => {
  assert.equal(restartNote({ cause: 'stall', engine: 'Codex', quietMs: 600_000, to: 'Claude Code (Main)' }),
    'My last turn stopped: Codex gave no output for 10 minutes. I continue on Claude Code (Main) with the same context.');
  assert.equal(restartNote({ cause: 'limit', at: '14:05' }), "My last turn hit the plan's limit at 14:05. I am running again after the limit reset.");
  assert.equal(restartNote({ cause: 'limit', at: '14:05', engine: 'Codex', to: 'Claude Code' }), "My last turn hit the plan's limit at 14:05. I continue on Claude Code with the same context.");
  assert.equal(restartNote({ cause: 'unavailable', engine: 'Claude Code', at: '09:12', detail: 'The connection was lost.' }),
    'My last turn stopped: Claude Code was not reachable at 09:12 (The connection was lost). I run again with the same context.');
  assert.equal(restartNote({ cause: 'unavailable' }), 'My last turn stopped: no model or account was reachable. I run again with the same context.');
  assert.equal(restartNote({ cause: 'timeout', engine: 'Codex' }), 'My last turn stopped: Codex timed out. I run again with the same context.');
  assert.equal(restartNote({ cause: 'switched_off', engine: 'Codex', to: 'Claude Code' }), 'My last turn stopped: Codex was switched off. I continue on Claude Code with the same context.');
  assert.equal(restartNote({ cause: 'session' }), 'My last turn stopped: its session could not continue. I run again with the same context.'); // CEO 19.12.2026: no "fresh session" for the agent to retell
  assert.equal(restartNote({ cause: 'restart', at: '08:00' }), 'My last turn was cut off at 08:00 (the app restarted). I check what it already did, then continue.');
  assert.equal(restartNote({ cause: 'ended', at: '08:00', engine: 'Claude Code' }), 'My last turn was cut off at 08:00: Android probably ended Claude Code (a phone allows few side by side). I check what it already did, then continue.');
  assert.equal(restartNote({ cause: 'cut', on: 'Export' }), 'My last turn on "Export" was cut off (a restart or a stop). I check what it already did, then continue.');
  assert.equal(restartNote({ cause: 'error', detail: 'Out of memory' }), 'My last turn stopped with an error: Out of memory. I run again with the same context.');
  assert.equal(restartNote({ cause: 'wait', part: true }), 'My last attempt on this part did not start: no account could run it (a usage limit or an outage). I start again now that an account can run it.');
  assert.equal(restartNote({ cause: 'restart', part: true }), 'My last attempt on this part was cut off (the app restarted). I do the part again; its reads and checks are safe to repeat.');
});

test('the cause is read from what is recorded: details, code, or a stored run\'s text', () => {
  const cases: Array<[Parameters<typeof causeOf>[0], RestartCause]> = [
    [stallError(600_000), 'stall'],
    [{ code: 'unavailable', message: 'The engine stopped responding.' }, 'stall'],
    [{ code: 'unavailable', message: 'x', details: { switchedOff: true } }, 'switched_off'],
    [{ code: 'internal', message: 'x', details: { rebase: true } }, 'session'],
    [{ code: 'rate_limited', message: 'x' }, 'limit'],
    ['You hit your usage limit', 'limit'],
    [{ code: 'timeout', message: 'x' }, 'timeout'],
    [{ code: 'unavailable', message: 'offline' }, 'unavailable'],
    [{ code: 'unavailable', message: 'x', details: { local: true, androidEnded: true } }, 'ended'],
    [PROGRAM_ENDED, 'ended'],
    [CRASH_ERROR, 'restart'],
    [{ code: 'internal', message: 'boom' }, 'error'],
    [undefined, 'error'],
  ];
  for (const [error, cause] of cases) assert.equal(causeOf(error), cause, JSON.stringify(error));
});

test('no secret, e-mail address, token or link ever appears; the line stays short and names no device', () => {
  const dirty = 'Request to https://api.example.com/v1?key=abc failed for mara@example.com with sk-ant-api03-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA and Bearer ghp_0123456789abcdefghijklmnopqrstuv0123 secret://vault/x '
    + 'x'.repeat(400);
  for (const cause of ['unavailable', 'timeout', 'cut', 'error'] as const) {
    const line = restartNote({ cause, engine: 'Claude Code (mara@example.com)', to: 'Codex (me@corp.test)', at: '14:05', detail: dirty, on: 'Mail to bob@example.org' });
    assert.ok(line.length <= RESTART_MAX, `${cause}: ${line.length} characters`);
    assert.doesNotMatch(line, /@|https?:|sk-ant|ghp_|secret:\/\/|[A-Za-z0-9_-]{24,}/, `${cause}: ${line}`);
    assert.doesNotMatch(line, /\bPC\b/);
    assert.ok(isRestartNote(line), line);
  }
  assert.ok(restartNote({ cause: 'error', detail: 'y '.repeat(500) }).length <= RESTART_MAX);
  assert.ok(restartNote({ cause: 'stall', engine: 'E'.repeat(300), to: 'T'.repeat(300), on: 'O'.repeat(300) }).length <= RESTART_MAX);
});

test('account names: the provider, with the person\'s own label – never an e-mail address', () => {
  assert.equal(accountName({ provider: 'codex', label: 'Codex' }), 'Codex');
  assert.equal(accountName({ provider: 'codex', label: 'Codex 2' }), 'Codex');
  assert.equal(accountName({ provider: 'claude', label: 'Main' }), 'Claude Code (Main)');
  assert.equal(accountName({ provider: 'claude', label: 'mara@example.com' }), 'Claude Code');
});

test('isRestartNote: only restart lines – a wake note written by someone else stays', () => {
  assert.equal(isRestartNote(restartNote({ cause: 'limit' })), true);
  assert.equal(isRestartNote('Send the invoice'), false);
  assert.equal(isRestartNote('My last turn went well, thanks.'), false);
});

test('a held split part reads its restart line for the next attempt; a part never held reads none', () => {
  let usable = false;
  const holds = new SplitHolds(() => usable);
  assert.equal(holds.note('split_a'), undefined);
  assert.equal(holds.hold('split_a', 'ag_tom'), true);
  assert.equal(holds.note('split_a'), restartNote({ cause: 'wait', part: true }));
  assert.match(holds.note('split_a')!, /no account could run it \(a usage limit or an outage\)\. I start again now that an account can run it\.$/);
  holds.clear('split_a');
  assert.equal(holds.note('split_a'), undefined);
  usable = true;
  assert.equal(holds.hold('split_b', 'ag_tom'), false, 'an account can run it: no hold, its end counts as usual');
  assert.equal(holds.note('split_b'), undefined);
});
