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

test('older notes: a heading, a greeting or the title once more is no overview – the first real paragraph is', () => {
  assert.equal(of('## Logo\n\nHi Stanislaus,\n\nWhich logo goes on the new website?\n\nThe sign maker prints on Friday.'), 'The sign maker prints on Friday.');
});

test('an agent\'s wait stands without the reader\'s own name before it; any other word before a colon stays', () => {
  assert.equal(waitText('Anna: try one call on your phone', 'Anna Berg'), 'Try one call on your phone');
  assert.equal(waitText('Anna Berg: **which** price?', 'Anna Berg'), 'Which price?');
  assert.equal(waitText('the price: 20 or 30?', 'Anna Berg'), 'The price: 20 or 30?');
  assert.equal(waitText('Stuck after 3 reminders', 'Anna Berg'), 'Stuck after 3 reminders');
  assert.equal(waitText('', 'Anna Berg'), '');
});

test('a long first paragraph ends at a sentence, else at a word; nothing said gives nothing', () => {
  const sentence = `${'The printer needs the file soon. '.repeat(5)}`.trim();
  const cut = of(`${sentence} ${'And here is much more about it '.repeat(6)}`);
  assert.ok(cut.length <= 200 && cut.endsWith('soon.'), cut);
  const words = of('word '.repeat(90));
  assert.ok(words.length <= 201 && words.endsWith('word…'), words);
  assert.equal(of(''), '');
  assert.equal(of('Which logo goes on the new website?'), '');
});
