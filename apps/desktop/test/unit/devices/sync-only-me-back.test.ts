// 24.12.2026 (5.1.25): the PC that passes on a removal need not be the one that made it. Replay individual answers
// while the PCs are apart, so a later exchange cannot hide what the receiving PC did with the first one.
// Owns: whose plan comes back, and who can withdraw it. Never: real accounts, logins or devices.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { outgoing } from '../../../src/runtime/devices/sync/access.ts';
import { at, ceos, company, HOST, ID, LENA, onlyMe, removeAt, rowOf, save, settled, version } from './only-me-rig.ts';
import type { Pc } from './sync-net.ts';

async function apart(role: 'ceo' | 'member' = 'ceo') {
  const c = company(undefined, role);
  await settled();
  c.part(c.host, c.host2, c.lena, c.lena2);
  c.part(c.host2, c.lena, c.lena2);
  c.part(c.lena, c.lena2);
  return c;
}

function row(pc: Pc) {
  const { l, at, by } = version(pc);
  return { k: 'accounts', id: ID, l, at, by, s: rowOf(pc) };
}

test('one CEO: a removal made by someone else and passed on by my second PC cannot take my private plan', async () => {
  const { host, host2, lena } = await apart('member');
  save(host, onlyMe(10));
  await settled();
  const removal = { ...row(host), s: null, l: version(host).l + 5, by: lena.id };
  await host.sync.receive([removal], host2.id);
  assert.equal(at(host)?.onlyFor?.ref, HOST);
  assert.ok(version(host).l > removal.l, 'my copy goes back above that removal');
});

for (const mine of [true, false]) {
  test('two CEOs: a newer removal by the other CEO gives way only to my own older plan — ' + (mine ? 'mine' : 'shared by Lena'), async () => {
    const { host, host2, lena } = await apart();
    save(host, ceos());
    save(host2, mine ? onlyMe(10) : { thisPcOnly: true, onlyFor: { was: LENA, at: 10 } });
    await settled();
    const earlier = row(host2);
    const removal = { ...earlier, s: null, l: Math.max(earlier.l, version(host).l) + 5, by: lena.id, who: LENA };
    await host.sync.receive([removal], lena.id);
    assert.equal(at(host), undefined, 'this PC knew only the shared plan when Lena took it off');
    assert.equal(version(host).l, removal.l);
    await host.sync.receive([earlier], host2.id);
    if (mine) {
      assert.equal(at(host)?.onlyFor?.ref, HOST);
      assert.ok(version(host).l > removal.l);
    } else {
      assert.equal(at(host), undefined, 'an old copy of her shared plan does not undo her removal');
    }
  });
}

test('two CEOs: my second PC cannot bring back an old copy of the private plan I removed myself', async () => {
  const { host, host2 } = await apart();
  save(host2, onlyMe(10));
  await settled();
  const earlier = row(host2);
  await host.sync.receive([earlier], host2.id);
  assert.equal(at(host)?.onlyFor?.ref, HOST);
  removeAt(host);
  await settled();
  assert.ok(version(host).gone && version(host).l > earlier.l);
  await host.sync.receive([earlier], host2.id);
  assert.equal(at(host), undefined);
});

test('the other CEO passes on my removal under a newer version: the name on the removal still counts', async () => {
  const { host, lena } = await apart();
  save(host, ceos(10)); // opened by the host, so Lena can have a copy too
  await settled();
  const removal = { ...row(host), s: null, l: version(host).l + 5, by: lena.id, who: HOST };
  await host.sync.receive([removal], lena.id);
  assert.equal(at(host), undefined);
  assert.ok(version(host).gone);
});

test('a private row arriving from another CEO is refused, not imported as a new plan', async () => {
  const { host, lena } = await apart();
  save(lena, onlyMe(10, LENA));
  await settled();
  await host.sync.receive([row(lena)], lena.id);
  assert.equal(at(host), undefined);
  assert.equal(version(host), undefined, 'not even a withdrawal');
});

test('a PC still holding another CEO’s private row cannot withdraw it from its owner', async () => {
  const { host, lena } = await apart();
  save(host, onlyMe(10));
  await settled();
  const kept = row(host);
  const from = lena.sync.core;
  assert.deepEqual(outgoing(from.s, kept, from.self()!, from.peer(host.id)!), []);
  const owner = host.sync.core;
  assert.deepEqual(outgoing(owner.s, kept, owner.self()!, owner.peer(lena.id)!), [{ ...kept, s: null }]);
});
