// What Windows said about a program to start (src/runtime/computer/moon-open.ts), with a pretend PowerShell.
// Owns: that "no such program" is only said when Windows said it. Never: the real script (test/native/computer/windows-open.test.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { programNames, startProgram, type OpenDeps } from '../../../src/runtime/computer/moon-open.ts';

/** `line` undefined: nothing comes until the process is ended. */
function pc(line?: string): OpenDeps {
  const spawn = () => {
    const stdout = new EventEmitter();
    let end = (_code: null): void => {};
    const exited = new Promise<null>((done) => { end = done; });
    if (line !== undefined) setImmediate(() => { stdout.emit('data', Buffer.from(line)); end(null); });
    return { child: { stdout }, exited, release: async () => { end(null); } };
  };
  return { platform: 'win32', script: 'windows-open.ps1', supervisor: { spawn } as unknown as OpenDeps['supervisor'] };
}

test('a program is missing only when Windows said so', async () => {
  assert.equal(await startProgram(pc('{"opened":true}'), 'Word'), true);
  assert.equal(await startProgram(pc('{"opened":false}'), 'Word'), false);
  await assert.rejects(startProgram(pc('{"opened":false,"message":"Access is denied"}'), 'Word'), /Access is denied/);
});

test('no answer in time is said as that, for a start and for the list', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const ask of [() => startProgram(pc(), 'Word'), () => programNames(pc())]) {
    const asked = assert.rejects(ask(), { code: 'timeout', message: /did not answer/ });
    t.mock.timers.tick(15_000);
    await asked;
  }
});

test('a stopped job hears that it was stopped', async () => {
  const stop = new AbortController();
  const asked = startProgram(pc(), 'Word', stop.signal);
  stop.abort();
  await assert.rejects(asked, { name: 'AbortError' });
});