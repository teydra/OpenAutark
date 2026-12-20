// The per-run queue of app notes (agents/app-notes.ts, CEO 19.12.2026: an app notice never reaches the model as a person's line).
import assert from 'node:assert/strict';
import test from 'node:test';
import { addAppNote, closeAppNotes, openAppNotes, takeAppNotes, withAppNotes } from '../../../src/runtime/agents/app-notes.ts';

test('a note waits for an open attempt only, comes once before the next tool output and then leaves the queue', () => {
  assert.equal(addAppNote('run_notes_a', 'RAM is low.'), false, 'no attempt runs: refused');
  openAppNotes('run_notes_a');
  try {
    assert.equal(addAppNote('run_notes_a', 'RAM is low.'), true);
    assert.equal(addAppNote('run_notes_a', 'RAM is low.'), true, 'the same text is accepted');
    const taken: string[] = [];
    const out = withAppNotes('run_notes_a', { content: [{ type: 'text', text: 'ok' }] }, (text) => taken.push(text));
    assert.deepEqual(out.content, [{ type: 'text', text: 'RAM is low.' }, { type: 'text', text: 'ok' }], 'once, as a text of its own before the output');
    assert.deepEqual(taken, ['RAM is low.']);
    assert.deepEqual(takeAppNotes('run_notes_a'), []);
  } finally { closeAppNotes('run_notes_a'); }
  assert.equal(addAppNote('run_notes_a', 'later'), false, 'a closed attempt refuses');
});

test('a note never taken runs the fallback of every sender of that text when the attempt ends', () => {
  const lost: string[] = [];
  openAppNotes('run_notes_b');
  addAppNote('run_notes_b', 'A block did not go out.', () => lost.push('first'));
  addAppNote('run_notes_b', 'A block did not go out.', () => lost.push('second'));
  addAppNote('run_notes_b', 'Another note.', () => { throw new Error('a failing fallback'); });
  closeAppNotes('run_notes_b');
  assert.deepEqual(lost, ['first', 'second']);
});
