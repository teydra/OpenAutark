// "settings" in plugin.json: what an author can write, what becomes a note, and which value fits a field.
// Owns: the grammar and its words. Never: what is stored (settings-store.test.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fits, readSettings, takes, type SettingsField } from '../../../src/runtime/plugins/settings-fields.ts';

const one = (spec: unknown): SettingsField => {
  const { fields, notes } = readSettings({ it: spec });
  assert.deepEqual(notes, []);
  assert.equal(fields.length, 1);
  return fields[0];
};
const noteOf = (spec: unknown): string => {
  const { notes } = readSettings({ it: spec });
  assert.equal(notes.length, 1, JSON.stringify(notes));
  assert.ok(notes[0].startsWith('plugin.json: the setting "it" '), notes[0]);
  return notes[0];
};

test('a slip is a note that says what to write, and the other fields still work', () => {
  const { fields, notes } = readSettings({ town: 'text: your town', days: 'integer', '2x': 'string', list: [], wide: { type: 'integer', default: 'three' } });
  assert.deepEqual(fields.map((field) => field.name), ['days', 'wide']);
  assert.equal(fields[1].default, undefined);
  assert.equal(notes.length, 4);
  for (const note of notes) assert.match(note, /^plugin\.json: /);
  assert.match(notes[0], /"town".*"string: your town"/);
  assert.match(notes[1], /"2x" needs another name/);
  assert.match(notes[2], /"list".*\["C", "F"\]/);
  assert.match(notes[3], /"wide".*a whole number/);
  assert.match(noteOf({ description: 'x' }), /needs a "type" or "choices"/);
  assert.match(noteOf({ type: 'string', requird: true }), /"requird"/);
  assert.match(noteOf({ type: 'string', optional: 'yes' }), /true or false/);
  assert.match(noteOf({ choices: 'C, F' }), /no list/);
  assert.match(noteOf(['C', true]), /words or numbers/);
  for (const wrong of [['town'], 'town', 5, true]) assert.match(readSettings(wrong).notes[0], /"settings" has to name its fields/);
});

test('a default on a key is a note, the field still works, and no note repeats what the author wrote', () => {
  const secret = 'sk-live-0123456789abcdef';
  const { fields, notes } = readSettings({ token: { type: 'key', default: secret }, other: secret, third: { type: secret }, fourth: { type: 'integer', default: secret } });
  assert.deepEqual(fields.map((field) => [field.name, field.default]), [['token', undefined], ['fourth', undefined]]);
  assert.match(notes[0], /"token" is a key and cannot have a "default"/);
  assert.equal(notes.length, 4);
  assert.ok(!notes.join('\n').includes('sk-live'), notes.join('\n'));
});

test('one value against its field', () => {
  const cases: Array<[unknown, unknown[], unknown[]]> = [
    ['string', ['Vienna', 'a\nb'], ['', '  ', 5, null, undefined, 'x'.repeat(4001), 'secret://sec_a', 'see SECRET://sec_a', ['a']]],
    ['number', [0, -1.5], ['5', Number.NaN, Infinity, true]],
    ['integer', [0, -3], [1.5, '1', 2 ** 60]],
    ['boolean', [true, false], ['true', 0, null]],
    [['C', 2], ['C', 2], ['2', 'c', 'constructor', null]],
    ['key', [], ['anything', 5]],
  ];
  for (const [spec, good, wrong] of cases) {
    const field = one(spec);
    for (const value of good) assert.equal(fits(field, value), true, `${JSON.stringify(spec)} takes ${JSON.stringify(value)}`);
    for (const value of wrong) assert.equal(fits(field, value), false, `${JSON.stringify(spec)} refuses ${String(value).slice(0, 30)}`);
    assert.ok(takes(field).length > 5);
  }
  assert.equal(takes(one(['C', 2])), 'one of "C", 2');
});
