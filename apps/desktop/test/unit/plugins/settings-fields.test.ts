// "settings" in plugin.json: what an author can write, what becomes a note, and which value fits a field.
// Owns: the grammar and its words. Never: what is stored (settings-store.test.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fits, MAX_FIELDS, needOf, readSettings, takes, type SettingsField } from '../../../src/runtime/plugins/settings-fields.ts';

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

test('the short form: a type, ? and the words; a list is a choice', () => {
  assert.deepEqual(readSettings({ town: 'string: your town', unit: ['C', 'F'], token: 'key?: from your account at example.com' }), { notes: [], fields: [
    { name: 'town', type: 'string', label: 'your town', optional: false },
    { name: 'unit', type: 'choice', label: 'unit', optional: false, choices: ['C', 'F'] },
    { name: 'token', type: 'key', label: 'from your account at example.com', optional: true },
  ] });
  assert.deepEqual(one('  Number ? :  how\n many '), { name: 'it', type: 'number', label: 'how many', optional: true });
  assert.deepEqual(one([1, 2, 2]).choices, [1, 2]);
  assert.equal(readSettings({ api_token: 'key' }).fields[0].label, 'api token');
  for (const nothing of [undefined, null, {}]) assert.deepEqual(readSettings(nothing), { fields: [], notes: [] });
});

test('the long form: default, description, optional, choices', () => {
  assert.deepEqual(one({ type: 'string', default: 'Vienna', description: 'your town', optional: true }), { name: 'it', type: 'string', label: 'your town', optional: true, default: 'Vienna' });
  assert.deepEqual(one({ choices: ['C', 'F'], default: 'C' }), { name: 'it', type: 'choice', label: 'it', optional: false, choices: ['C', 'F'], default: 'C' });
  assert.deepEqual(one({ type: 'key?: from there' }), { name: 'it', type: 'key', label: 'from there', optional: true });
  assert.equal(one({ type: 'boolean', default: false }).default, false);
});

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

test('at most 20 fields; names like __proto__ and constructor do no harm', () => {
  const many = readSettings(Object.fromEntries(Array.from({ length: MAX_FIELDS + 5 }, (_one, index) => [`f${index}`, 'string'])));
  assert.equal(many.fields.length, MAX_FIELDS);
  assert.deepEqual(many.notes, ['plugin.json: "settings" can have 20 fields. Those from "f20" on are left out.']);
  const odd = readSettings(JSON.parse('{"__proto__": "string", "constructor": "string: who built it", "toString": ["a"], "x": {"__proto__": {"type": "key"}}}'));
  assert.deepEqual(odd.fields.map((field) => [field.name, field.type]), [['constructor', 'string'], ['toString', 'choice']]);
  assert.equal(odd.notes.length, 2);
  assert.equal(({} as { type?: unknown }).type, undefined);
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

test('what is missing reads as a sentence, a key as a key', () => {
  assert.equal(needOf(one('string: your town')), 'your town');
  assert.equal(needOf(one('key: from your account at example.com')), 'a key from your account at example.com');
  assert.equal(needOf(one('key: your API key')), 'your API key');
  assert.equal(needOf(one('key: your account at example.com')), 'your account at example.com (a key)');
});
