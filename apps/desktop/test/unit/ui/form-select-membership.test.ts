// Round 60 E: a required select whose default is not among its options must not be submitted as that default.
// esbuild cannot start on every PC, so the real Form.tsx runs the way the round-60 probe does: its body up to the JSX is
// cut out, its types stripped, and it runs over in-memory stand-ins for state and drafts (no DOM, no Preact).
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

async function submit(field: Record<string, unknown>, typed?: string): Promise<unknown[]> {
  const sent: unknown[] = [];
  let index = 0;
  const slots: unknown[] = [];
  const state = (initial: unknown) => { const i = index++; if (!(i in slots)) slots[i] = initial; return [slots[i], (v: unknown) => { slots[i] = v; }]; };
  const form = factory(util, state, (_key: string, v: unknown) => state(v), { value: true });
  const props = { block: { type: 'form', fields: [field] }, draftKey: 'k', busy: false, submit: async (a: unknown) => { sent.push(a); return true; } };
  const render = () => { index = 0; return form(props); };
  if (typed !== undefined) render().set({ name: 'x', kind: 'select', options: [], required: false, label: 'Entry' }, typed);
  await render().send();
  return sent;
}

const select = (extra: Record<string, unknown>) => ({ kind: 'select', name: 'x', label: 'Entry', options: ['Keep', 'Hold'], ...extra });

test('a required select whose default is not an option is not sent as that default', async () => {
  assert.deepEqual(await submit(select({ required: true, value: 'Cancel' })), [], 'nothing goes out until the person picks an option');
});

test('a restored draft that is no option any more is not sent either; picking one fixes it', async () => {
  assert.deepEqual(await submit(select({ required: true, value: 'Keep' }), 'Gone'), []);
  assert.deepEqual(await submit(select({ required: true, value: 'Cancel' }), 'Hold'), [{ values: { x: 'Hold' } }]);
});

test('a valid default goes out; a lone field stays empty only where the agent wrote required: false', async () => {
  assert.deepEqual(await submit(select({ required: true, value: 'Keep' })), [{ values: { x: 'Keep' } }]);
  assert.deepEqual(await submit(select({})), []);
  assert.deepEqual(await submit(select({ required: false })), [{ values: { x: '' } }]);
});
