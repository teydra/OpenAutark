// Round 60 G+H: a number field is checked and sent with one decimal grammar; text that is not plain decimal, or an integer that a
// JavaScript number cannot carry exactly, is a problem instead of being sent as another value.
// Runs the real Form.tsx body over in-memory stand-ins, like form-select-membership.test.ts (esbuild cannot start on every PC).
// Owns: these assertions. Never: renders anything.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { fileURLToPath } from 'node:url';
import * as util from '../../../src/ui/blocks/ui/util.ts';

const src = readFileSync(fileURLToPath(new URL('../../../src/ui/blocks/ui/Form.tsx', import.meta.url)), 'utf8').replaceAll('\r', '');
const body = src.slice(0, src.indexOf('  return (\n    <form')).replace(/^import .*$/gm, '').replace(/^export /gm, '');
const factory = new Function('util', 'useState', 'useDraft', 'secure',
  `const {items,s,strings}=util;\n${stripTypeScriptTypes(`${body}return {set,send}\n}`)}\nreturn Fields`);

async function sentFor(typed: string, required = false): Promise<unknown[]> {
  const sent: unknown[] = [];
  let index = 0;
  const slots: unknown[] = [];
  const state = (initial: unknown) => { const i = index++; if (!(i in slots)) slots[i] = initial; return [slots[i], (v: unknown) => { slots[i] = v; }]; };
  const form = factory(util, state, (_key: string, v: unknown) => state(v), { value: true });
  const props = { block: { type: 'form', fields: [{ kind: 'number', name: 'x', label: 'Entry', required, value: typed }] }, draftKey: 'k', busy: false, submit: async (a: unknown) => { sent.push(a); return true; } };
  index = 0;
  await form(props).send();
  return sent;
}

const out = (v: unknown) => [{ values: { x: v } }];

test('G: an integer beyond the safe range is refused, not sent one unit lower', async () => {
  assert.deepEqual(await sentFor('9007199254740993'), []);
  assert.deepEqual(await sentFor('-9007199254740993'), []);
  assert.deepEqual(await sentFor('9007199254740992'), []);
});

test('G: safe integers, zero, signed values and ordinary fractions are sent as typed', async () => {
  assert.deepEqual(await sentFor('9007199254740991'), out(9007199254740991));
  assert.deepEqual(await sentFor('-9007199254740991'), out(-9007199254740991));
  assert.deepEqual(await sentFor('0'), out(0));
  assert.deepEqual(await sentFor('-0.5'), out(-0.5));
  assert.deepEqual(await sentFor('+3'), out(3));
  assert.deepEqual(await sentFor('12,5'), out(12.5));
  assert.deepEqual(await sentFor('12.5'), out(12.5));
  assert.deepEqual(await sentFor('.5'), out(0.5));
  assert.deepEqual(await sentFor(' 42 '), out(42));
});

test('H: non-decimal notation is refused, not read as another base', async () => {
  for (const text of ['0x10', '0b11', '0o7', '1e3', 'Infinity', '1_000', '1.2.3', '1,2,3', '--1', '0x']) {
    assert.deepEqual(await sentFor(text), [], text);
  }
});

test('H: an optional blank is null, a required blank is refused, zero stays zero', async () => {
  assert.deepEqual(await sentFor(''), out(null));
  assert.deepEqual(await sentFor('', true), []);
  assert.deepEqual(await sentFor('0'), out(0));
});
