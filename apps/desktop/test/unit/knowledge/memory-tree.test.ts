// The memory tree (knowledge/memory-tree.ts, service.ts): the files are the truth – one Markdown note per entry; a write
// creates, updates or changes nothing; a file anybody wrote is a note; pinned notes are the pinned folders.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { ManualClock } from '../fakes.ts';
import { KnowledgeStore } from '../../../src/runtime/knowledge/service.ts';
import { folderOfScope, parseEntry, scopeOfPath, slugOf } from '../../../src/runtime/knowledge/memory-tree.ts';

function world(t: { after(fn: () => void): void }) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'wf-memory-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const root = path.join(dir, 'memory');
  const db = new Db(':memory:');
  migrate(db);
  const clock = new ManualClock();
  db.run(`INSERT INTO spaces (id, name, kind, created_at) VALUES ('sp_a', 'Video branch', 'company', ?)`, [clock.now()]);
  db.run(`INSERT INTO agents (id, name, avatar, space_id, created_by, created_at, updated_at) VALUES ('ag_a', 'Ada', '{}', 'sp_a', 'human', ?, ?)`, [clock.now(), clock.now()]);
  const store = new KnowledgeStore({ db, clock, root, redact: (text) => text.replaceAll('sk-secret', 'secret://sec_1') });
  return { dir, root, db, clock, store };
}

test('paths: scopes map to folders and back; a title gives a readable file name; nothing leaves the tree', (t) => {
  assert.equal(folderOfScope('global', undefined), 'company');
  assert.equal(folderOfScope('space', 'sp_a'), 'branches/sp_a');
  assert.equal(folderOfScope('website', 'github.com'), 'company/websites/github.com');
  assert.deepEqual(scopeOfPath('company/topic/x.md'), { scope: 'global' });
  assert.deepEqual(scopeOfPath('company/modes/video/x.md'), { scope: 'mode', scopeId: 'video' });
  assert.deepEqual(scopeOfPath('agents/ag_a/pinned/x.md'), { scope: 'agent', scopeId: 'ag_a' });
  assert.deepEqual(scopeOfPath('free/x.md'), { scope: 'global' });
  assert.equal(slugOf('Größe & Preis!'), 'groesse-preis');
  assert.equal(slugOf('???'), 'note');
  const { store } = world(t);
  assert.throws(() => store.memoryWrite({ path: '../outside.md', title: 'x', text: 'y' }), /Not a place/);
  assert.throws(() => store.memoryWrite({ folder: 'company/../../x', title: 'x', text: 'y' }), /Not a place/);
  assert.throws(() => store.memoryRead(path.resolve(os.tmpdir(), 'elsewhere.md')), /Not a place/);
});

test('write creates one Markdown file, updates it by title, changes nothing when nothing changed; the same title updates it', (t) => {
  const { store, root, clock } = world(t);
  const made =store.memoryWrite({ folder: 'company/kunden', title: 'Rechnung Müller', text: 'Zahlt immer per Überweisung.', kind: 'fact', tags: ['kunde', 'a b'], source: 'human', by: 'ag_a' });
  assert.deepEqual(made, { path: 'company/kunden/rechnung-mueller.md', outcome: 'created' });
  const raw = readFileSync(path.join(root, 'company', 'kunden', 'rechnung-mueller.md'), 'utf8');
  assert.match(raw, /^---\ntitle: Rechnung Müller\nkind: fact\ntags: \[kunde, a b\]\nupdated: \d{4}-.*\nsource: human\nby: ag_a\n---\n\nZahlt immer per Überweisung\.\n$/);
  const read = store.memoryRead(made.path)!;
  assert.equal(read.title, 'Rechnung Müller');
  assert.deepEqual(read.tags, ['kunde', 'a b']);
  assert.equal(read.updated, clock.now());

  clock.advance(60_000);
  assert.equal(store.memoryWrite({ folder: 'company/kunden', title: 'Rechnung Müller', text: 'Zahlt immer per Überweisung.' }).outcome, 'unchanged');
  assert.equal(store.memoryRead(made.path)!.updated, read.updated, 'an unchanged entry keeps its date');

  const updated = store.memoryWrite({ path: made.path, title: 'Rechnung Müller', text: 'Zahlt per Lastschrift.' });
  assert.equal(updated.outcome, 'updated');
  const after = store.memoryRead(made.path)!;
  assert.equal(after.text, 'Zahlt per Lastschrift.');
  assert.equal(after.kind, 'fact', 'kept');
  assert.deepEqual(after.tags, ['kunde', 'a b'], 'kept');

  assert.equal(store.memoryWrite({ title: 'Secret', text: 'Key sk-secret here' }).path, 'company/secret.md', 'default folder company/');
  assert.match(store.memoryRead('company/secret.md')!.text, /secret:\/\/sec_1/, 'redacted before it is stored');
  assert.throws(() => store.memoryWrite({ title: ' ', text: 'x' }), /needs a title/);
});

test('a file anybody wrote is an entry: no frontmatter is fine, unknown frontmatter survives an update', (t) => {
  const { store, root } = world(t);
  mkdirSync(path.join(root, 'company'), { recursive: true });
  writeFileSync(path.join(root, 'company', 'loose.md'), '# Loose note\r\n\r\nJust text.\r\n');
  writeFileSync(path.join(root, 'company', 'custom.md'), '---\ntitle: "Custom: one"\nowner: Lea\n---\nBody\n');
  assert.equal(store.memoryRead('company/loose.md')!.title, 'Loose note');
  assert.equal(store.memoryRead('memory/company/loose')!.text.startsWith('# Loose note'), true, 'the "memory/" prefix and a missing .md are fine');
  store.memoryWrite({ path: 'company/custom.md', title: 'Custom: one', text: 'Body 2' });
  assert.match(readFileSync(path.join(root, 'company', 'custom.md'), 'utf8'), /owner: "Lea"/);
  assert.deepEqual(parseEntry('x/y.md', 'plain', 5).title, 'y');
});

test('a description: one line right after the title, kept by an update, a change of its own, removed by \'\'', (t) => {
  const { store, root, clock } = world(t);
  const file = path.join(root, 'company', 'kunden', 'rechnung-mueller.md');
  const made = store.memoryWrite({ folder: 'company/kunden', title: 'Rechnung Müller', text: 'Zahlt per Lastschrift.', description: ' When an invoice\n  to Müller is due. ', kind: 'fact' });
  assert.match(readFileSync(file, 'utf8'), /^---\ntitle: .+\ndescription: .+\nkind:/);
  assert.equal(store.memoryRead(made.path)!.description, 'When an invoice to Müller is due.');

  clock.advance(1000);
  assert.equal(store.memoryWrite({ path: made.path, title: 'Rechnung Müller', text: 'Zahlt per Lastschrift.' }).outcome, 'unchanged', 'left out: the old one stays');
  assert.equal(store.memoryWrite({ path: made.path, title: 'Rechnung Müller', text: 'Zahlt per Lastschrift.', description: 'When Müller pays.' }).outcome, 'updated', 'the description alone is a change');
  store.memoryWrite({ path: made.path, title: 'Rechnung Müller', text: 'Zahlt per Überweisung.' });
  assert.equal(store.memoryRead(made.path)!.description, 'When Müller pays.', 'an update keeps it');

  assert.equal(store.memoryWrite({ path: made.path, title: 'Rechnung Müller', text: 'Zahlt bar.', description: '' }).outcome, 'updated');
  assert.equal(store.memoryRead(made.path)!.description, undefined);
  assert.doesNotMatch(readFileSync(file, 'utf8'), /description/);
});

test('a hand-written description: quoted or a > block reads as one line; a list or a map stays in extra and survives a write', (t) => {
  const { store, root } = world(t);
  mkdirSync(path.join(root, 'company'), { recursive: true });
  writeFileSync(path.join(root, 'company', 'quoted.md'), '---\ntitle: Quoted\ndescription: "When: the \\"big\\" order comes"\n---\nBody\n');
  writeFileSync(path.join(root, 'company', 'block.md'), '---\ntitle: Block\ndescription: >\n  When a customer\n  asks for a refund.\nkind: fact\n---\nBody\n');
  writeFileSync(path.join(root, 'company', 'list.md'), '---\ntitle: List\ndescription: [a, b]\n---\nBody\n');
  writeFileSync(path.join(root, 'company', 'map.md'), '---\ntitle: Map\ndescription:\n  short: When X\n  long: When X and Y\n---\nBody\n');
  assert.equal(store.memoryRead('company/quoted.md')!.description, 'When: the "big" order comes');
  assert.equal(store.memoryRead('company/block.md')!.description, 'When a customer asks for a refund.');
  assert.equal(store.memoryRead('company/list.md')!.description, undefined);
  assert.equal(store.memoryRead('company/map.md')!.description, undefined);
  store.memoryWrite({ path: 'company/map.md', title: 'Map', text: 'Body 2' });
  assert.match(readFileSync(path.join(root, 'company', 'map.md'), 'utf8'), /\ndescription: \{"short":"When X","long":"When X and Y"\}\n/, 'a map is kept');
  assert.equal(store.memoryRead('company/map.md')!.description, undefined, 'and read back as a map, not as a line');
  store.memoryWrite({ path: 'company/map.md', title: 'Map', text: 'Body 3' });
  assert.match(readFileSync(path.join(root, 'company', 'map.md'), 'utf8'), /\ndescription: \{"short":"When X","long":"When X and Y"\}\n/, 'the same after a second write');

  store.memoryWrite({ path: 'company/block.md', title: 'Block', text: 'Body 2' });
  assert.match(readFileSync(path.join(root, 'company', 'block.md'), 'utf8'), /^---\ntitle: Block\ndescription: When a customer asks for a refund\.\nkind: fact\n/, 'written back as one line');
  store.memoryWrite({ path: 'company/list.md', title: 'List', text: 'Body 2' });
  assert.match(readFileSync(path.join(root, 'company', 'list.md'), 'utf8'), /\ndescription: \["a","b"\]\n/, 'a list nobody can read as a line is kept');
  store.memoryWrite({ path: 'company/list.md', title: 'List', text: 'Body 2', description: 'One line now.' });
  assert.equal(readFileSync(path.join(root, 'company', 'list.md'), 'utf8').match(/^description:/gm)?.length, 1, 'never two description lines');
});

test('pinned = the pinned folders the agent reads; a note written again stays where it is', (t) => {
  const { store, root } = world(t);
  const pin = (folder: string, title: string) => store.pin(store.memoryWrite({ folder, title, text: 'x' }).path.replaceAll('/', ':'), true);
  pin('company', 'Name');
  pin('agents/ag_a', 'Mine');
  pin('agents/ag_b', 'Bens');
  store.memoryWrite({ folder: 'company', title: 'Plain', text: 'c' });
  assert.deepEqual(store.pinned('ag_a').map((item) => item.title), ['Name', 'Mine']);
  assert.equal(store.memoryWrite({ folder: 'company', title: 'Name', text: 'Alex' }).path, 'company/pinned/name.md', 'no second note beside the pinned one');
  mkdirSync(path.join(root, 'branches', 'sp_a', 'pinned'), { recursive: true });
  writeFileSync(path.join(root, 'branches', 'sp_a', 'pinned', 'by-hand.md'), '# By hand\nMoved here by an editor.\n');
  assert.deepEqual(store.pinned('ag_a').map((item) => item.title), ['Name', 'By hand', 'Mine'], 'putting a file there is all it takes');
});

test('a topic folder\'s note does not take over the pinned note of its place that has the same title', (t) => {
  const { store } = world(t);
  const rule = 'company/pinned/shipping.md';
  store.pin(store.memoryWrite({ title: 'Shipping', text: 'Default' }).path, true);
  const client = store.memoryWrite({ folder: 'company/clients', title: 'Shipping', text: 'Client only' });
  assert.deepEqual(client, { path: 'company/clients/shipping-2.md', outcome: 'created' });
  assert.equal(store.memoryRead(rule)!.text, 'Default');
  assert.equal(store.memoryWrite({ folder: 'company/clients', title: 'Shipping', text: 'Client, by air', pinned: true }).path, client.path, 'asking for a pin takes it over no more');
  assert.equal(store.memoryWrite({ title: 'Shipping', text: 'Default 2' }).path, rule, 'the place itself still updates its pin');
  store.memoryForget(rule);
  assert.equal(store.memoryWrite({ folder: 'company/clients', title: 'Shipping', text: 'Client, by sea' }).path, client.path, 'the freed name makes no second note');

  const hours = store.pin(store.memoryWrite({ folder: 'company/clients', title: 'Hours', text: '9-5' }).path, true).id.replaceAll(':', '/');
  assert.equal(store.memoryWrite({ folder: 'company/clients', title: 'Hours', text: '8-4' }).path, hours, 'its own folder finds its pin');
  assert.equal(store.memoryWrite({ folder: 'company/suppliers', title: 'Hours', text: '10-6' }).path, 'company/suppliers/hours-2.md', 'another folder does not');
});

test('titles with one file name: a rewrite finds its note under a higher number after the lower one is gone', (t) => {
  const { store, root } = world(t);
  const first = store.memoryWrite({ title: 'C++', text: 'A' }).path;
  const second = store.memoryWrite({ title: 'C#', text: 'B' }).path;
  assert.deepEqual([first, second], ['company/c.md', 'company/c-2.md']);
  store.memoryForget(first);
  assert.deepEqual(store.memoryWrite({ title: 'C#', text: 'C' }), { path: second, outcome: 'updated', replaced: 'B' });
  assert.deepEqual(store.memoryFiles('company'), [second]);
  store.pin(second, true);
  assert.equal(store.memoryWrite({ title: 'C#', text: 'D' }).path, 'company/pinned/c-2.md', 'in pinned/ too');
  assert.equal(store.memoryWrite({ title: 'C++', text: 'E' }).path, first, 'another title takes the free name');

  writeFileSync(path.join(root, 'company', 'Notes.md'), '---\ntitle: Other\n---\nKept\n');
  assert.equal(store.memoryWrite({ title: 'Notes', text: 'x' }).path, 'company/notes-2.md', 'a name in another case is taken');
});

test('without a root the tree lies next to the database file', (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'wf-memory-db-'));
  const db = new Db(path.join(dir, 'workforce.db'));
  t.after(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });
  migrate(db);
  const store = new KnowledgeStore({ db, clock: new ManualClock() });
  assert.equal(store.memoryRoot, path.join(dir, 'memory'));
  store.memoryWrite({ title: 'Hier', text: 'x' });
  assert.ok(existsSync(path.join(dir, 'memory', 'company', 'hier.md')));
});

test('tags with a comma or a quote are read back as written, and writing them again changes nothing', (t) => {
  const { store } = world(t);
  for (const tags of [['Vienna, AT', 'EU'], ['12" vinyl, used', 'a"b', 'EU']]) {
    const note = { title: 'Regions', text: 'Office', tags };
    const made = store.memoryWrite(note);
    assert.deepEqual(store.memoryRead(made.path)!.tags, tags);
    assert.equal(store.memoryWrite(note).outcome, 'unchanged');
  }
});

test('rewrites within one clock tick are all found by the next search', async (t) => {
  const { store } = world(t);
  const hits = async (word: string) => (await store.search(word, 8, { agentId: 'ag_a' })).length;
  let old = 'Cinnamon';
  store.memoryWrite({ title: 'Recipe', text: old });
  assert.equal(await hits(old), 1);
  for (const word of ['Marzipan', 'Liquorice', 'Nutmeg']) {
    store.memoryWrite({ title: 'Recipe', text: word });
    assert.deepEqual([await hits(word), await hits(old)], [1, 0], word);
    old = word;
  }
});
