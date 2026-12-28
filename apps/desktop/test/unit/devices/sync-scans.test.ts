// The passes through the data files (devices/sync/kinds/files.ts, kinds/scans.ts) when many are asked for at once, as when
// Windows lost the names of what changed: one runs and one waits, and nothing saved while one runs is lost. What is
// saved, removed or accepted then lies in a part that pass is past already, so only the next one can find it. A pass ends
// with the sync, and what it has not told of by then is told after the next start.
// Owns: these assertions. Never: a real folder watcher or another PC (sync-files*.test.ts).

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { hashState } from '../../../src/runtime/devices/sync/apply.ts';
import { securityTopics } from '../../../src/runtime/security/topics.ts';
import { filesKind, type WatcherTap } from '../../../src/runtime/devices/sync/kinds/files.ts';
import type { Changed } from '../../../src/runtime/devices/sync/kinds/kind.ts';
import { scanLine } from '../../../src/runtime/devices/sync/kinds/scans.ts';
import { makePc, Net } from './sync-net.ts';
import { settled, withFolders, withSettings } from './sync-kinds-rig.ts';

/** What the data folder's watcher names when it lost what changed: every entry, nothing below it. */
const ENTRIES = ['theme.css', 'prompts', 'modes', 'agents', 'memory', 'connectors', 'security'];
/** A pass begins at theme.css and ends at the skills. */
const [FIRST, MIDDLE, LAST] = ['theme.css', 'prompts/x.md', 'skills/s/SKILL.md'];

/** Where a data file of the rig's PC lies, and one saved there. */
type Folders = ReturnType<typeof withFolders>;
const fileIn = (folders: Folders, rel: string) => path.join(rel.startsWith('skills/') ? folders.workspace : folders.data, ...rel.split('/'));
const saveIn = (folders: Folders, rel: string, text: string) => { const file = fileIn(folders, rel); mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, text); };

/** One PC's data files with the watcher's tap in the test's hand, and time that passes only when the test says so. */
async function watched(t: TestContext) {
  const pc = makePc(new Net(), 'dev_a');
  const folders = withFolders(pc);
  withSettings(pc, { profile: { name: pc.id } }); // Trust AI mode, which takes an edited security text over
  pc.detach(); // its own looks stay out of this
  t.after(() => { folders.done(); pc.h.db.close(); });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const save = (rel: string, text: string) => saveIn(folders, rel, text);
  const remove = (rel: string) => rmSync(fileIn(folders, rel), { recursive: true });
  let notify!: Parameters<WatcherTap>[0];
  const kind = filesKind(pc.h.services, { tap: (listener) => { notify = listener; return () => {}; } });
  const heard: string[] = [];
  t.after(kind.listen!((_, key, gone) => heard.push(`${gone ? 'gone ' : ''}${key.slice('data:'.length)}`)));
  /** The watcher names these, and the second in which the kind gathers them is over. */
  const named = (...rels: string[]) => { for (const rel of rels) { const [name, ...parts] = rel.split('/'); notify(name, parts.length ? parts : undefined); } t.mock.timers.tick(1000); };
  /** One pass over everything; `during` runs once, at the first change it finds. */
  const pass = async (during: () => void = () => {}): Promise<string[]> => {
    const found: string[] = [];
    await kind.refresh!((_, key) => { if (found.push(key.slice('data:'.length)) === 1) during(); });
    return found;
  };
  /** How often MIDDLE was looked at: once in each whole pass, as long as it stays as it is. */
  let looked = 0;
  const get = pc.h.db.get.bind(pc.h.db);
  pc.h.db.get = ((sql: string, params: unknown[] = []) => { if (params[0] === 'sync.files' && params[1] === MIDDLE) looked++; return get(sql, params as never); }) as typeof get;
  for (const rel of [FIRST, MIDDLE, LAST]) save(rel, 'as it was');
  await pass();
  return { pc, kind, heard, save, remove, named, pass, looked: () => looked };
}

/** Until `check` holds, at most 10 s – without a timer, those stand still here. */
async function until(check: () => boolean): Promise<void> {
  for (const end = Date.now() + 10_000; !check() && Date.now() < end;) await new Promise((go) => { setImmediate(go); });
}

test('46 seconds of lost names while a pass runs: one more pass, and a look asked for among them ends with it', async (t) => {
  const { kind, save, named, pass, looked } = await watched(t);
  save(FIRST, 'red');
  const before = looked();
  let look!: Promise<void>;
  await pass(() => { // this pass is at its first file
    for (let second = 0; second < 46; second++) {
      named(...ENTRIES);
      if (second === 20) look = kind.refresh!(() => {});
    }
  });
  await look;
  assert.equal(looked() - before, 2, 'the one that ran and the one that waited');
  for (let i = 0; i < 50; i++) await new Promise((go) => { setImmediate(go); });
  assert.equal(looked() - before, 2, 'and none behind them');
});

test('what is saved, removed or accepted where a running pass is past already is found by the next one', async (t) => {
  const { pc, heard, save, remove, named, pass } = await watched(t);
  const rule = 'security/trust/publish.md';
  save(rule, 'I post drafts only.\n');
  const topics = securityTopics(pc.h.services); // what is there is accepted
  await pass();
  save(LAST, 'new');
  assert.deepEqual(await pass(() => {
    named(...ENTRIES); // one waits that will look at everything
    save(FIRST, 'red');
    remove(MIDDLE);
    save(rule, 'I post nothing.\n');
    topics.reconcile();
    named(FIRST, MIDDLE, rule);
  }), [LAST]);
  await until(() => heard.length >= 3);
  assert.deepEqual(heard.sort(), [`gone ${MIDDLE}`, rule, FIRST]);
});

test('a look asked for while a pass runs finds what was saved before the asking, also what nothing named', async (t) => {
  const { save, pass } = await watched(t);
  save(LAST, 'new');
  let look!: Promise<string[]>;
  await pass(() => { save(FIRST, 'red'); look = pass(); });
  assert.deepEqual(await look, [FIRST]);
});

test('a change is handed on before the next file is looked at: an app that closes in a pass has noted what the pass found', async (t) => {
  const { pc, kind, save } = await watched(t);
  const kv = new KvRepo(pc.h.db);
  const both = ['memory/a.md', 'memory/b.md'];
  for (const rel of both) save(rel, 'new');
  const known: number[] = [];
  await kind.refresh!(() => known.push(both.filter((rel) => kv.has('sync.files', rel)).length));
  assert.deepEqual(known, [1, 2]);
});

test('the sync stops while a pass runs and one waits: neither looks at another file, and the next start tells of the rest', async (t) => {
  const pc = makePc(new Net(), 'dev_a');
  const folders = withFolders(pc);
  t.after(() => { pc.detach(); folders.done(); pc.h.db.close(); });
  const rels = [FIRST, MIDDLE, 'prompts/y.md', LAST]; // two in one folder: the sync stops at the one read first
  /** Those the change list holds with this text: what the other PCs hear of. */
  const told = (text: string) => {
    const { feed, kinds } = pc.sync.core;
    const h = hashState(kinds.get('file')!, { sha: createHash('sha256').update(text).digest('hex'), size: text.length });
    return rels.filter((rel) => feed.get('file', `data:${rel}`)?.h === h);
  };
  const start = async () => { pc.restart(); await pc.sync.core.looked; await settled(); };
  for (const rel of rels) saveIn(folders, rel, 'as it was');
  await start();
  assert.deepEqual(told('as it was'), rels);

  for (const rel of rels) saveIn(folders, rel, 'new');
  let waits: Promise<void> | undefined;
  let stopped = false;
  const late: unknown[] = [];
  const { get, all } = pc.h.db;
  const seen = (params: unknown[]) => {
    if (params[0] !== 'sync.files') return;
    if (stopped) late.push(params[1]);
    if (waits || !String(params[1]).startsWith('prompts/')) return;
    waits = pc.sync.core.kinds.get('file')!.refresh!(() => {});
    setImmediate(() => { pc.detach(); stopped = true; }); // FIRST is told of by then, this one is being read
  };
  pc.h.db.get = ((sql: string, params: unknown[] = []) => { seen(params); return get.call(pc.h.db, sql, params as never); }) as typeof get;
  pc.h.db.all = ((sql: string, params: unknown[] = []) => { seen(params); return all.call(pc.h.db, sql, params as never); }) as typeof all;
  pc.restart();
  await until(() => stopped);
  await waits;
  Object.assign(pc.h.db, { get, all });
  assert.deepEqual(late, []);
  assert.deepEqual(told('new'), [FIRST]);

  await start();
  assert.deepEqual(told('new'), rels);
});

test('a folder that is gone reports its own files, none of a folder whose name begins alike', async (t) => {
  const { pc, heard, save, remove, named, pass } = await watched(t);
  const names = ['a', 'a-b', 'a.b', 'a0', 'a b', 'ab', 'ä', 'a🚀'];
  for (const name of names) save(`memory/${name}/x.md`, 'draft');
  save('memory/a/🚀/ä.md', 'draft');
  await pass();
  for (const name of names) remove(`memory/${name}`);
  const asked: Array<[string, unknown[]]> = [];
  const all = pc.h.db.all.bind(pc.h.db);
  pc.h.db.all = ((sql: string, params: unknown[] = []) => { asked.push([sql, params]); return all(sql, params as never); }) as typeof all;
  named('memory/a');
  await until(() => heard.length >= 2);
  assert.deepEqual(heard.sort(), ['gone memory/a/x.md', 'gone memory/a/🚀/ä.md']);
  const [[sql, params]] = asked.filter(([text]) => text.includes('FROM kv'));
  const plan = all<{ detail: string }>(`EXPLAIN QUERY PLAN ${sql}`, params as never).map((row) => row.detail);
  assert.ok(plan.length > 0 && plan.filter((step) => step.includes(' kv ')).every((step) => /key[=><]/.test(step)), `it reads only that folder's rows: ${plan.join(' | ')}`);
});

test('the line of passes: one waits, it takes a folder once, and who asked first for it hears of it', async () => {
  const order: string[] = [];
  const steps: Array<() => void> = [];
  const ask = scanLine((root, changed) => new Promise((go) => { order.push(root); changed('file', root); steps.push(go); }));
  const told: string[] = [];
  const by = (name: string): Changed => (_, root) => { told.push(`${name}: ${root}`); };
  const [watcher, look] = [by('watcher'), by('look')];
  const step = async () => { steps.shift()?.(); await new Promise((go) => { setImmediate(go); }); };

  const over: string[] = [];
  void ask(['memory'], watcher).then(() => over.push('first'));
  await step();
  void ask(['agents/a', 'agents/b', 'agents-old'], watcher).then(() => over.push('second'));
  void ask(['memory', 'agents'], look).then(() => over.push('look'));
  void ask(['agents/c', 'memory/x', 'agents'], watcher).then(() => over.push('third'));
  assert.deepEqual(order, ['memory'], 'the one that runs takes nothing more');
  await step();
  assert.deepEqual(over, ['first']);
  void ask(['memory'], watcher).then(() => over.push('behind'));
  for (let i = 0; i < 5; i++) await step();
  assert.deepEqual(order.slice(1), ['agents/a', 'agents/b', 'agents-old', 'memory', 'agents', 'memory']);
  assert.deepEqual(told.slice(1), ['watcher: agents/a', 'watcher: agents/b', 'watcher: agents-old', 'look: memory', 'look: agents', 'watcher: memory']);
  assert.deepEqual(over, ['first', 'second', 'look', 'third'], 'nobody is answered before what they asked for was looked at');
  await step();
  assert.equal(over.at(-1), 'behind');
});

test('the line of passes: folders below one asked for later by the same go with it', async () => {
  const order: string[] = [];
  const ask = scanLine(async (root) => { order.push(root); });
  const changed: Changed = () => {};
  void ask(['agents/a', 'agents/b/c', 'agents-old'], changed);
  await ask(['agents'], changed);
  assert.deepEqual(order, ['agents-old', 'agents']);
});

test('the line of passes: a folder that cannot be read takes none of the others along, and the next pass runs', async () => {
  const order: string[] = [];
  const ask = scanLine(async (root) => { order.push(root); if (root === 'agents') throw new Error('no such drive'); });
  const changed: Changed = () => {};
  void ask(['agents', 'memory'], changed).catch(() => {});
  await assert.rejects(ask(['modes'], changed), /no such drive/);
  assert.deepEqual(order, ['agents', 'memory', 'modes']);
  await ask(['memory'], changed);
  assert.equal(order.length, 4);
});
