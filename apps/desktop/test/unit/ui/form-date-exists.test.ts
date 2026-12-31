// Round 60 F: a date field is sent only when the day exists (no 2026-02-29); leap days, optional blanks and the typed text stay as they are.
// Runs the real Form.tsx body over in-memory stand-ins, like form-number-grammar.test.ts.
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

async function sentFor(typed: string, required = true): Promise<unknown[]> {
  const sent: unknown[] = [];
  let index = 0;
  const slots: unknown[] = [];
  const state = (initial: unknown) => { const i = index++; if (!(i in slots)) slots[i] = initial; return [slots[i], (v: unknown) => { slots[i] = v; }]; };
  const form = factory(util, state, (_key: string, v: unknown) => state(v), { value: true });
  const props = { block: { type: 'form', fields: [{ kind: 'date', name: 'x', label: 'Entry', required, value: typed }] }, draftKey: 'k', busy: false, submit: async (a: unknown) => { sent.push(a); return true; } };
  index = 0;
  await form(props).send();
  return sent;
}

const out = (v: unknown) => [{ values: { x: v } }];

test('F: a day that does not exist is refused, not sent', async () => {
  for (const text of ['2026-02-29', '2026-02-30', '2026-04-31', '2026-13-01', '2026-00-10', '2026-06-00', '2100-02-29', '26-02-01', 'tomorrow']) {
    assert.deepEqual(await sentFor(text), [], text);
  }
});

test('F: real days are sent exactly as typed, a leap day in a leap year too; an optional blank is empty', async () => {
  assert.deepEqual(await sentFor('2024-02-29'), out('2024-02-29'));
  assert.deepEqual(await sentFor('2000-02-29'), out('2000-02-29'));
  assert.deepEqual(await sentFor('2026-12-31'), out('2026-12-31'));
  assert.deepEqual(await sentFor('', false), out(''));
  assert.deepEqual(await sentFor('', true), []);
});
