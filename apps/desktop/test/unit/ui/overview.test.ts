// The overview under a to-do's title in the Tasks list (ui/tasks/overview.ts, 22.12.2026, 2.1.103): the notes' first
// paragraph, the rest only in the chat – and what a to-do shows whose notes were written before that order, or not at all.
// Owns: these assertions only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { overviewOf, waitText } from '../../../src/ui/tasks/overview.ts';

const of = (notes: string, title = 'Which logo goes on the new website?') => overviewOf({ title, notes });

test('the first paragraph is the overview; what follows the blank line stands only in the chat', () => {
  assert.equal(of('The website goes online on Monday and needs **one** logo.\n\nI drew both from your old sign.\n\n- A: round\n- B: square'),
    'The website goes online on Monday and needs one logo.');
  assert.equal(of('Two lines\nof one paragraph.\r\n\r\nMore.'), 'Two lines of one paragraph.', 'also with Windows line ends');
});
