// The chat's live texts as data (chat/live-text.ts modelLine, doingText): a live run's "model · effort" comes from the
// running run's live values, before that from the message's meta, never invented; what it does reads the same
// everywhere – its step before its note, a bare tool name as what the agent does, a context fold's as "Folding its
// context". Plus the wiring the window relies on: the work stands in one place, the piece above the composer (WorkView.tsx) with
// steps, Stop and task; the header says who the chat is with and draws none of it a second time (29.12.2026).
// Owns: these assertions only. Never: renders or reads the store.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { EFFORT_LABEL, FOLD_TEXT, doingOf, doingText, modelLine } from '../../../src/ui/chat/live-text.ts';

test('doingText: the one text for what a running run does – its step before its note, in words, upper case first, else "Working"', () => {
  assert.equal(doingText({ note: 'bash' }), 'Running a command');
  assert.equal(doingText({ note: 'waiting for approval' }), 'Waiting for approval');
  assert.equal(doingText({ note: 'cutting intro' }), 'Cutting intro');
  assert.equal(doingText({ note: 'bash', step: 'Reading a.pdf' }), 'Reading a.pdf', 'its step before its note');
  assert.equal(doingText({ note: '' }), 'Working');
  assert.equal(doingText({ note: '   ' }), 'Working');
  assert.equal(doingText({}), 'Working');
});

const source = (file: string, dir = 'chat') => readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src/ui', dir, file), 'utf8');
