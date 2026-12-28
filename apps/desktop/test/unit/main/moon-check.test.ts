// The permission for one final press, checked field by field before it reaches a tab.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkMoon } from '../../../src/main/side-driver/moon-check.ts';

const permit = { button: 'Send', to: 'ben@example.com', toField: 'To', fields: [{ name: 'Message', text: 'Hi' }, { text: 'on' }] };
const step = (more: Record<string, unknown>) => checkMoon({ job: 'j1', call: { op: 'do', seen: 1, step: { do: 'press', n: 102, ...more } } });

test('a permission arrives whole with its press, and nothing else comes along', () => {
  const { call } = step({ permit: { ...permit, more: 1, fields: [{ ...permit.fields[0], more: 1 }, permit.fields[1]] } });
  assert.ok(call.op === 'do');
  assert.deepEqual(call.step.permit, permit);
  const also = ['Save a copy', 'csrf'];
  const more = step({ permit: { ...permit, also } }).call;
  assert.ok(more.op === 'do');
  assert.deepEqual(more.step.permit, { ...permit, also });
});

test('only a press carries the time that is left for it, and only a real one', () => {
  const left = (more: Record<string, unknown>): number | undefined => {
    const { call } = step({ permit, ...more });
    assert.ok(call.op === 'do');
    return call.step.within;
  };
  for (const within of [0, 1500.25, 86_400_000]) assert.equal(left({ within }), within);
  for (const does of ['key', 'double', 'type']) assert.equal(left({ do: does, within: 1500 }), undefined, does);
  for (const within of [-1, 86_400_001, NaN, Infinity, '5', null]) assert.throws(() => left({ within }), /moon step within/, String(within));
});

test('only a press carries a permission', () => {
  for (const does of ['key', 'double', 'type']) {
    const { call } = step({ do: does, permit });
    assert.ok(call.op === 'do');
    assert.equal(call.step.permit, undefined, does);
  }
});

test('a permission that is not whole reaches no tab', () => {
  for (const wrong of [
    null, 'Send', [], {}, { ...permit, button: '' }, { ...permit, button: undefined }, { ...permit, to: '' }, { ...permit, to: 5 },
    { ...permit, toField: '' }, { ...permit, fields: undefined }, { ...permit, fields: 'Hi' }, { ...permit, fields: ['Hi'] },
    { ...permit, fields: [{ name: 'Message' }] }, { ...permit, fields: [{ text: '' }] },
    { ...permit, fields: Array.from({ length: 101 }, () => ({ text: 'Hi' })) },
    { ...permit, also: 'csrf' }, { ...permit, also: [5] }, { ...permit, also: [''] }, { ...permit, also: Array.from({ length: 101 }, () => 'x') },
  ]) assert.throws(() => step({ permit: wrong }), /moon step permit/, JSON.stringify(wrong));
});
