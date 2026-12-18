// R78 E+F: a sorted list is not "no change", and a changed word past the clip is not hidden.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { changeList } from '../../../src/shared/text/change-list.ts';

const url = 'https://example.test/';
// As the drivers answer: a whole snapshot follows its reason.
const changes = (before: string, after: string) => {
  const list = changeList({ lines: before.split('\n'), url, title: 'Orders' }, { lines: after.split('\n'), url, title: 'Orders' });
  return list.full ? { ...list, text: `${list.text}\n${after}` } : list;
};

test('E: the same lines in another order show the new order', () => {
  const list = '- link "First" [ref=e1]\n- link "Second" [ref=e2]';
  const flipped = list.split('\n').reverse().join('\n');
  const result = changes(list, flipped);
  assert.equal(result.full, true);
  assert.ok(!result.text.includes('No change'));
  assert.ok(result.text.includes(flipped));
  assert.equal(changes(list, list).text, 'No change in the page since my last snapshot of this tab.', 'identical lines stay no change');
});

test('F: a change past the clip sends the new content', () => {
  const prefix = `- text: ${'Order details '.repeat(18)}`;
  const result = changes(`${prefix}Pending`, `${prefix}Shipped`);
  assert.equal(result.added, 1);
  assert.ok(result.text.includes('Shipped'));
  const ordinary = changes('- a "1"\n- b "2"\n- c "3"', '- a "1"\n- b "2"\n- c "3"\n- text: OK');
  assert.equal(ordinary.full, false, 'ordinary additions stay a compact list');
  assert.match(ordinary.text, /^\+ text: OK$/m);
});
