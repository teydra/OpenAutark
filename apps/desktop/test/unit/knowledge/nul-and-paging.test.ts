// Memory: a write never leaves a note that reads as nothing, and pages of knowledge.list add up to the whole list.
// Owns: these assertions only. Never: real models.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, utimesSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ctxFor, setup } from '../tools/helpers.ts';
import { KnowledgeStore } from '../../../src/runtime/knowledge/service.ts';
import { memoryTools } from '../../../src/runtime/tools/builtin/memory.ts';
import { HandlerTable, type HandlerContext } from '../../../src/runtime/rpc/table.ts';
import { register } from '../../../src/runtime/rpc/handlers/knowledge.ts';
import type { KnowledgeItem } from '../../../src/shared/model/knowledge.ts';

function world(t: { after(fn: () => void): void }) {
  const h = setup();
  const root = mkdtempSync(path.join(os.tmpdir(), 'wf-memory-pages-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const store = new KnowledgeStore({ db: h.db, clock: h.clock, root });
  h.services.knowledge = store;
  return { h, root, store };
}

test('memory.write refuses a NUL in the text and keeps the note readable as it was', async (t) => {
  const { h, root, store } = world(t);
  const write = (title: string, text: string) => memoryTools[0].run({ title, text, description: 'For planning.', folder: 'company' }, ctxFor(h));
  await write('Checklist', 'First');
  const before = readFileSync(path.join(root, 'company', 'checklist.md'));

  const refused = await write('Checklist', 'Second\0third');
  assert.equal(refused.isError, true);
  assert.match((refused.content[0] as { text: string }).text, /NUL character.*Remove it.*Nothing was changed/);
  assert.deepEqual(readFileSync(path.join(root, 'company', 'checklist.md')), before);
  assert.equal(store.memoryRead('company/checklist.md')?.text, 'First');

  assert.equal((await write('Packing', 'Pa\0per')).isError, true);
  assert.deepEqual(store.memoryFiles('company'), ['company/checklist.md'], 'no unreadable new note');
});

test('pages of knowledge.list add up to the unpaged list when file times and saved times disagree', async (t) => {
  const { h, root, store } = world(t);
  // A batch copy: one saved time, file times 500 ms apart (within the tolerance that keeps the saved time).
  for (const [i, title] of ['Alpha', 'Beta', 'Gamma'].entries()) {
    const made = store.memoryWrite({ folder: 'agents/ag_tom', title, text: 'Row' });
    const at = new Date(h.clock.now() + 1500 - i * 500);
    utimesSync(path.join(root, made.path), at, at);
  }
  const table = new HandlerTable();
  register(table);
  const ctx = { services: { knowledge: store } } as unknown as HandlerContext;
  const list = (params: Record<string, unknown>) => table.get('knowledge.list')!.handler(params as never, ctx) as Promise<{ items: KnowledgeItem[]; next?: string }>;
  const whole = await list({ scope: 'agent', scopeId: 'ag_tom' });
  assert.equal(whole.next, undefined);

  const paged: string[] = [];
  const nexts: Array<string | undefined> = [];
  let cursor: string | undefined;
  do {
    const page = await list({ scope: 'agent', scopeId: 'ag_tom', limit: 1, cursor });
    paged.push(...page.items.map((item) => item.title));
    nexts.push(cursor = page.next);
  } while (cursor && nexts.length < 5);
  assert.deepEqual(paged, whole.items.map((item) => item.title));
  assert.deepEqual(nexts, ['1', '2', undefined], 'a next page is offered only when there is one');
  assert.deepEqual(paged, ['Alpha', 'Beta', 'Gamma'], 'newest file first');
});
