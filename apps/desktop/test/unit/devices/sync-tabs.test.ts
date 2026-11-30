// The side pane as units of the version-vector sync (devices/sync/kinds/tabs.ts, tabs-map.ts; B-076), on the rig's
// devices: a space travels in its shared form – A's websites arrive on B as 'remote' panels of A, A's file tabs with
// device A – and back to its local form on A; a change goes once and an unchanged space sends nothing; closing A's website
// on B closes it on A, also when B's copy lost against A's later change; a copy that does not name A's own new website
// leaves it in place (and it travels back); a PC that joins keeps its own websites and a space only it had reaches the
// other; an employee's PC gets nothing; a website closed on B while apart stays closed; a path too long to travel stays on
// its own PC. The phone reads the PC's spaces with its websites as 'remote' panels and writes them back.
// Owns: these assertions only. Never: network, Electron.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { announcePane, paneTabs, setPaneTabs } from '../../../src/runtime/devices/sync/tabs.ts';
import { localId, sharedId, sharedSpace } from '../../../src/runtime/devices/sync/tabs-map.ts';
import type { SideSpaces } from '../../../src/shared/api/workspace-browser.ts';
import { link, makePc, Net, relink, settle, unitCalls, type Pc } from './sync-net.ts';
import { withFolders } from './sync-kinds-rig.ts';

type TabPc = Pc & { dir: string; done(): void };

/** A device with a data folder (its side-tabs.json), its sync started again so the pane's kind is on. */
function withPane(net: Net, id: string, spaces?: SideSpaces): TabPc {
  const pc = makePc(net, id);
  const folders = withFolders(pc);
  if (spaces) write({ dir: folders.data }, spaces);
  pc.restart();
  return Object.assign(pc, { dir: folders.data, done: folders.done });
}

const fileOf = (pc: { dir: string }) => path.join(pc.dir, 'side-tabs.json');
const write = (pc: { dir: string }, spaces: SideSpaces) => writeFileSync(fileOf(pc), `${JSON.stringify({ version: 2, spaces }, null, 1)}\n`);
const read = (pc: { dir: string }): SideSpaces => { try { return (JSON.parse(readFileSync(fileOf(pc), 'utf8')) as { spaces: SideSpaces }).spaces; } catch { return {}; } };
/** The person changed the pane on `pc` at `later` ms after now: the file is written and its watcher announces it. */
const change = (pc: TabPc, spaces: SideSpaces, later = 1) => { pc.h.clock.advance(later); write(pc, spaces); announcePane(pc.h.services); };
const settled = async () => { for (let i = 0; i < 4; i++) await settle(); };

/** Two linked PCs, A (the first) and B (joined A), caught up. */
async function pair(spacesA: SideSpaces, spacesB?: SideSpaces) {
  const net = new Net();
  const a = withPane(net, 'dev_a', spacesA);
  const b = withPane(net, 'dev_b', spacesB);
  link(a, b);
  await settled();
  return { net, a, b, done: () => { a.done(); b.done(); } };
}

const A_SPACES: SideSpaces = {
  global: { shown: 'web-a1', tabs: [
    { id: 'web-a1', url: 'https://a.example/' }, { id: 'tasks', panel: 'tasks' },
    { id: 'file:/x/notes.md', panel: 'file', path: '/x/notes.md' },
  ] },
};

test('A\'s tabs arrive on B as panels of A, and go back to A\'s own form; a change goes once, a look without one sends nothing', async (t) => {
  const { a, b, net, done } = await pair(A_SPACES);
  t.after(done);
  assert.deepEqual(read(b).global, { shown: 'remote:dev_a:web-a1', tabs: [
    { id: 'remote:dev_a:web-a1', panel: 'remote', device: 'dev_a', tab: 'web-a1', url: 'https://a.example/' },
    { id: 'tasks', panel: 'tasks' },
    { id: 'file@dev_a:/x/notes.md', panel: 'file', path: '/x/notes.md', device: 'dev_a' },
  ] }, 'a website of A is a remote panel, A\'s file names A');
  assert.deepEqual(read(a).global, A_SPACES.global, 'A keeps its own form');

  const before = unitCalls(net, 'tabs').length;
  const bGlobal = read(b).global!;
  change(b, { global: { shown: 'file@dev_a:/x/notes.md', tabs: [bGlobal.tabs[2]!, bGlobal.tabs[0]!, bGlobal.tabs[1]!] } }, 500);
  announcePane(b.h.services); // the watcher once more (main's own save of the same content)
  await settled();
  assert.deepEqual(read(a).global, { shown: 'file:/x/notes.md', tabs: [A_SPACES.global!.tabs[2], A_SPACES.global!.tabs[0], A_SPACES.global!.tabs[1]] });
  assert.equal(unitCalls(net, 'tabs').length, before + 1, 'one change, one call; A sends nothing back');
  announcePane(a.h.services);
  await settled();
  assert.equal(unitCalls(net, 'tabs').length, before + 1, 'what A wrote from B\'s copy is no change of A\'s');
});

test('closing A\'s website on B closes it on A – also when B\'s copy lost against A\'s later change', async (t) => {
  const { a, b, net, done } = await pair({ global: { tabs: [{ id: 'web-a1', url: 'https://a.example/' }, { id: 'web-a2', url: 'https://b.example/' }, { id: 'tasks', panel: 'tasks' }] } });
  t.after(done);
  change(b, { global: { tabs: read(b).global!.tabs.filter((tab) => tab.id !== 'remote:dev_a:web-a1') } }, 200);
  await settled();
  assert.deepEqual(read(a).global!.tabs.map((tab) => tab.id), ['web-a2', 'tasks'], 'A closed its own tab');

  net.part(a, b); // apart for a moment: A changes later than B closes web-a2, so B's copy loses – its close still counts
  change(b, { global: { tabs: read(b).global!.tabs.filter((tab) => tab.id !== 'remote:dev_a:web-a2') } }, 100);
  change(a, { global: { tabs: [...read(a).global!.tabs, { id: 'screen', panel: 'screen' }] } }, 900);
  net.together(a, b);
  relink(net);
  await settled();
  assert.deepEqual(read(a).global!.tabs.map((tab) => tab.id), ['tasks', 'screen'], 'the close that lost still closes it, A\'s own change stays');
  assert.deepEqual(read(b).global!.tabs.map((tab) => tab.id), ['tasks', 'screen'], 'and B has A\'s change without the closed tab');
});

test('a newer copy that does not name A\'s own new website leaves it in place, and it travels back', async (t) => {
  const { a, b, net, done } = await pair(A_SPACES);
  t.after(done);
  net.part(a, b);
  change(a, { global: { ...A_SPACES.global!, tabs: [...A_SPACES.global!.tabs, { id: 'web-a3', url: 'https://three.example/' }] } }, 100);
  change(b, { global: { tabs: [{ id: 'screen', panel: 'screen' }, ...read(b).global!.tabs] } }, 900); // B's change is the later one
  net.together(a, b);
  relink(net);
  await settled();
  assert.deepEqual(read(a).global!.tabs.map((tab) => tab.id), ['screen', 'web-a1', 'tasks', 'file:/x/notes.md', 'web-a3'], 'B\'s order, A\'s new tab at the end');
  assert.deepEqual(read(b).global!.tabs.map((tab) => tab.id), ['screen', 'remote:dev_a:web-a1', 'tasks', 'file@dev_a:/x/notes.md', 'remote:dev_a:web-a3']);
});

test('a PC that joins keeps its own websites, a space only it had reaches the other; an employee\'s PC gets no pane', async (t) => {
  const { a, b, done } = await pair(A_SPACES, { global: { tabs: [{ id: 'web-b1', url: 'https://bee.example/' }, { id: 'screen', panel: 'screen' }] }, 'chat:ch_1': { tabs: [{ id: 'notes:ch_1', panel: 'notes', conversationId: 'ch_1' }] } });
  t.after(done);
  assert.deepEqual(read(b).global!.tabs.map((tab) => tab.id), ['remote:dev_a:web-a1', 'tasks', 'file@dev_a:/x/notes.md', 'web-b1'], 'B took A\'s pane (both from before the sync: the older PC\'s) and kept its own website');
  assert.deepEqual(read(a).global!.tabs.map((tab) => tab.id), ['web-a1', 'tasks', 'file:/x/notes.md', 'remote:dev_b:web-b1'], 'which reached A');
  assert.deepEqual(read(a)['chat:ch_1'], { tabs: [{ id: 'notes:ch_1', panel: 'notes', conversationId: 'ch_1' }] }, 'a space only B had reached A');

  const net = new Net();
  const c = withPane(net, 'dev_c', A_SPACES);
  const e = withPane(net, 'dev_e', { global: { tabs: [{ id: 'tasks', panel: 'tasks' }] } });
  t.after(() => { c.done(); e.done(); });
  link(c, e, 'per_lena000001');
  await settled();
  assert.deepEqual(read(e).global!.tabs.map((tab) => tab.id), ['tasks'], 'nothing of the company\'s pane');
  assert.deepEqual(unitCalls(net, 'tabs'), []);
});

test('a website of A closed on B while apart stays closed when A\'s newer pane reaches B first', async (t) => {
  const { a, b, net, done } = await pair({ global: { tabs: [{ id: 'web-a1', url: 'https://a.example/' }, { id: 'tasks', panel: 'tasks' }] } });
  t.after(done);
  net.part(a, b);
  change(b, { global: { tabs: read(b).global!.tabs.filter((tab) => tab.id !== 'remote:dev_a:web-a1') } }, 300);
  change(a, { global: { tabs: [...read(a).global!.tabs, { id: 'screen', panel: 'screen' }] } }, 900);
  net.together(a, b);
  a.sync.engine.online(b.id); // A's newer copy arrives before B's link-up sent anything
  await settled();
  b.sync.engine.online(a.id);
  await settled();
  assert.deepEqual(read(b).global!.tabs.map((tab) => tab.id), ['tasks', 'screen'], 'the closed tab does not come back on B');
  assert.deepEqual(read(a).global!.tabs.map((tab) => tab.id), ['tasks', 'screen'], 'and A closed it');
});

test('a path too long to travel with its PC\'s name stays on its own PC, kept there by every copy', async (t) => {
  const long = `/x/${'d'.repeat(586)}.md`; // 'file:' + 592 fits main's 600 here; 'file@dev_a:' + 592 does not
  const spaces: SideSpaces = { global: { shown: 'tasks', tabs: [{ id: 'web-a1', url: 'https://a.example/' }, { id: 'tasks', panel: 'tasks' }, { id: `file:${long}`, panel: 'file', path: long }] } };
  const { a, b, done } = await pair(spaces);
  t.after(done);
  assert.deepEqual(read(a).global, spaces.global, 'A keeps it after the link-up');
  assert.deepEqual(read(b).global!.tabs.map((tab) => tab.id), ['remote:dev_a:web-a1', 'tasks'], 'B never gets it');
  assert.equal(sharedSpace(spaces.global, 'dev_a').tabs.length, 2, 'it does not travel');
  const onB = read(b).global!.tabs;
  change(b, { global: { shown: 'tasks', tabs: [onB[1]!, onB[0]!] } }, 500);
  await settled();
  assert.deepEqual(read(a).global!.tabs.map((tab) => tab.id), ['tasks', 'web-a1', `file:${long}`], 'B\'s order, the long path kept at the end');
});

test('ids travel both ways: websites, paths with their PC, everything else as it is', () => {
  for (const [id, shared] of [['web-x1', 'remote:me:web-x1'], ['file:C:\\a\\b.txt', 'file@me:C:\\a\\b.txt'], ['folder:/srv', 'folder@me:/srv'], ['media:/v/a.mp4', 'media@me:/v/a.mp4'], ['tasks', 'tasks'], [`media:${'a'.repeat(64)}`, `media:${'a'.repeat(64)}`], ['remote:other:web-y', 'remote:other:web-y'], ['file@other:/z', 'file@other:/z']] as const) {
    assert.equal(sharedId(id, 'me'), shared, id);
    assert.equal(localId(shared, 'me'), id, shared);
  }
  const long = `https://long.example/${'p'.repeat(1600)}`;
  assert.equal(sharedSpace({ tabs: [{ id: 'web-l', url: long }] }, 'me').tabs[0]!.url, 'https://long.example/', 'a long address is shortened to its site (main\'s panel limit)');
});

test('the phone reads the PC\'s spaces with its websites as remote panels and writes them back', (t) => {
  const net = new Net();
  const pc = withPane(net, 'dev_pc');
  t.after(() => pc.done());
  write(pc, { global: { shown: 'web-1', tabs: [{ id: 'web-1', url: 'https://one.example/', by: 'ag_1' }, { id: 'web-2', url: 'https://two.example/' }, { id: 'file:/a.md', panel: 'file', path: '/a.md' }, { id: 'remote:dev_o:web-9', panel: 'remote', device: 'dev_o', tab: 'web-9', url: 'https://other.example/' }] } });
  const pane = paneTabs(pc.h.services);
  assert.equal(pane.device, 'dev_pc');
  assert.deepEqual(pane.spaces.global, { shown: 'remote:dev_pc:web-1', tabs: [
    { id: 'remote:dev_pc:web-1', panel: 'remote', device: 'dev_pc', tab: 'web-1', url: 'https://one.example/', by: 'ag_1' },
    { id: 'remote:dev_pc:web-2', panel: 'remote', device: 'dev_pc', tab: 'web-2', url: 'https://two.example/' },
    { id: 'file:/a.md', panel: 'file', path: '/a.md' },
    { id: 'remote:dev_o:web-9', panel: 'remote', device: 'dev_o', tab: 'web-9', url: 'https://other.example/' },
  ] }, 'the PC\'s own file stays as it is');

  // The phone closes web-2 and the other PC's tab, reorders, opens a new website and a new address it cannot keep.
  const [one, , file] = pane.spaces.global!.tabs;
  setPaneTabs(pc.h.services, { global: { shown: 'remote:dev_pc:web-new', tabs: [file, one, { id: 'remote:dev_pc:web-new', panel: 'remote', device: 'dev_pc', tab: 'web-new', url: 'https://new.example/' }, { id: 'remote:dev_pc:web-bad', panel: 'remote', device: 'dev_pc', tab: 'web-bad', url: 'ftp://no.example/' }] } }, ['remote:dev_pc:web-2', 'remote:dev_o:web-9']);
  assert.deepEqual(read(pc).global, { shown: 'web-new', tabs: [
    { id: 'file:/a.md', panel: 'file', path: '/a.md' },
    { id: 'web-1', url: 'https://one.example/', by: 'ag_1' },
    { id: 'web-new', url: 'https://new.example/' },
  ] }, 'the PC\'s own websites keep their entries; the new one is the PC\'s now');

  // A stale phone copy that does not name a website the PC opened meanwhile leaves it.
  write(pc, { global: { tabs: [...read(pc).global!.tabs, { id: 'web-3', url: 'https://three.example/' }] } });
  setPaneTabs(pc.h.services, { global: { tabs: [{ id: 'tasks', panel: 'tasks' }] } }, []);
  assert.deepEqual(read(pc).global!.tabs.map((tab) => tab.id), ['tasks', 'web-1', 'web-new', 'web-3']);
});
