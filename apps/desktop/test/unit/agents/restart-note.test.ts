// agents/restart-note.ts: the one line a restarted turn reads (owner 29.11.2026: what went wrong, why it runs again) – every cause
// has its line, nothing secret ever gets in (no e-mail address, key, token or link), at most 200 characters, no "the PC" – and the
// wiring: a held split part (splits/holds.ts) names it for its next attempt.
// Owns: these assertions. Never: engines, accounts or timers.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RESTART_MAX, causeOf, isRestartNote, restartNote, type RestartCause } from '../../../src/runtime/agents/restart-note.ts';
import { stallError } from '../../../src/runtime/agents/stall-watch.ts';
import { CRASH_ERROR } from '../../../src/runtime/store/runs.ts';
import { PROGRAM_ENDED } from '../../../src/runtime/system/phone-programs.ts';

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
