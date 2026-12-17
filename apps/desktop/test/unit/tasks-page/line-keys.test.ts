// Round 56 E + F, the page's side: what the input line previews (timesOf – the phrases per task line, offsets in the whole
// text, a key each), what × and a click turn into (drop, pick) and what sendLine sends to tasks.addLine, ending in the
// to-dos the shared rule makes of that choice.
// Owns: these assertions only. Never: the phrase finder (text/when.test.ts) or a real runtime (rpc.call is a fake).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as rule from '../../../src/shared/model/task-line.ts';
import { rpc } from '../../../src/ui/lib/rpc.ts';

const sent: Array<Record<string, unknown>> = [];
(rpc as unknown as { call: unknown }).call = async (_method: string, params: Record<string, unknown>) => { sent.push(params); return { tasks: [], failed: [] }; };
const { sendLine } = await import('../../../src/ui/tasks/page-actions.ts');

const NOW = Date.parse('2026-12-17T09:00Z');
const ZONE = 'Europe/Vienna';
const todosOf = (text: string, choice: rule.PhraseChoice) =>
  rule.lineTodosOf(text, NOW, ZONE, choice).map((todo) => [todo.title, todo.at === undefined ? null : new Date(todo.at).toISOString()]);

test('E: the preview gives repeated phrases their own keys; the second button picks the second line', async () => {
  const text = 'Call 9 Uhr\nShop 9 Uhr';
  const phrases = rule.timesOf(text, NOW, ZONE);
  assert.deepEqual(phrases.map((p) => [p.start, p.text, p.key]), [[5, '9 Uhr', '9 uhr'], [16, '9 Uhr', '9 uhr#2']]);
  const choice = rule.pick(rule.NO_CHOICE, phrases[1]);
  assert.equal(choice.picked, '9 uhr#2');
  assert.deepEqual(todosOf(text, choice), [['Call 9 Uhr', null], ['Shop', '2026-12-18T08:00:00.000Z']]);
  assert.deepEqual(todosOf(text, rule.pick(rule.NO_CHOICE, phrases[0])), [['Call', '2026-12-18T08:00:00.000Z'], ['Shop 9 Uhr', null]], 'the first keeps its plain key');
  sent.length = 0;
  await sendLine(text, choice);
  assert.equal(sent[0].picked, '9 uhr#2', 'the picked key goes to tasks.addLine as it is');
  const dropped = rule.drop(rule.NO_CHOICE, phrases[1]);
  assert.deepEqual(dropped.dropped, new Set(['9 uhr#2']), '× on the second drops the second only');
  assert.deepEqual(todosOf(text, dropped), [['Call 9 Uhr', null], ['Shop 9 Uhr', null]]);
});

test('F: the preview finds "tomorrow" and "10 Uhr" in their own lines, offsets in the whole text, LF and CRLF', () => {
  for (const eol of ['\n', '\r\n']) {
    const text = `Report tomorrow${eol}10 Uhr Einkauf`;
    const phrases = rule.timesOf(text, NOW, ZONE);
    assert.deepEqual(phrases.map((p) => [p.start, p.end, p.text, p.key]), [[7, 15, 'tomorrow', 'tomorrow'], [15 + eol.length, 21 + eol.length, '10 Uhr', '10 uhr']]);
    assert.deepEqual(todosOf(text, rule.pick(rule.NO_CHOICE, phrases[1])), [['Report tomorrow', null], ['Einkauf', '2026-12-18T09:00:00.000Z']]);
    assert.deepEqual(todosOf(text, rule.pick(rule.NO_CHOICE, phrases[0])), [['Report', '2026-12-17T23:00:00.000Z'], ['10 Uhr Einkauf', null]]);
  }
});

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
