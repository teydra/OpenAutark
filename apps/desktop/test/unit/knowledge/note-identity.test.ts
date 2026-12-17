// A note's identity: the same title in two Unicode spellings is one note, and "pinned" means the prompt reads it.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { ManualClock } from '../fakes.ts';
import { KnowledgeStore } from '../../../src/runtime/knowledge/service.ts';
import { itemOfEntry } from '../../../src/runtime/knowledge/memory-tree.ts';
import { foldText } from '../../../src/runtime/knowledge/normalize.ts';

function setup() {
  const db = new Db(':memory:');
  migrate(db);
  return new KnowledgeStore({ db, clock: new ManualClock() });
}

test('a composed and a decomposed umlaut are the same note', () => {
  assert.equal(foldText('Mu\u0308nchen'), 'muenchen');
  assert.equal(foldText('München'), 'muenchen');
  const store = setup();
  const first = store.memoryWrite({ title: 'München', text: 'memo', folder: 'company' });
  const second = store.memoryWrite({ title: 'Mu\u0308nchen', text: 'memo', folder: 'company' });
  assert.equal(second.path, first.path);
  assert.equal(second.outcome, 'updated');
});

test('only a note below a pinned/ the prompt reads is pinned', () => {
  const store = setup();
  const pinned = () => store.pinned('ag_a').map((item) => item.title);
  const marked = (path: string) => itemOfEntry(store.tree.read(path)!).pinned;
  const nested = store.memoryWrite({ path: 'company/finance/pinned/budget.md', title: 'Budget', text: 'May' });
  assert.equal(marked(nested.path), false);
  const deep = store.memoryWrite({ path: 'company/pinned/sub/deep.md', title: 'Deep', text: 'x' });
  const own = store.memoryWrite({ path: 'agents/ag_a/pinned/own.md', title: 'Own', text: 'x' });
  const direct = store.memoryWrite({ path: 'company/pinned/normal.md', title: 'Normal', text: 'OK' });
  for (const made of [deep, own, direct]) assert.equal(marked(made.path), true, made.path);
  assert.deepEqual(pinned().sort(), ['Deep', 'Normal', 'Own']);
});
