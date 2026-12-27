// 24.12.2026 (5.1.25): who may say whose a plan is, and who may take it from the company, when two CEOs' PCs say different
// things because they had not heard of each other yet. The switch and the removal are the app's own (accounts/switches.ts), no
// rows made up here: another CEO's switch gets no later date than the owner's, and only the owner's own removal counts. Also
// what a PC asks for by itself: a login that whoever sent the row first did not have, and the company's word on a member's PC.
// Owns: these assertions on a fake mesh. Never: a real login, account or company.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { removedBy } from '../../../src/runtime/accounts/only-me.ts';
import { at, ceos, choose, company, HOST, hostsAlone, ID, onlyMe, removeAt, repo, rowOf, save, settled, signedIn, version } from './only-me-rig.ts';
import type { Pc } from './sync-net.ts';

const [ONLY_ME, CEOS, EVERYONE] = [{ thisPcOnly: true }, { thisPcOnly: true, ceos: true }, { thisPcOnly: false }];

test('another CEO opens a plan before they hear that its owner took it back: the owner\'s word stands, whoever hears it first', async () => {
  for (const first of ['host', 'host2'] as const) {
    const c = company();
    await settled();
    save(c.host, ceos(5));
    await settled();
    c.part(c.host, c.host2, c.lena, c.lena2);
    c.part(c.host2, c.lena, c.lena2);
    choose(c.host, ONLY_ME, 20);
    choose(c.lena, EVERYONE, 30);
    assert.deepEqual([at(c.lena)?.thisPcOnly, at(c.lena)?.onlyFor], [undefined, { was: HOST, at: 5 }], 'opened for the members, under the owner\'s last word');
    const [near, far] = first === 'host' ? [c.host, c.host2] : [c.host2, c.host];
    await c.meet(c.lena, near);
    await c.meet(near, far);
    await c.meet(c.lena, far);
    await c.meet(c.lena2, c.host, c.host2);
    hostsAlone(c, `${first} hears it first`);
  }
});

test('the owner opens the plan on one PC while their other one is away: that one takes it from them, not from the other CEO', async () => {
  const c = company();
  await settled();
  save(c.host, onlyMe(10));
  await settled();
  c.part(c.host2, c.host, c.lena, c.lena2);
  choose(c.host, CEOS, 20);
  await settled();
  assert.deepEqual(at(c.lena)?.onlyFor, { was: HOST, at: 20 });
  c.lena.h.clock.advance(1000);
  repo(c.lena).save({ ...at(c.lena)!, label: 'Renamed' });
  c.lena.h.bus.emit('account.upserted', at(c.lena)!);
  await settled();
  await c.meet(c.host2, c.lena);
  assert.deepEqual(at(c.host2)?.onlyFor, { ref: HOST, at: 10 }, 'the other CEO\'s PC cannot say it');
  await c.meet(c.host2, c.host, c.lena2);
  for (const pc of [c.host, c.host2, c.lena, c.lena2]) assert.deepEqual([at(pc)?.label, at(pc)?.onlyFor], ['Renamed', { was: HOST, at: 20 }], pc.id);

  const { only_for: _none, home: _home, ...older } = rowOf(c.host); // an app that knows no such word changes the plan after that
  await c.host.sync.receive([{ k: 'accounts', id: ID, l: version(c.host).l + 5, at: c.host.h.clock.now(), by: c.lena.id, s: { ...older, label: 'Old' } }], c.lena.id);
  assert.deepEqual([at(c.host)?.label, at(c.host)?.onlyFor], ['Old', { was: HOST, at: 20 }], 'its change counts, the word stays');
  choose(c.host2, ONLY_ME, 40);
  await settled();
  hostsAlone(c, 'kept again, on the other PC');
});

test('a plan is taken from the company by its owner alone: another CEO\'s removal and one that names nobody bring it back', async () => {
  const c = company();
  await settled();
  save(c.host, ceos(5));
  await settled();
  const all = [c.host, c.host2, c.lena, c.lena2];
  removeAt(c.lena);
  await settled();
  for (const pc of all) assert.equal(at(pc)?.label, 'Codex', `${pc.id}: another CEO took it off`);

  const unnamed = (pc: Pc, from: Pc) => pc.sync.receive([{ k: 'accounts', id: ID, l: version(pc).l + 5, at: pc.h.clock.now(), by: from.id, s: null }], from.id);
  for (const from of [c.lena, c.host2]) {
    await unnamed(c.host, from);
    await settled();
    for (const pc of all) assert.equal(at(pc)?.label, 'Codex', `${pc.id}: a removal from ${from.id} that names nobody`);
  }

  removeAt(c.host2);
  await settled();
  for (const pc of all) assert.equal(at(pc), undefined, `${pc.id}: its owner took it off`);
  await unnamed(c.host, c.lena);
  assert.equal(removedBy(version(c.host).h), HOST, 'and that stays known under a later removal that names nobody');
});

test('the owner takes the plan off while their other PC is away: gone there too, once it hears it from them', async () => {
  const c = company();
  await settled();
  save(c.host, onlyMe(10));
  await settled();
  c.part(c.host2, c.host, c.lena, c.lena2);
  removeAt(c.host);
  await settled();
  await c.meet(c.host2, c.lena, c.lena2);
  assert.equal(at(c.host2)?.label, 'Codex');
  await c.meet(c.host2, c.host);
  for (const pc of [c.host, c.host2, c.lena, c.lena2]) assert.equal(at(pc), undefined, pc.id);
});

test('the PC that sent the plan first had no login for it: it is asked for where the plan comes from next', async (t) => {
  const { c, host, host2, lena, lena2, all, none, choose: share } = await signedIn(t, onlyMe(10));
  c.part(lena2, host, host2, lena);
  await share(ceos(20));
  assert.ok(await all([lena]));
  const { l, at: when, by } = version(host);
  const { home: _home, ...row } = rowOf(host);
  await lena2.sync.receive([{ k: 'accounts', id: ID, l, at: when, by, s: row }], lena.id);
  assert.ok(at(lena2), 'the plan is there');
  assert.ok(await none([lena2]), 'without its login');
  await c.meet(lena2, host);
  assert.ok(await all([lena2]), 'which came with the next one that has it');
});

test('a member\'s PC follows the company\'s word on its plan, whatever was changed there meanwhile', async (t) => {
  const { c, host, host2, lena, lena2, all, none, choose: share } = await signedIn(t, {}, 'member');
  assert.ok(await all([lena]), 'shared with the team');
  const away = async (what: () => void, meanwhile: () => Promise<void>) => {
    c.part(lena, host, host2, lena2);
    what();
    await meanwhile();
    await c.meet(lena, host, host2, lena2);
  };
  await away(() => {
    for (const label of ['One', 'Two', 'Three']) {
      lena.h.clock.advance(100_000);
      repo(lena).save({ ...at(lena)!, label });
      lena.h.bus.emit('account.upserted', at(lena)!);
    }
  }, () => share({ thisPcOnly: true }));
  assert.equal(at(lena), undefined, 'the company took it back');
  assert.ok(await none([lena]), 'with the copy of the login');
  await share({});
  assert.ok(await all([lena]), 'shared again');

  await away(() => { lena.h.clock.advance(100_000); removeAt(lena); }, () => share({ thisPcOnly: true }));
  assert.equal(at(lena), undefined);
  await share({});
  assert.ok(at(lena), 'taken off there by hand, then shared once more by the company');
  assert.ok(await all([lena]));
});
