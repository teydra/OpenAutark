// knowledge.list and the word search walk a whole scope with the event loop free (at 100,000 files a sync walk
// stops the app), and the async walk finds what the sync one finds: entries only, newest first.
// Owns: these assertions only. Never: real models.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { KnowledgeStore } from '../../../src/runtime/knowledge/service.ts';
import { MemoryTree } from '../../../src/runtime/knowledge/memory-tree.ts';
import { Searcher } from '../../../src/runtime/knowledge/search.ts';
import { ManualClock } from '../fakes.ts';
import { readTextAsync, readText } from '../../../src/runtime/root/text-doc.ts';

const FILES = 240;

function world(t: { after(fn: () => void): void }) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'wf-memory-walk-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const folder = path.join(root, 'company');
  mkdirSync(folder, { recursive: true });
  for (let index = 0; index < FILES; index++) writeFileSync(path.join(folder, `note-${index}.md`), `---\ntitle: Note ${index}\nkind: fact\n---\n\nDie Notiz Nummer ${index} zum Angebot.\n`);
  const db = new Db(':memory:');
  migrate(db);
  const store = new KnowledgeStore({ db, clock: new ManualClock(), root });
  return { root, folder, store };
}

/** How often the event loop came round while `work` ran (a sync walk: never). */
async function turnsDuring<T>(work: () => Promise<T>): Promise<{ turns: number; result: T }> {
  let turns = 0;
  let running = true;
  const round = () => { turns++; if (running) setImmediate(round); };
  setImmediate(round);
  const result = await work();
  running = false;
  return { turns, result };
}

test('knowledge.list leaves the event loop free', async (t) => {
  const w = world(t);
  const list = await turnsDuring(() => w.store.list({ scope: 'global', limit: 500 }));
  assert.equal(list.result.length, FILES);
  assert.ok(list.turns > 20, `the loop came round ${list.turns} times`);
});

test('the search leaves the event loop free', async (t) => {
  const w = world(t);
  const found = await turnsDuring(() => w.store.search('Nummer 17 Angebot', 5, { agentId: 'ag_a' }));
  assert.equal(found.result.length, 5);
  assert.ok(found.turns > 20, `the loop came round ${found.turns} times`);
});
test('the async walk finds what the sync one finds: entries only, newest first, a cut list keeps the newest', async (t) => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'wf-memory-walk-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const put = (rel: string, seconds: number) => {
    const file = path.join(root, ...rel.split('/'));
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, 'text');
    utimesSync(file, seconds, seconds);
  };
  put('company/a.md', 100);
  put('company/topic/b.md', 300);
  put('company/_folder.md', 400);
  put('company/_drafts/c.md', 500);
  put('company/.hidden/d.md', 600);
  put('company/e.txt', 700);
  put('agents/ag_a/f.md', 200);
  const tree = new MemoryTree(() => root);
  for (const folders of [[''], ['company'], ['company', 'agents/ag_a'], ['nothing/here']]) {
    assert.deepEqual(await tree.filesAsync(folders), tree.files(folders), folders.join());
  }
  assert.deepEqual((await tree.filesAsync(['']))[0].rel, 'company/topic/b.md');
  assert.deepEqual((await tree.filesAsync([''], 2)).map((file) => file.rel), ['company/topic/b.md', 'agents/ag_a/f.md']);
  assert.equal((await tree.readAsync('company/a.md'))?.text, tree.read('company/a.md')?.text);
  assert.equal(await tree.readAsync('company/nope.md'), undefined);
});

test('readTextAsync judges a file as readText does', async (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'wf-memory-walk-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const cases: Array<[string, Buffer]> = [['ok.md', Buffer.from('﻿Hallo\r\nWelt\n')], ['nul.md', Buffer.from([65, 0, 66])], ['latin.md', Buffer.from([0xe4, 0x20])], ['big.md', Buffer.alloc(20, 65)]];
  for (const [name, body] of cases) {
    const file = path.join(dir, name);
    writeFileSync(file, body);
    assert.deepEqual(await readTextAsync(file, { maxBytes: 16 }), readText(file, { maxBytes: 16 }), name);
  }
  assert.deepEqual(await readTextAsync(path.join(dir, 'none.md'), { maxBytes: 16 }), { kind: 'missing' });
  assert.equal((await readTextAsync(dir, { maxBytes: 16 })).kind, 'problem');
});

test('a search burst shares only a not-yet-started walk, not results or a stale snapshot', async (t) => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'wf-memory-burst-'));
  const db = new Db(':memory:');
  t.after(() => { db.close(); rmSync(root, { recursive: true, force: true }); });
  migrate(db);
  const tree = new MemoryTree(() => root);
  const searcher = new Searcher({ db, tree, clock: new ManualClock() });
  const find = (word: string) => searcher.search(word, 5, { agentId: 'ag_a' });
  mkdirSync(path.join(root, 'company'));
  writeFileSync(path.join(root, 'company', 'first.md'), 'Apricot');
  const walk = tree.filesAsync.bind(tree);
  let walks = 0;
  let later: ReturnType<typeof find> | undefined;
  tree.filesAsync = async (...args) => {
    const files = await walk(...args);
    if (++walks === 1) {
      writeFileSync(path.join(root, 'company', 'next.md'), 'Peach');
      later = find('Peach');
    }
    if (walks === 3) throw new Error('walk failed');
    return files;
  };
  const results = await Promise.all([find('Apricot'), find('Peach'), find('Apricot')]);
  assert.deepEqual(results.map((hits) => hits.length), [1, 0, 1]);
  assert.equal((await later)?.length, 1);
  assert.equal(walks, 2);
  await assert.rejects(find('Peach'), /walk failed/);
  assert.equal((await find('Peach')).length, 1);
});
