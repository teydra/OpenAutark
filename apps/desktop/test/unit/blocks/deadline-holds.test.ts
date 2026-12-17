// Round 60 C+D: a deadline answers by itself only when nothing about it is unclear. An irreversible flag that is written but
// unreadable never permits the automatic answer, and a single choice with two recommended options has no automatic answer in
// either order. Owns: these assertions only. Never: timers, storage or engines.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deadlineAnswer } from '../../../src/shared/blocks/catalog.ts';
import { validateBlock } from '../../../src/shared/blocks/validate.ts';
import { prepareWidget } from '../../../src/runtime/tasks/timers.ts';

const pick = (options: unknown[], extra: Record<string, unknown> = {}) => ({ type: 'choice', question: 'Which one?', options, deadline: 'PT2H', ...extra });
const armed = (raw: Record<string, unknown>) => {
  try { return deadlineAnswer(prepareWidget(raw as never, 0, 'ag_test', 'UTC').widget); } catch { return undefined; }
};

test('C: an irreversible flag that cannot be read never lets the deadline answer', () => {
  const options = [{ label: 'Publish', recommended: true }, 'Wait'];
  for (const flag of ['yes!', 'maybe', {}, [true]]) assert.equal(armed(pick(options, { irreversible: flag })), undefined, JSON.stringify(flag));
  assert.equal(validateBlock(pick(options, { irreversible: 'yes!' })).ok, false);
  for (const flag of [true, 'yes', 'ja', 1]) assert.equal(armed(pick(options, { irreversible: flag })), undefined, `${flag} blocks`);
});

test('C: a readable false flag or none still lets a reversible deadline answer', () => {
  const options = [{ label: 'Draft', value: 'd', recommended: true }, 'Wait'];
  for (const extra of [{}, { irreversible: false }, { irreversible: 'no' }]) assert.deepEqual(armed(pick(options, extra)), { choice: 'd' }, JSON.stringify(extra));
  assert.equal(validateBlock({ type: 'choice', question: 'Which one?', options, irreversible: 'yes!' }).ok, true, 'without a deadline the ask is still welcome');
});

test('D: two recommended options on a single choice give no automatic answer, whatever the order', () => {
  const both = (...labels: string[]) => pick(labels.map(label => ({ label, recommended: true })));
  assert.equal(armed(both('Go', 'Stop')), undefined);
  assert.equal(armed(both('Stop', 'Go')), undefined);
  assert.equal(validateBlock(both('Go', 'Stop')).ok, false);
  assert.equal(armed(pick([{ label: 'Go' }, { label: 'Stop', recommended: true }], { default: 'Go' })), undefined, 'a named default counts as one more');
});

test('D: a stored single choice with two recommended options is never answered', () => {
  const stored = { type: 'choice', deadline: '2026-12-17T10:00:00Z', options: [{ value: 'Go', recommended: true }, { value: 'Stop', recommended: true }] };
  assert.equal(deadlineAnswer(stored), undefined);
  assert.deepEqual(deadlineAnswer({ ...stored, options: [stored.options[1]] }), { choice: 'Stop' });
});

test('D: one recommended option and a multi choice with several still answer', () => {
  assert.deepEqual(armed(pick([{ label: 'Go', recommended: true }, 'Stop'])), { choice: 'Go' });
  assert.deepEqual(armed(pick([{ label: 'Go', recommended: true }, 'Stop'], { default: 'Go' })), { choice: 'Go' });
  assert.deepEqual(armed(pick([{ label: 'A', recommended: true }, { label: 'B', recommended: true }, 'C'], { multi: true })), { choices: ['A', 'B'] });
});
