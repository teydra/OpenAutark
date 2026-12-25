// 24.12.2026 (5.1.25): a plan one CEO keeps to themselves ("Only me") between the PCs of a company with two CEOs. It goes to
// that CEO's own PCs alone; one that had been with the others is withdrawn from them, with the login they copied. Whatever
// they changed before they heard, and whatever comes back from there or from an older app, never takes it from its owner.
// Owns: these assertions on a fake mesh. Never: a real login, account or company.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rm } from 'node:fs/promises';
import type { Account } from '../../../src/shared/model/providers.ts';
import type { Page } from '../../../src/runtime/devices/sync/pull.ts';
import { at, ceos, company, everyone, HOST, hostsAlone, ID, LENA, MAIL, olderApp, onlyMe, plan, removeAt, repo, rowOf, save, settled, signedIn, version } from './only-me-rig.ts';
import { limits } from './sync-kinds-rig.ts';

test('a plan of one CEO alone reaches their own second PC and never another CEO\'s: no row and no name of it', async () => {
  const c = company();
  await settled();
  save(c.host, onlyMe(5));
  await settled();
  hostsAlone(c, 'new');
  save(c.host2, { ...onlyMe(5), label: 'Work' }); // a change made on the other own PC
  await settled();
  hostsAlone(c, 'renamed');
  assert.equal(at(c.host)?.label, 'Work');
  const there = c.net.calls.filter((call) => call.to === c.lena.id || call.to === c.lena2.id);
  assert.doesNotMatch(JSON.stringify(there), new RegExp(MAIL));

  save(c.lena, { ...onlyMe(6, LENA), id: 'acc_hers', email: 'lena@example.com' }); // the other way round
  await settled();
  assert.deepEqual([c.host, c.host2, c.lena2].map((pc) => Boolean(repo(pc).get('acc_hers'))), [false, false, true]);
});

test('"CEOs" is with both, "Only me" takes it off the other CEO\'s PCs, "CEOs" and "Everyone" bring it back', async () => {
  const c = company();
  await settled();
  save(c.host, ceos());
  await settled();
  for (const pc of [c.host2, c.lena, c.lena2]) assert.equal(at(pc)?.thisPcOnly, true, `${pc.id} has it`);
  save(c.host, onlyMe(10));
  await settled();
  hostsAlone(c, 'withdrawn');
  save(c.host, ceos(20));
  await settled();
  for (const pc of [c.host2, c.lena, c.lena2]) assert.deepEqual(at(pc)?.onlyFor, { was: HOST, at: 20 }, `${pc.id} has it again`);
  save(c.host, onlyMe(30));
  await settled();
  hostsAlone(c, 'withdrawn again');
  save(c.host, everyone(40));
  await settled();
  for (const pc of [c.host2, c.lena, c.lena2]) assert.equal(at(pc)?.thisPcOnly, undefined, `${pc.id} has it, for everyone`);
});

test('a withdrawal that comes by the other CEO\'s PC takes nothing from the owner\'s second PC, which had not heard yet', async () => {
  const c = company();
  await settled();
  save(c.host, ceos());
  await settled();
  c.part(c.host, c.host2);
  save(c.host, onlyMe(10));
  await settled();
  assert.equal(at(c.lena), undefined, 'withdrawn there');
  assert.equal(at(c.host2)?.label, 'Codex', 'the own PC keeps it');
  const told = c.net.calls.filter((call) => call.method === 'rows' && call.to === c.host2.id && call.from !== c.host.id).flatMap((call) => (call.params as Page).rows);
  assert.deepEqual(told.filter((row) => row.k === 'accounts' && !row.s), [], 'and is not even told');

  const { l, at: when, by } = version(c.host);
  await c.host2.sync.receive([{ k: 'accounts', id: ID, l, at: when, by, s: null }], c.lena.id); // an app from before this passes it on
  await settled();
  assert.equal(at(c.host2)?.label, 'Codex', 'its own person\'s withdrawal, back from there, is none for it');
  await c.meet(c.host, c.host2);
  hostsAlone(c, 'together again');
});

test('what the other CEO changed before they heard of the choice takes nothing back: a new name, twice, or a removal', async () => {
  for (const what of ['name', 'removal'] as const) for (const first of ['host', 'host2'] as const) {
    const c = company();
    await settled();
    save(c.host, ceos());
    await settled();
    c.part(c.host, c.host2, c.lena, c.lena2);
    if (what === 'name') for (const label of ['Hers', 'Hers too']) save(c.lena, { ...ceos(), label });
    else removeAt(c.lena);
    if (first === 'host') c.part(c.host2, c.lena, c.lena2);
    save(c.host, onlyMe(10));
    await settled();
    const before = first === 'host' ? 'Codex' : what === 'name' ? 'Hers too' : undefined;
    assert.equal(at(c.host2)?.label, before, 'the second PC took their change where it heard of it');
    const [near, far] = first === 'host' ? [c.lena, c.host2] : [c.host2, c.lena];
    await c.meet(c.host, near);
    await c.meet(c.host, far, c.lena2);
    await c.meet(c.host2, c.lena, c.lena2);
    hostsAlone(c, `${what}, ${first} hears it`);
  }
});

test('an older app on the other CEO\'s PC names no choice: its newer row neither opens the plan nor makes it theirs', async () => {
  const c = company();
  await settled();
  save(c.host, onlyMe(10));
  await settled();
  c.part(c.host, c.host2, c.lena2);
  const { only_for: _none, home: _home, ...older } = rowOf(c.host);
  const line = { k: 'accounts', id: ID, at: c.host.h.clock.now(), by: c.lena.id };
  for (const s of [{ ...older, this_pc_only: 0, label: 'Hers' }, null]) {
    const before = version(c.host).l;
    await c.host.sync.receive([{ ...line, l: before + 5, s }], c.lena.id);
    assert.deepEqual([at(c.host)?.label, at(c.host)?.onlyFor], ['Codex', { ref: HOST, at: 10 }]);
    assert.ok((s ? version(c.host).l : c.host.sync.core.feed.clock()) > before + 5, 'and the host\'s word goes out above it; a removal gets no answer, but the next change goes above it');
    if (!s) assert.equal(version(c.host).l, before, 'no answer to a removal that names nobody');
  }
  await settled();
  assert.equal(at(c.lena), undefined);
});

test('a row the host\'s second PC passed on from an older app, without the choice, is still withdrawn under its own version', async () => {
  const c = company();
  await settled();
  save(c.host, onlyMe(10));
  await settled();
  const { l, at: when, by } = version(c.host);
  const { only_for: _none, ...older } = rowOf(c.host);
  repo(c.lena).save(plan(ceos()));
  c.lena.sync.core.feed.put('accounts', ID, { l, at: when, by, gone: false, h: '' }); // as it came from that PC: this very version
  await c.lena.sync.receive([{ k: 'accounts', id: ID, l, at: when, by, s: { ...older } }], c.host2.id);
  assert.ok(at(c.lena), 'there before the withdrawal');
  await c.lena.sync.receive([{ k: 'accounts', id: ID, l, at: when, by, s: null }], c.host.id);
  await settled();
  hostsAlone(c, 'after it');
});

test('the owner\'s two PCs: a change made without knowing the choice keeps the name and takes the choice', async () => {
  const c = company();
  await settled();
  save(c.host, ceos());
  await settled();
  c.part(c.host2, c.host, c.lena, c.lena2);
  for (const label of ['One', 'Work']) save(c.host2, { ...ceos(), label });
  save(c.host, onlyMe(10));
  await settled();
  await c.meet(c.host, c.host2);
  await c.meet(c.host2, c.lena, c.lena2);
  hostsAlone(c, 'both heard');
  assert.equal(at(c.host)?.label, 'Work');
  assert.equal(at(c.host2)?.label, 'Work');
});

test('the owner removes a plan of theirs: their other PC drops it too', async () => {
  const c = company();
  await settled();
  save(c.host, onlyMe(10));
  await settled();
  removeAt(c.host2);
  await settled();
  for (const pc of [c.host, c.host2, c.lena, c.lena2]) assert.equal(at(pc), undefined, pc.id);
});

test('the owner\'s second PC had an older app: with the new one it learns the choice, and has the plan again it took for removed', async () => {
  for (const what of ['passed over', 'removed'] as const) {
    const c = company();
    await settled();
    save(c.host, onlyMe(10));
    await settled();
    c.part(c.host2, c.host, c.lena, c.lena2);
    const line = version(c.host2);
    if (what === 'removed') repo(c.host2).remove(ID); else repo(c.host2).save(plan(ceos()));
    c.host2.sync.core.feed.put('accounts', ID, { l: line.l, at: line.at, by: line.by, gone: what === 'removed', h: '' });
    for (const peer of [c.host, c.lena]) olderApp(c.host2, peer);
    await c.meet(c.host2, c.lena);
    assert.equal(at(c.host2)?.onlyFor, undefined, 'the other CEO\'s PC cannot say it');
    await c.meet(c.host2, c.host, c.lena2);
    hostsAlone(c, what);
  }
});

test('a member who becomes a CEO: a plan that was theirs alone stays with them', async () => {
  const c = company(undefined, 'member');
  await settled();
  save(c.lena, { ...onlyMe(0, LENA), email: 'lena@example.com' });
  await settled();
  c.host.numbers.put({ list: 'users', entry: { ...c.host.numbers.userOf(LENA)!, role: 'ceo' } });
  await settled();
  assert.equal(c.lena.numbers.userOf(LENA)?.role, 'ceo');
  save(c.lena, { ...onlyMe(0, LENA), email: 'lena@example.com', label: 'Renamed' });
  await settled();
  assert.equal(at(c.lena2)?.label, 'Renamed');
  assert.deepEqual([at(c.host), at(c.host2)], [undefined, undefined]);
  assert.doesNotMatch(JSON.stringify(c.net.calls.filter((call) => call.to.startsWith('dev_host'))), /lena@example\.com/);
});

test('the login goes the plan\'s way: the copy on the other CEO\'s PC goes, the owner\'s stay, and it comes back with "CEOs"', async (t) => {
  const { c, host, host2, lena, lena2, all, none, choose } = await signedIn(t, ceos());
  assert.ok(await all([lena, lena2]), 'shared: every CEO\'s PC has the login');

  for (const [closed, open] of [[10, 20], [30, 40]]) {
    await choose(onlyMe(closed));
    assert.ok(await none([lena, lena2]), 'the copies are gone');
    hostsAlone(c, 'withdrawn');
    assert.ok(await all([host, host2]), 'the owner\'s stay');

    const before = c.net.calls.length;
    await c.meet(host, lena);
    assert.doesNotMatch(JSON.stringify(c.net.calls.slice(before).filter((call) => call.to === lena.id)), /r1/, 'and no login goes there');

    await choose(open === 20 ? ceos(open) : everyone(open));
    assert.ok(await all([lena, lena2]), 'shared again: the login is back');
  }
});

test('a plan that was its owner\'s alone from the start brings its login, older than anything the other CEO\'s PC has heard since', async (t) => {
  const { c, lena, lena2, all, none, choose } = await signedIn(t, onlyMe(10));
  hostsAlone(c, 'from the start');
  assert.ok(await none([lena, lena2]));
  await choose(ceos(20));
  assert.ok(await all([lena, lena2]));
});

test('a member\'s PC gets the login again too, when a plan is shared with the team once more', async (t) => {
  const { lena, all, none, choose } = await signedIn(t, {}, 'member');
  assert.ok(await all([lena]), 'shared with the team');
  await choose({ thisPcOnly: true });
  assert.equal(at(lena), undefined);
  assert.ok(await none([lena]), 'the copy is gone');
  await choose({});
  assert.ok(await all([lena]), 'shared again');
});

test('the owner\'s second PC took the plan for removed: it has the login again with the row', async (t) => {
  const { c, host, host2, home, all } = await signedIn(t, onlyMe(10));
  c.part(host2, host, c.lena, c.lena2);
  const line = version(host2);
  repo(host2).remove(ID);
  await rm(home(host2), { recursive: true });
  host2.sync.core.feed.put('accounts', ID, { l: line.l, at: line.at, by: line.by, gone: true, h: '' });
  olderApp(host2, host);
  await c.meet(host2, host, c.lena, c.lena2);
  hostsAlone(c, 'again');
  assert.ok(await all([host, host2]));
});

test('what was read of a plan\'s usage goes the plan\'s way as well', async () => {
  const c = company();
  await settled();
  const readAt = c.host.h.clock.now();
  const shown = () => [c.lena, c.lena2].map((pc) => at(pc)?.limits?.readAt);
  const choose = async (choice: Partial<Account>) => { save(c.host, { ...choice, limits: limits(37, readAt) }); await settled(); };
  await choose(onlyMe(10));
  assert.equal(at(c.host2)?.limits?.readAt, readAt, 'the own second PC shows it');
  assert.deepEqual(c.net.calls.filter((call) => call.to.startsWith('dev_lena') && JSON.stringify(call).includes('"readings"')), []);
  for (const [closed, open] of [[10, 20], [30, 40]]) {
    if (closed > 10) await choose(onlyMe(closed));
    assert.deepEqual(shown(), [undefined, undefined]);
    await choose(ceos(open));
    assert.deepEqual(shown(), [readAt, readAt], 'and it is there with the plan');
  }
});
