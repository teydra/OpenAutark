// Round 56 E + F, the page's side: what the input line previews (timesOf – the phrases per task line, offsets in the whole
// text, a key each), what × and a click turn into (drop, pick) and what postLine sends to tasks.addLine, ending in the
// to-dos the shared rule makes of that choice.
// Owns: these assertions only. Never: the phrase finder (text/when.test.ts) or a real runtime (rpc.call is a fake).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as rule from '../../../src/shared/model/task-line.ts';
import { rpc } from '../../../src/ui/lib/rpc.ts';

const sent: Array<Record<string, unknown>> = [];
(rpc as unknown as { call: unknown }).call = async (_method: string, params: Record<string, unknown>) => { sent.push(params); return { tasks: [], failed: [] }; };
const { postLine } = await import('../../../src/ui/tasks/page-actions.ts');

const NOW = Date.parse('2026-12-17T09:00Z');
const ZONE = 'Europe/Vienna';
const todosOf = (text: string, choice: rule.PhraseChoice) =>
  rule.lineTodosOf(text, NOW, ZONE, choice).map((todo) => [todo.title, todo.at === undefined ? null : new Date(todo.at).toISOString()]);

test('J: a pick or × follows its line when lines are inserted or deleted above it, and stays when unrelated words change', () => {
  const edit = (before: string, after: string, choice: rule.PhraseChoice) => rule.choiceAfterEdit(before, after, choice, NOW, ZONE);
  const second = (text: string) => rule.pick(rule.NO_CHOICE, rule.timesOf(text, NOW, ZONE)[1]!);
  const timedTitles = (text: string, choice: rule.PhraseChoice) => rule.lineTodosOf(text, NOW, ZONE, choice).filter((t) => t.at !== undefined).map((t) => t.title);
  const two = 'Call 9 Uhr\nShop 9 Uhr';
  const three = 'Pay 9 Uhr\nCall 9 Uhr\nShop 9 Uhr';
  const inserted = edit(two, three, second(two));
  assert.equal(inserted.picked, '9 uhr#3', 'Shop is the third "9 uhr" now');
  assert.deepEqual(timedTitles(three, inserted), ['Shop']);
  const deleted = edit(three, two, rule.pick(rule.NO_CHOICE, rule.timesOf(three, NOW, ZONE)[2]!));
  assert.equal(deleted.picked, '9 uhr#2', 'an earlier duplicate left');
  assert.deepEqual(timedTitles(two, deleted), ['Shop']);
  const unrelated = edit(two, 'Call Anna 9 Uhr\nShop 9 Uhr', second(two));
  assert.equal(unrelated.picked, '9 uhr#2', 'words changed in another line');
  const typed = edit(two, 'Call 9 Uhr\nShop now 9 Uhr', second(two));
  assert.equal(typed.picked, '9 uhr#2', 'words changed in its own line: the key is the same');
  const crossed = rule.drop(rule.NO_CHOICE, rule.timesOf(two, NOW, ZONE)[1]!);
  assert.deepEqual(edit(two, three, crossed).dropped, new Set(['9 uhr#3']), '× follows its line too');
  assert.equal(edit(two, two, second(two)).picked, '9 uhr#2');
  assert.equal(edit(two, '', second(two)).picked, '9 uhr#2', 'nothing left to follow: unchanged');
});
