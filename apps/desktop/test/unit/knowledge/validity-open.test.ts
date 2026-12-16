// A note that stopped being true says so when it is opened, and validTo takes only days that exist.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { KnowledgeStore } from '../../../src/runtime/knowledge/service.ts';
import { findTools } from '../../../src/runtime/tools/builtin/find.ts';
import { memoryTools } from '../../../src/runtime/tools/builtin/memory.ts';
import { ctxFor, setup } from '../tools/helpers.ts';

const DAY = 86400000;

function world() {
  const h = setup(), s = h.services;
  const store = s.knowledge = new KnowledgeStore({ db: h.db, clock: h.clock, services: () => s });
  s.skills = { list: () => [] } as unknown as typeof s.skills;
  const run = async (name: string, args: Record<string, unknown>) => {
    const result = await [...memoryTools, ...findTools].find((t) => t.name === name)!.run(args as never, ctxFor(h));
    return { isError: result.isError === true, text: (result.content[0] as { text: string }).text, path: (result.structured as { path?: string } | undefined)?.path ?? '' };
  };
  const write = (title: string, args: Record<string, unknown> = {}) => run('memory.write', { title, text: 'Charge 90.', description: 'Test.', folder: 'company', ...args });
  const open = async (path: string, page?: number) => (await run('knowledge.open', { id: `note:${path.replaceAll('/', ':')}`, ...(page ? { page } : {}) })).text;
  return { h, store, write, open };
}

test('opening a note outside its validity says so on every page; the note stays readable and can be corrected', async () => {
  const { h, store, write, open } = world();
  const until = new Date(h.clock.now() + 3 * DAY).toISOString().slice(0, 10);
  const tariff = await write('Tariff', { validTo: until });
  const long = await write('Terms', { validTo: until, text: 'Charge 90.\n'.repeat(900) });
  assert.doesNotMatch(await open(tariff.path), /EXPIRED|NOT YET/);
  h.clock.advance(5 * DAY);
  const opened = await open(tariff.path);
  assert.match(opened, /^EXPIRED, not current \(valid until \w{3} \d+ \w{3} \d{4}, 00:00\)/);
  assert.match(opened, /Charge 90\./);
  assert.match(await open(long.path, 2), /^EXPIRED/);
  await write('Tariff', { text: 'Charge 120.' });
  assert.doesNotMatch(await open(tariff.path), /EXPIRED/);

  const from = h.clock.now() + DAY;
  store.tree.write('company/next.md', { title: 'Next', text: 'Charge 130.', updated: h.clock.now(), validFrom: from, validTo: from + DAY });
  assert.match(await open('company/next.md'), /^NOT YET VALID, not current \(valid from .+ until .+\)/);
});

test('validTo takes only a day that exists, also inside a timestamp', async () => {
  const { store, write } = world();
  for (const validTo of ['2028-02-31T12:00:00Z', '2027-02-29T00:00:00+01:00', '2028-04-31 09:00', '2028-02-31', 'February 31, 2028', 'soon']) {
    const refused = await write('Offer', { validTo });
    assert.equal(refused.isError, true, `${validTo}: ${refused.text}`);
    assert.match(refused.text, /is no date/);
  }
  assert.deepEqual(store.memoryFiles('company'), [], 'nothing written');
  for (const validTo of ['2028-02-29T12:00:00Z', '2028-02-29T00:30:00+02:00', '2028-02-29']) {
    const saved = await write('Offer', { validTo });
    assert.equal(saved.isError, false, `${validTo}: ${saved.text}`);
    assert.equal(store.memoryRead('company/offer.md')?.validTo, Date.parse(validTo));
  }
});
