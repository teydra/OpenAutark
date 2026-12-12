// The "Recording interrupted" card's pure parts (src/ui/tasks/draft-model.ts, 12.12.2026, design B): which draft lines show, the
// preview, the counts, and what Continue / a send of the draft carries. The show-test itself is shared/model/tasks.ts isInterruptedDraft.
// Owns: these assertions. Never: renders (draft-card.test.ts) or calls (draft-actions.test.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DRAFT_IDLE_MS, type Task } from '../../../src/shared/model/tasks.ts';
import { draftChars, draftContinue, draftPieces, draftPreview, draftSendFields, interruptedDrafts } from '../../../src/ui/tasks/draft-model.ts';
import { draftTask, piece, NOW } from './draft-fixtures.ts';

test('a draft whose bubble closed shows; one idle for DRAFT_IDLE_MS shows; an open, fresh one and a normal line do not', () => {
  const closed = draftTask({ id: 'a', draft: { open: false } });
  const idle = draftTask({ id: 'b', draft: { open: true }, updatedAt: NOW - DRAFT_IDLE_MS });
  const live = draftTask({ id: 'd', draft: { open: true }, updatedAt: NOW - 1000 });
  const normal = draftTask({ id: 'e', status: 'open' } as Partial<Task>);
  assert.deepEqual(interruptedDrafts([closed, idle, live, normal], NOW).map((task) => task.id).sort(), ['a', 'b']);
  assert.equal(interruptedDrafts([live], NOW + DRAFT_IDLE_MS).length, 1, 'a bubble nobody writes to any more shows after the idle time');
});

test('the newest write is first', () => {
  const older = draftTask({ id: 'old', updatedAt: NOW - 9000 });
  const newer = draftTask({ id: 'new', updatedAt: NOW - 100 });
  assert.deepEqual(interruptedDrafts([older, newer], NOW).map((task) => task.id), ['new', 'old']);
});

test('the preview is the first lines in one line, the count is the whole text', () => {
  const long = draftTask({ notes: `Hello\n${'x'.repeat(2000)}` });
  assert.ok(draftPreview(long).startsWith('Hello · x'));
  assert.ok(draftPreview(long).length <= 281, 'cut, not whole');
  assert.equal(draftChars(long), '2,006 characters');
  assert.equal(draftChars(draftTask({ notes: 'a' })), '1 character');
  assert.equal(draftPreview(draftTask({ notes: '' })), '');
});

test('the audio pieces: saved, or n/m while the phone still sends the rest', () => {
  assert.equal(draftPieces(draftTask()), '');
  assert.equal(draftPieces(draftTask({ files: [piece(1)] })), '1 audio piece saved');
  assert.equal(draftPieces(draftTask({ files: [piece(1), piece(2), piece(3)] })), '3 audio pieces saved');
  assert.equal(draftPieces(draftTask({ files: [piece(1), piece(2)], draft: { pieces: 30 } })), '2/30 audio pieces on the PC');
  assert.equal(draftPieces(draftTask({ files: [piece(1), piece(2)], draft: { pieces: 2 } })), '2 audio pieces saved');
});

test('Continue carries the text, the pieces and the writer id; a row without one cannot continue', () => {
  const task = draftTask({ files: [piece(1), piece(2)], notes: 'Whole text' });
  assert.deepEqual(draftContinue(task), { id: 'task_draft0001', clientId: 'bub_1', text: 'Whole text', files: [piece(1), piece(2)] });
  assert.equal(draftContinue(draftTask({ draft: { clientId: '' } })), undefined);
});

test('a send of the draft uses its clientId and does not send its own pieces again', () => {
  const sent = draftSendFields({ id: 't', clientId: 'bub_1', pieces: [piece(1).fileId] }, [piece(1), piece(2)]);
  assert.deepEqual(sent, { clientId: 'bub_1', taskId: 't', files: [piece(2)] });
});
