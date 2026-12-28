// Stored file links outside the tables: a note brings the necessary cards (even before its watcher catches up),
// the file store can then fetch the bytes on demand, and an unrelated output, checksum or private link stays put.
// Owns: these assertions on two test PCs, their temporary data trees and the fake mesh.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { needBlob } from '../../../src/runtime/devices/sync/blobs.ts';
import { POSITION_NS, PULL_METHOD } from '../../../src/runtime/devices/sync/pull.ts';
import { filesNamed, whoOf, type Ask, type Page } from '../../../src/runtime/devices/sync/serve.ts';
import { announcePane } from '../../../src/runtime/devices/sync/tabs.ts';
import { Blobs } from '../../../src/runtime/files/store.ts';
import { outputCleanup, UNSEEN_MS } from '../../../src/runtime/files/output-cleanup.ts';
import { isOutput, outputName } from '../../../src/runtime/files/tool-outputs.ts';
import { noteBlobs, scanChanged, SMALL_FILE_BYTES } from '../../../src/runtime/knowledge/memory-blobs.ts';
import { KnowledgeStore } from '../../../src/runtime/knowledge/service.ts';
import { getNotes, saveNotes } from '../../../src/runtime/notes/store.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { agent } from '../chat/harness.ts';
import { edit, until, withFolders, withSettings } from './sync-kinds-rig.ts';
import { gate, link, makePc, Net, relink, settle } from './sync-net.ts';

function pcWithData(t: TestContext, net: Net, id: string) {
  const pc = makePc(net, id, { pageSize: 2 });
  const { data, done } = withFolders(pc);
  const { db, clock, services: s } = pc.h;
  const store = withSettings(pc, { profile: { name: id } });
  const memory = new KnowledgeStore({ db, clock, root: path.join(data, 'memory') });
  const files = new Blobs({ db, clock, log: s.log, blobs: s.paths.blobs, missing: (key) => needBlob(s, key) });
  Object.assign(s, { files });
  pc.restart();
  t.after(() => { pc.detach(); done(); });
  const output = async (text: string) => (await files.putOutput(Buffer.from(text), outputName('shell.exec'))).id;
  return Object.assign(pc, { data, store, memory, files, output });
}

function pair(t: TestContext) {
  const net = new Net();
  const a = pcWithData(t, net, 'dev_a'), b = pcWithData(t, net, 'dev_b');
  const pages = () => net.calls.filter((call) => call.from === a.id && call.to === b.id && call.method === 'rows').map((call) => call.params as Page);
  return { net, a, b, pages };
}

const pinned = (pc: ReturnType<typeof pcWithData>, id: string) => new KvRepo(pc.h.db).has('files.shared-output', id);

async function clean(pc: ReturnType<typeof pcWithData>, onRemoval?: (id: string) => Promise<void>): Promise<number> {
  pc.h.clock.advance(UNSEEN_MS + 1);
  return outputCleanup({
    db: pc.h.db, clock: pc.h.clock, settingsFile: path.join(pc.data, 'settings.json'),
    files: { remove: async (id, also) => { await onRemoval?.(id); return pc.files.remove(id, also); } },
    forget: (id) => pc.sync.core.feed.forget('files', id),
    notesKnown: () => true, keepsAll: () => false,
  }).run(Number.MAX_SAFE_INTEGER);
}

test('an offline PC reuses a link: replacing the original note cannot lose the only copy before the first read', async (t) => {
  const { net, a, b } = pair(t);
  const text = 'only one copy of this answer', id = await a.output(text), unused = await a.output('private answer');
  for (const pc of [a, b]) pc.h.org.add(agent('ag_mara', 'Mara', { deviceId: 'dev_b' }));
  const [x, y] = ['First', 'Second'].map((title) => a.h.chats.create({ title, agentIds: ['ag_mara'], createdBy: 'human' }).id);
  const body = 'See _/files/' + id + '_';
  saveNotes(a.h.services, x, body, 'human');
  link(a, b);
  await b.sync.catchUp(a.id);
  assert.equal(getNotes(b.h.services, x).text, body);
  assert.ok(b.files.get(id) && !existsSync(b.files.path(id)), 'the other PC has only the card');
  assert.equal(b.files.get(unused), undefined);
  assert.ok(!pinned(a, unused) && !pinned(b, id), 'the private answer has not been shared and the mark itself did not travel');

  net.up = false;
  saveNotes(b.h.services, y, body, 'human');
  saveNotes(a.h.services, x, 'replaced', 'human');
  await settle();
  assert.equal(getNotes(a.h.services, y).text, '');
  a.restart();
  await a.sync.core.looked;
  await settle();
  assert.equal(await clean(a), 1, 'only the private output goes, even past the grace period for unjournalled outputs');
  assert.ok(!a.files.get(unused) && !existsSync(a.files.path(unused)));
  assert.ok(pinned(a, id) && isOutput(a.h.db, id), 'a local reference, not a promotion to an ordinary file');
  const who = whoOf(a.sync.core.peer(b.id)!, b.sync.core.peer(a.id)!);
  const seq = a.sync.core.feed.get('files', id)!.seq, epoch = a.sync.core.feed.epoch();
  const ordinary = await a.sync.core.serve({ who, epoch, after: seq - 1 }, b.id);
  assert.ok(ordinary.next >= seq && !ordinary.rows.some((row) => row.id === id), 'no ordinary broadcast');
  new KvRepo(a.h.db).delete(POSITION_NS, b.id);
  net.up = true;
  relink(net);
  await settle();
  await a.sync.catchUp(b.id);
  await b.sync.catchUp(a.id);
  assert.equal(getNotes(a.h.services, y).text, body);
  assert.equal(getNotes(b.h.services, x).text, 'replaced');
  assert.ok(pinned(a, id) && !pinned(b, id));
  assert.equal(existsSync(b.files.path(id)), false);
  assert.equal(Buffer.from(await b.files.read(id)).toString(), text);
});

test('a direct media card during retirement and an explicit retry both keep the bytes on the answering PC', async (t) => {
  const { a, b } = pair(t);
  const media = await a.output('media'), retry = await a.output('retry');
  link(a, b);
  await settle();
  assert.ok(!pinned(a, media) && !pinned(a, retry));
  const who = whoOf(a.sync.core.peer(b.id)!, b.sync.core.peer(a.id)!);
  const page = await a.sync.core.serve({ who, retry: [['files', retry]] }, b.id);
  assert.ok(page.rows.some((row) => row.k === 'files' && row.id === retry) && pinned(a, retry));
  let sent: string | undefined;
  const removed = await clean(a, async (id) => {
    if (id === media) sent = (await a.sync.item(id))?.id; // after NamedFiles read, before the final ownership check
  });
  assert.equal(sent, media);
  assert.equal(removed, 0);
  for (const id of [media, retry]) assert.ok(pinned(a, id) && existsSync(a.files.path(id)));
});

test('cleanup during a card read cannot invalidate the answer, and retired files no longer yield cards', async (t) => {
  const { a, b } = pair(t);
  const sent = await a.output('being read'), gone = await a.output('not shared');
  link(a, b);
  await settle();
  const who = whoOf(a.sync.core.peer(b.id)!, b.sync.core.peer(a.id)!);
  const ask = (id: string) => a.sync.core.serve({ who, retry: [['files', id]] }, b.id);
  const files = a.sync.core.kinds.get('files')!;
  let removed = -1;
  a.sync.core.kinds.set('files', { ...files, read: async (id) => {
    const card = await files.read(id);
    if (id === sent) removed = await clean(a);
    return card;
  } });
  const reply = await ask(sent);
  assert.equal(removed, 1);
  assert.ok(reply.rows.some((row) => row.id === sent) && existsSync(a.files.path(sent)));
  assert.ok(!a.files.get(gone) && !existsSync(a.files.path(gone)));
  assert.ok(!(await ask(gone)).rows.some((row) => row.id === gone));
  assert.equal(await a.sync.item(gone), undefined);
});

test('a failed local reference stops both an answer by key and a direct media card', async (t) => {
  const { a, b } = pair(t);
  const id = await a.output('still private');
  link(a, b);
  await settle();
  const who = whoOf(a.sync.core.peer(b.id)!, b.sync.core.peer(a.id)!);
  a.h.db.exec("CREATE TEMP TRIGGER fail_pin BEFORE INSERT ON kv WHEN NEW.ns = 'files.shared-output' BEGIN SELECT RAISE(ABORT, 'pin failed'); END");
  await assert.rejects(a.sync.core.serve({ who, retry: [['files', id]] }, b.id), /pin failed/);
  await assert.rejects(a.sync.item(id), /pin failed/);
  assert.ok(!pinned(a, id));
});

test('a later memory link brings only the named card; opening by id on the other PC gets the full answer', async (t) => {
  const { net, a, b, pages } = pair(t);
  const text = 'complete tool answer\n'.repeat(1000);
  const id = await a.output(text), unused = await a.output('unused');
  link(a, b);
  await b.sync.catchUp(a.id);
  assert.equal(b.files.get(id), undefined);
  assert.ok(net.calls.some((call) => call.method === PULL_METHOD && call.from === b.id && (call.params as Ask).after! >= a.sync.core.feed.get('files', id)!.seq));
  const body = 'See /files/' + id;
  const note = a.memory.memoryWrite({ title: 'Result', text: body });
  relink(net);
  await until(() => b.memory.memoryRead(note.path)?.text === body);
  await settle();
  assert.equal(b.memory.memoryRead(note.path)?.text, body);
  const sent = pages().find((page) => page.rows.some((row) => row.id === 'data:memory/' + note.path))!;
  const order = sent.rows.map((row) => row.id);
  assert.ok(order.includes(id) && order.indexOf(id) < order.indexOf('data:memory/' + note.path));
  assert.equal(b.files.get(unused), undefined);
  assert.equal(existsSync(b.files.path(id)), false, 'no bytes until opened');
  assert.equal(Buffer.from(await b.files.read(id)).toString(), text);
});

test('large indexed and unindexed wide notes keep the first read possible even after the sender replaces them', async (t) => {
  const { net, a, b } = pair(t);
  const large = await a.output('large note result'), wide = await a.output('wide note result');
  const root = path.join(a.data, 'memory');
  mkdirSync(root, { recursive: true });
  const indexed = Buffer.from(' '.repeat(SMALL_FILE_BYTES) + '_/files/' + large + '_');
  writeFileSync(path.join(root, 'large.md'), indexed);
  noteBlobs(a.h.db, 'large.md', indexed, a.h.clock.now());
  // An unindexed note at startup. Its id also straddles the first 256 KiB read.
  const unindexed = Buffer.from(' '.repeat(128 * 1024 - 24) + '_/files/' + wide + '\u3000' + ' '.repeat(SMALL_FILE_BYTES / 2), 'utf16le');
  writeFileSync(path.join(root, 'wide.md'), unindexed);
  a.restart();
  link(a, b);
  const notes = ['large.md', 'wide.md'];
  await until(() => notes.every((name) => existsSync(path.join(b.data, 'memory', name))));
  await settle();
  for (const id of [large, wide]) {
    assert.ok(b.files.get(id) && !existsSync(b.files.path(id)), 'only the card arrived');
    assert.ok(pinned(a, id));
  }

  net.up = false;
  for (const name of notes) {
    writeFileSync(path.join(root, name), 'changed');
    noteBlobs(a.h.db, name, 'changed', a.h.clock.now());
  }
  assert.equal(await clean(a), 0);
  net.up = true;
  relink(net);
  await b.sync.catchUp(a.id);
  assert.equal(Buffer.from(await b.files.read(large)).toString(), 'large note result');
  assert.equal(Buffer.from(await b.files.read(wide)).toString(), 'wide note result');
});

for (const edit of [false, true]) test('a held note arrives with all six cards before the first full pull finishes' + (edit ? ' even after a rewrite' : ''), async (t) => {
  const { a, b } = pair(t);
  const end = gate();
  t.after(end.open);
  await b.sync.core.looked;
  const files = b.sync.core.kinds.get('file')!;
  const refresh = files.refresh!;
  files.refresh = async (changed) => { await end.passed; await refresh(changed); };
  const ids: string[] = [];
  for (let i = 0; i < 6; i++) ids.push(await a.output('answer ' + i));
  const text = ids.map((id) => '/files/' + id).join('\n');
  const note = a.memory.memoryWrite({ title: 'Held', text });
  a.restart();
  await a.sync.core.looked;
  const body = edit ? 'Rewritten\n' + text : text;
  const seen: boolean[] = [];
  b.sync.core.onPulled(() => seen.push(b.memory.memoryRead(note.path)?.text === body && ids.every((id) => b.files.get(id))));
  link(a, b);
  const pulled = b.sync.core.pull(a.id);
  const held = () => new KvRepo(b.h.db).get<{ scan?: number[] }>(POSITION_NS, a.id)?.scan;
  await until(() => !!held());
  assert.ok(held());
  assert.deepEqual(seen, []);
  // The replacement starts at zero, so the first two answers can both end at offset two.
  const core = a.sync.core, serve = core.serve.bind(core);
  let changed = false;
  if (edit) core.serve = async (ask, id) => {
    const page = await serve(ask, id);
    if (!changed && page.skipped?.some(([kind, key]) => kind === 'memory-links' && key.startsWith('2f:'))) {
      changed = true;
      writeFileSync(path.join(a.data, 'memory', note.path), body);
      const writes: Promise<void>[] = [];
      await core.kinds.get('file')!.refresh!((...args) => { writes.push(core.touch(...args)); });
      await Promise.all(writes);
    }
    return page;
  };
  end.open();
  assert.ok(await pulled);
  assert.equal(changed, edit);
  assert.equal(seen[0], true);
});

test('startup before indexing, with a stale index too: the current notes bring their cards over multiple small pages', async (t) => {
  const { net, a, b, pages } = pair(t);
  const stale = await a.output('old version');
  const first = a.memory.memoryWrite({ title: 'Old', text: '/files/' + stale });
  const ids: string[] = [];
  for (let n = 0; n < 7; n++) ids.push(await a.output('answer ' + n));
  const root = path.join(a.data, 'memory');
  mkdirSync(root, { recursive: true });
  writeFileSync(path.join(root, first.path), ids.slice(0, 6).map((id) => '/files/' + id).join('\n'));
  writeFileSync(path.join(root, 'new.md'), 'See /files/' + ids[6]);
  a.restart();
  link(a, b);
  await until(() => Boolean(b.memory.memoryRead(first.path) && b.memory.memoryRead('new.md')));
  await settle();
  assert.ok(b.memory.memoryRead(first.path) && b.memory.memoryRead('new.md'));
  assert.deepEqual(ids.filter((id) => !b.files.get(id)), []);
  assert.equal(b.files.get(stale), undefined);
  assert.ok(ids.every((id) => pinned(a, id)) && !pinned(a, stale), 'each batch pins exactly the cards it sends');
  assert.ok(pages().every((page) => page.rows.filter((row) => row.k === 'files').length <= 2));
  const continuation = pages().flatMap((page) => page.skipped ?? []).find(([kind]) => kind === 'memory-links');
  assert.ok(continuation);
  const member = makePc(net, 'dev_c');
  t.after(() => member.detach());
  link(a, member, 'person_c');
  await settle();
  const who = whoOf(a.sync.core.peer(member.id)!, member.sync.core.peer(a.id)!);
  const reply = await a.sync.core.serve({ who, retry: [continuation] }, member.id);
  assert.ok(!reply.rows.some((row) => ids.includes(row.id) || row.k === 'file'), 'the continuation grants no access');
});

test('a note the other PC fails to write every time holds up no later note', async (t) => {
  const { a, b } = pair(t);
  const root = path.join(a.data, 'memory');
  mkdirSync(root, { recursive: true });
  const ids: string[] = [];
  for (let n = 0; n < 6; n++) ids.push(await a.output('answer ' + n));
  writeFileSync(path.join(root, 'big.md'), ids.slice(0, 2).map((id) => '/files/' + id).join('\n')); // as many cards as one answer looks up
  const later = new Map(ids.slice(2).map((id, n) => ['data:memory/later-' + n + '.md', id] as const));
  for (const [key, id] of later) writeFileSync(path.join(a.data, key.slice('data:'.length)), 'See /files/' + id);
  a.restart();
  link(a, b);
  await until(() => [...later.keys()].every((key) => existsSync(path.join(b.data, key.slice('data:'.length)))));
  await settle();
  // The same list once more from the start, answer by answer, for a PC that never gets big.md written.
  const who = whoOf(a.sync.core.peer(b.id)!, b.sync.core.peer(a.id)!), epoch = a.sync.core.feed.epoch(), latest = a.sync.core.feed.latest();
  const big = 'data:memory/big.md', cards = new Set<string>(), notes = new Set<string>();
  let after = 0, failures = 0, waiting: Array<[string, string]> = [['file', big]];
  for (let round = 0; notes.size < later.size || after < latest; round++) {
    assert.ok(round < 100, 'the later notes arrive in a bounded number of answers');
    const page = await a.sync.core.serve({ who, epoch, after, retry: waiting.slice(0, 2) }, b.id);
    after = page.next;
    const failed: typeof waiting = [];
    for (const row of page.rows) {
      if (row.k === 'files') cards.add(row.id);
      if (row.k === 'file' && row.id === big) { failures++; failed.push(['file', big]); }
      if (row.k !== 'file' || !later.has(row.id)) continue;
      assert.ok(cards.has(later.get(row.id)!), 'the card is ahead of its note');
      notes.add(row.id);
    }
    const next = [...waiting.slice(2), ...failed, ...page.skipped ?? []]; // as position.ts keeps them: in order, each once
    waiting = next.filter((pair, at) => next.findIndex((other) => String(other) === String(pair)) === at);
  }
  assert.ok(failures > 1, 'big.md was asked for again meanwhile');
});

test('a note that cannot be read just now stays behind without its row, then comes with its card', async (t) => {
  const { a, b } = pair(t);
  const id = await a.output('answer'), key = 'data:memory/note.md';
  const file = path.join(a.data, 'memory', 'note.md'), aside = path.join(a.data, 'aside.md');
  link(a, b);
  await settle();
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, 'See /files/' + id);
  a.restart();
  await a.sync.core.looked;
  await settle();
  const who = whoOf(a.sync.core.peer(b.id)!, b.sync.core.peer(a.id)!), epoch = a.sync.core.feed.epoch();
  const { seq } = a.sync.core.feed.get('file', key)!;
  renameSync(file, aside);
  const without = await a.sync.core.serve({ who, epoch, after: seq - 1 }, b.id);
  assert.ok(without.next >= seq && !without.rows.some((row) => row.id === key || row.id === id));
  assert.deepEqual(without.skipped?.map(([kind, value]) => [kind, value.replace(/[a-f0-9]{64}/, 'sha')]), [['memory-links', '0:sha:' + key]]);
  renameSync(aside, file);
  const tail = without.skipped![0][1].replace(/^0:/, '1000000:'); // seven digits: already past the last link
  const last = await a.sync.core.serve({ who, epoch, after: without.next, retry: [['memory-links', tail]] }, b.id);
  assert.ok(last.rows.some((row) => row.id === key), 'a large continuation still finishes its note');
  const page = await a.sync.core.serve({ who, epoch, after: without.next, retry: without.skipped }, b.id);
  const order = page.rows.map((row) => row.id);
  assert.ok(order.includes(id) && order.indexOf(id) < order.indexOf(key));
  assert.equal(page.skipped, undefined);
});

test('a folder renamed while the app was closed: its notes keep their times and still bring their cards', async (t) => {
  const { a, b } = pair(t);
  const id = await a.output('answer'), root = path.join(a.data, 'memory');
  await a.sync.core.looked; // A closed app has no startup scan holding the folder open on Windows.
  mkdirSync(path.join(root, 'before'), { recursive: true });
  writeFileSync(path.join(root, 'before', 'note.md'), 'See /files/' + id);
  await scanChanged(a.h.db, root, Date.now() + 60_000); // the pass has seen all there is
  renameSync(path.join(root, 'before'), path.join(root, 'after'));
  await scanChanged(a.h.db, root, Date.now() + 120_000); // the next start, whatever it finds
  a.restart();
  link(a, b);
  await until(() => existsSync(path.join(b.data, 'memory', 'after', 'note.md')));
  await settle();
  assert.ok(existsSync(path.join(b.data, 'memory', 'after', 'note.md')) && b.files.get(id));
});

test('a logo, avatar and media tab bring their cards, but not a checksum in a website address', async (t) => {
  const { net, a, b } = pair(t);
  link(a, b);
  await settle();
  const logoFileId = await a.output('logo'), avatarFileId = await a.output('avatar');
  const fileId = await a.output('media'), other = await a.output('a checksum');
  edit(a, { profile: { avatarFileId, logoFileId } });
  const tabs = [{ id: 'media:' + fileId, panel: 'media', fileId }, { id: 'web-a', url: 'https://example.test/' + other }];
  writeFileSync(path.join(a.data, 'side-tabs.json'), JSON.stringify({ version: 2, spaces: { global: { tabs } } }));
  announcePane(a.h.services);
  await b.sync.catchUp(a.id);
  assert.deepEqual([logoFileId, avatarFileId, fileId, other].map((id) => Boolean(b.files.get(id))), [true, true, true, false]);
  const profile = { k: 'settings', id: 'profile', l: 1, by: a.id, at: 1, s: { value: { avatarFileId } } };
  assert.deepEqual(filesNamed(profile, false), [], 'another CEO does not take this avatar');
  assert.deepEqual(filesNamed({ ...profile, id: 'profile.logoFileId', s: { value: logoFileId } }, false), [logoFileId]);
  assert.deepEqual(filesNamed({ ...profile, k: 'file', s: { sha: other, size: 10 } }), []);
  assert.deepEqual(filesNamed({ ...profile, k: 'tabs', s: { tabs } }), [fileId]);
});
