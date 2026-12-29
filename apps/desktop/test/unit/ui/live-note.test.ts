// A line about running work never shows a raw tool name (visual pass, round 3, C5): a bare tool name an engine reports as its live
// note reads as what the agent does (lib/format.ts workNote); any other note stays as written; and several workers in one line
// (chat/live-text.ts liveStatus).
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { workNote } from '../../../src/ui/lib/format.ts';

test('workNote: bare tool names read as what the agent does', () => {
  assert.equal(workNote('bash'), 'running a command');
  assert.equal(workNote('  Bash '), 'running a command');
  assert.equal(workNote('shell.exec'), 'running a command');
  assert.equal(workNote('Browser show'), 'showing a page');
  assert.equal(workNote('browser.show'), 'showing a page');
  assert.equal(workNote('browser.navigate'), 'opening a page');
  assert.equal(workNote('browser.click'), 'using the browser');
  assert.equal(workNote('web_search'), 'searching the web');
  assert.equal(workNote('apply_patch'), 'editing files');
  assert.equal(workNote('read_file'), 'reading a file');
});

test('workNote: a note that already says what happens stays as written', () => {
  assert.equal(workNote('cutting intro'), 'cutting intro');
  assert.equal(workNote('Running npm test'), 'Running npm test');
  assert.equal(workNote('Searching the web “launch dates”'), 'Searching the web “launch dates”');
});

test('several workers in one line: two by name with what they do, the rest as a number; one alone only what it does', async () => {
  const { liveStatus } = await import('../../../src/ui/chat/live-text.ts');
  const names: Record<string, string> = { m: 'Manager', a: 'Ava', i: 'Mira', j: 'Jonas' };
  const nameOf = (id: string) => names[id];
  const three = [{ agentId: 'a', note: 'bash' }, { agentId: 'i', note: 'cutting intro' }, { agentId: 'j', note: '' }];
  assert.equal(liveStatus(undefined, [{ agentId: 'm', note: 'bash' }], nameOf), 'Manager: running a command');
  assert.equal(liveStatus(undefined, three, nameOf), 'Ava: running a command, Mira: cutting intro +1');
  assert.equal(liveStatus('a', [{ agentId: 'a', note: 'bash' }], nameOf), 'Running a command');
  assert.equal(liveStatus('a', [{ agentId: 'a', note: 'bash', step: 'Reading a.pdf' }], nameOf), 'Reading a.pdf', 'its step before its note');
  assert.equal(liveStatus(undefined, [], nameOf), '', 'nobody works: no line (no second source to fall back on)');
});
