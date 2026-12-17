// Pins that reach the prompt, and a note's validity dates in the person's day (Europe/Vienna, UTC+1).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { KnowledgeStore } from '../../../src/runtime/knowledge/service.ts';
import { alwaysSet } from '../../../src/runtime/knowledge/always.ts';
import { memoryTools } from '../../../src/runtime/tools/builtin/memory.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import { DAY, at, world } from '../calendar/fixture.ts';

function setup() {
  const { db, clock, s } = world({ start: false, now: '00:30' });
  s.skills = { list: () => [] } as unknown as typeof s.skills;
  const store = s.knowledge = new KnowledgeStore({ db, clock, services: () => s });
  const agent = { id: 'ag_mara' };
  const write = async (args: Record<string, unknown>) => {
    const result = await memoryTools[0].run({ text: 'Always.', description: 'Test.', folder: 'company', ...args } as never,
      { services: s, agent, runId: 'r' } as unknown as ToolContext);
    const said = (result.content[0] as { text: string }).text;
    return { isError: result.isError === true, said, path: (result.structured as { path?: string } | undefined)?.path ?? '' };
  };
  const prompt = () => alwaysSet(s, agent as never, undefined).notes.map((note) => note.title);
  const found = async (query: string) => (await store.search(query, 8, { agentId: agent.id })).length > 0;
  return { clock, store, write, prompt, found };
}

test('a pin that would never reach the prompt is refused and writes nothing; unpinning stays allowed', async () => {
  const { store, write } = setup();
  for (const folder of ['company/websites/example.org', 'company/apps/editor', 'company/modes/secretary', 'references/alex']) {
    const refused = await write({ title: 'Brand', folder, pinned: true });
    assert.equal(refused.isError, true, `${folder}: ${refused.said}`);
    assert.match(refused.said, /company\/.*branches\/<space>\/.*agents\/<id>\/.*chats\/<chat>\//);
    assert.deepEqual(store.memoryFiles(folder), [], `${folder}: nothing written`);
    assert.deepEqual(store.memoryFiles('company').filter((rel) => rel.endsWith('brand.md')), [], `${folder}: not promoted to the company`);
    const plain = await write({ title: 'Brand', folder });
    assert.equal((await write({ title: 'Brand', folder, pinned: true })).isError, true, 'an existing note is not pinned either');
    assert.equal(store.memoryRead(plain.path)?.text, 'Always.');
    assert.equal((await write({ title: 'Brand', folder, pinned: false })).isError, false);
    store.memoryForget(plain.path);
  }
  for (const [index, folder] of ['company', 'branches/sp_1', 'agents/ag_mara', 'chats/cv_1'].entries()) {
    assert.equal((await write({ title: `Rule ${index}`, folder, pinned: true })).isError, false, folder);
  }
});

test('a bare validTo date ends at local midnight; an impossible one is refused, an instant stays as given', async () => {
  const { store, write, prompt, found } = setup();
  const bare = await write({ title: 'Tariff', text: 'Old price', pinned: true, validTo: DAY });
  assert.equal(store.memoryRead(bare.path)?.validTo, at('00:00'));
  assert.equal(await found('Tariff'), false, 'yesterday’s price is not found at 00:30');
  assert.deepEqual(prompt(), []);
  const instant = await write({ title: 'Estimate', validTo: `${DAY}T12:00:00Z` });
  assert.equal(store.memoryRead(instant.path)?.validTo, Date.parse(`${DAY}T12:00:00Z`));
  for (const validTo of ['2026-02-30', '2026-13-01', 'soon']) {
    const refused = await write({ title: 'Never', validTo });
    assert.equal(refused.isError, true, `${validTo}: ${refused.said}`);
    assert.match(refused.said, /is no date/);
  }
});

test('a note starts at validFrom and ends at validTo in search and prompt, also with a warm cache', async () => {
  const { clock, store, prompt, found } = setup();
  store.tree.write('company/pinned/rate.md', { title: 'Futurerate', text: 'New price', updated: clock.now(), validFrom: at('01:00'), validTo: at('02:00') });
  for (const [time, holds] of [['00:30', false], ['01:00', true], ['01:59', true], ['02:00', false]] as const) {
    clock.set(at(time));
    assert.equal(await found('Futurerate'), holds, `search at ${time}`);
    assert.deepEqual(prompt(), holds ? ['Futurerate'] : [], `prompt at ${time}`);
  }
});
