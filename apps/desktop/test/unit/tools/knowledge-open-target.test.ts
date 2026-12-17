// knowledge.open: a skill named like a reserved prefix loads by its bare name, and a file asked of a non-home id is refused.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { KnowledgeStore } from '../../../src/runtime/knowledge/service.ts';
import { findTools } from '../../../src/runtime/tools/builtin/find.ts';
import { ctxFor, setup } from './helpers.ts';

function world() {
  const h = setup(), s = h.services;
  s.knowledge = new KnowledgeStore({ db: h.db, clock: h.clock, services: () => s });
  s.skills = { list: () => [], get: (name: string) => (['chat', 'billing'].includes(name) ? { body: 'Billing steps', info: { path: `skills/${name}` } } : undefined) } as unknown as typeof s.skills;
  return async (args: Record<string, unknown>) => {
    const result = await findTools.find((t) => t.name === 'knowledge.open')!.run(args as never, ctxFor(h));
    return { isError: result.isError === true, text: (result.content[0] as { text: string }).text };
  };
}

test('a skill named chat opens by its bare name, as by skill:chat and like any other skill', async () => {
  const open = await world();
  for (const id of ['chat', 'skill:chat', 'billing']) {
    const opened = await open({ id });
    assert.equal(opened.isError, false, `${id}: ${opened.text}`);
    assert.match(opened.text, /Billing steps/);
  }
});

test('a file asked of an id that is not home: is refused, not answered with the skill itself', async () => {
  const open = await world();
  const refused = await open({ id: 'billing', file: 'rates.md' });
  assert.equal(refused.isError, true);
  assert.match(refused.text, /home:<name>/);
  assert.doesNotMatch(refused.text, /Billing steps/);
});
