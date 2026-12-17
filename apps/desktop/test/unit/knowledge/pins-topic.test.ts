// A note pinned from a topic folder shares its place's pinned/ with everyone, but stays that folder's note (`folder:`).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { KnowledgeStore } from '../../../src/runtime/knowledge/service.ts';
import { memoryTools } from '../../../src/runtime/tools/builtin/memory.ts';
import { ctxFor, setup } from '../tools/helpers.ts';

const CLIENTS = 'company/clients';

function world(t: { after(fn: () => void): void }) {
  const h = setup();
  const root = mkdtempSync(path.join(os.tmpdir(), 'wf-pins-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  h.services.skills = { list: () => [], indexFor: () => [] } as unknown as typeof h.services.skills;
  const store = h.services.knowledge = new KnowledgeStore({ db: h.db, clock: h.clock, root, services: () => ctxFor(h).services });
  const write = async (title: string, text: string, args: Record<string, unknown> = {}) => {
    const result = await memoryTools[0].run({ title, text, description: 'For planning.', folder: 'company', ...args } as never, ctxFor(h));
    const said = (result.content[0] as { text: string }).text;
    return { isError: result.isError === true, said, ...(result.structured as { path?: string; outcome?: string } | undefined) };
  };
  /** Every note of this title: path -> text. */
  const all = (title: string) => Object.fromEntries(store.memoryFiles('').map((rel) => [rel, store.memoryRead(rel)!] as const)
    .filter(([, note]) => note.title === title).map(([rel, note]) => [rel, note.text]));
  return { root, store, write, all };
}

test('writing the company rule does not overwrite a client’s pinned rule, whichever was written first', async (t) => {
  const { write, all } = world(t);
  await write('Shipping', 'Air', { folder: CLIENTS, pinned: true });
  assert.equal((await write('Shipping', 'Road')).outcome, 'created');
  assert.deepEqual(all('Shipping'), { 'company/pinned/shipping.md': 'Air', 'company/shipping-2.md': 'Road' });
  await write('Shipping', 'Rail');
  await write('Shipping', 'Air express', { folder: CLIENTS });
  assert.deepEqual(all('Shipping'), { 'company/pinned/shipping.md': 'Air express', 'company/shipping-2.md': 'Rail' });

  await write('Freight', 'Road');
  await write('Freight', 'Air', { folder: CLIENTS, pinned: true });
  await write('Freight', 'Rail');
  assert.deepEqual(all('Freight'), { 'company/pinned/freight.md': 'Air', 'company/freight.md': 'Rail' });
});

test('the company’s pinned folder is the company’s too: a write there leaves the client’s pin alone', async (t) => {
  const { write, all } = world(t);
  await write('Shipping', 'Air', { folder: CLIENTS, pinned: true });
  await write('Shipping', 'Road', { folder: 'company/pinned' });
  assert.deepEqual(all('Shipping'), { 'company/pinned/shipping.md': 'Air', 'company/pinned/shipping-2.md': 'Road' });
});

test('a plain company pin is found again, and a topic’s own pinned/ folder still updates its note', async (t) => {
  const { write, all } = world(t);
  await write('Brand', 'Blue', { pinned: true });
  await write('Brand', 'Green');
  assert.deepEqual(all('Brand'), { 'company/pinned/brand.md': 'Green' });
  await write('Tone', 'Calm', { folder: `${CLIENTS}/pinned`, pinned: true });
  await write('Tone', 'Warm', { folder: `${CLIENTS}/pinned` });
  assert.deepEqual(all('Tone'), { 'company/pinned/tone.md': 'Warm' });
});

test('unpinning puts a note back into its topic, where the next write finds it', async (t) => {
  const { store, write, all } = world(t);
  const pinned = await write('Hours', '9-5', { folder: CLIENTS, pinned: true });
  assert.equal((await write('Hours', '8-4', { path: pinned.path, pinned: false })).path, 'company/clients/hours.md');
  await write('Hours', '10-6', { folder: CLIENTS });
  assert.deepEqual(all('Hours'), { 'company/clients/hours.md': '10-6' });
  await write('Hours', '10-6', { folder: CLIENTS, pinned: true });
  assert.equal(store.pin('company:pinned:hours.md', false).id, 'company:clients:hours.md', 'the window’s unpin too');
});

test('an occupied topic place refuses the unpin and changes neither note', async (t) => {
  const { store, write, all } = world(t);
  await write('Hours', '9-5', { folder: CLIENTS, pinned: true });
  store.memoryWrite({ path: 'company/clients/hours.md', title: 'Hours', text: 'Other' });
  const before = { 'company/pinned/hours.md': '9-5', 'company/clients/hours.md': 'Other' };
  const refused = await write('Hours', '8-4', { path: 'company/pinned/hours.md', pinned: false });
  assert.equal(refused.isError, true);
  assert.match(refused.said, /company\/clients\/hours\.md/);
  assert.throws(() => store.pin('company:pinned:hours.md', false), /Nothing was changed/);
  assert.deepEqual(all('Hours'), before);
});

test('a `folder:` line counts only while the note lies in that folder’s pinned place, and never leads outside', async (t) => {
  const { root, store, write, all } = world(t);
  await write('Hours', '9-5', { folder: CLIENTS, pinned: true });
  mkdirSync(path.join(root, 'agents', 'ag_tom', 'pinned'), { recursive: true });
  renameSync(path.join(root, 'company', 'pinned', 'hours.md'), path.join(root, 'agents', 'ag_tom', 'pinned', 'hours.md'));
  await write('Hours', '8-4', { folder: 'agents/ag_tom' });
  assert.deepEqual(all('Hours'), { 'agents/ag_tom/pinned/hours.md': '8-4' }, 'moved by hand: it belongs where it lies now');
  for (const [name, folder] of [['up', '../..'], ['back', '..\\..']]) {
    writeFileSync(path.join(root, 'agents', 'ag_tom', 'pinned', `${name}.md`), `---\ntitle: ${name}\nfolder: ${JSON.stringify(folder)}\n---\n\nText\n`);
    assert.equal(store.pin(`agents:ag_tom:pinned:${name}.md`, false).id, `agents:ag_tom:${name}.md`);
  }
});
