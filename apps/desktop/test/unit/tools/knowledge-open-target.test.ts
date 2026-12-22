// knowledge.open: a skill named like a reserved prefix loads by its bare name, and a file it lacks, or of an id without files, is refused.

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

// 2.1.89: a file of a skill is that skill's page or file (test/unit/skills/skill-pages.test.ts); one it lacks is refused by
// name – never answered with the skill's own text – and a file of a note, chat or secret id is refused.
test('a file asked of a skill it lacks, or of an id that has no files, is refused, not answered with the skill itself', async () => {
  const open = await world();
  const missing = await open({ id: 'billing', file: 'rates.md' });
  assert.equal(missing.isError, true);
  assert.match(missing.text, /billing has no page or file rates\.md/);
  assert.doesNotMatch(missing.text, /Billing steps/);
  for (const id of ['note:billing.md', 'chat:1', 'secret:x']) {
    const refused = await open({ id, file: 'rates.md' });
    assert.equal(refused.isError, true, id);
    assert.match(refused.text, /home:<name>/, id);
  }
});
