// 25.12.2026 (5.1.48): two CEOs who each say of the same plan whose it is, while their PCs do not reach each other
// (devices/sync/plan-owner.ts). Each keeps their own word when the PCs meet again, and the PCs come to rest: neither goes on
// answering the other. What either changes of the plan afterwards still arrives, however far the other PC's versions had come.
// Owns: these assertions only. Never: a real login, account or company.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import type { Account } from '../../../src/shared/model/providers.ts';
import type { Pc } from './sync-net.ts';
import { at, ceos, company, everyone, HOST, ID, LENA, onlyMe, removeAt, repo, save, settled, version } from './only-me-rig.ts';

type Company = ReturnType<typeof company>;
const all = ({ host, host2, lena, lena2 }: Company): Pc[] => [host, host2, lena, lena2];
const words = (c: Company) => all(c).map((pc) => at(pc)?.onlyFor);
const opened = (ref: string, when: number): Partial<Account> => ({ thisPcOnly: true, onlyFor: { was: ref, at: when } });

/** Every PC has the plan, and the host's two do not reach Lena's two. After the test they stop, also when they never came to rest. */
async function apart(t: TestContext): Promise<Company> {
  const c = company();
  t.after(() => { for (const pc of all(c)) pc.detach(); });
  await settled();
  save(c.host, ceos());
  await settled();
  for (const pc of all(c)) assert.ok(at(pc), `${pc.id} has the plan first`);
  for (const pc of [c.host, c.host2]) c.part(pc, c.lena, c.lena2);
  return c;
}
async function together(c: Company): Promise<void> {
  for (const pc of [c.host, c.host2]) await c.meet(pc, c.lena, c.lena2);
}
/** No line of the plan moves any more. */
async function atRest(c: Company, note: string): Promise<void> {
  const lines = () => all(c).map((pc) => { const { seq, l } = version(pc); return `${pc.id} ${seq} ${l}`; });
  await settled();
  const before = lines();
  await settled();
  assert.deepEqual(lines(), before, `${note}: no PC goes on answering the other`);
}
/** `pc` changes the plan `times` times: its versions run ahead of the other CEO's. */
const ahead = (pc: Pc, patch: Partial<Account>, times = 8) => { for (let i = 0; i < times; i++) save(pc, { ...patch, label: `Codex ${i}` }); };

for (const [who, first, second] of [['the host', 20, 30], ['Lena', 30, 20]] as const) {
  test(`both CEOs kept the plan to themselves while apart, ${who} first: each keeps it, and the PCs come to rest`, async (t) => {
    const c = await apart(t);
    save(c.host, onlyMe(first));
    ahead(c.lena, onlyMe(second, LENA));
    await settled();
    await together(c);
    await atRest(c, 'together again');
    assert.deepEqual(words(c), [{ ref: HOST, at: first }, { ref: HOST, at: first }, { ref: LENA, at: second }, { ref: LENA, at: second }]);

    save(c.lena, opened(LENA, 40)); // the host still keeps theirs
    await atRest(c, 'Lena opened hers');
    assert.deepEqual(words(c).slice(0, 2), [{ ref: HOST, at: first }, { ref: HOST, at: first }]);

    save(c.host, opened(HOST, 50)); // now nobody keeps it: one plan again, as its last change says
    await atRest(c, 'the host opened theirs too');
    assert.deepEqual(words(c), all(c).map(() => ({ was: HOST, at: 50 })), 'the change made last arrives, although her versions were far ahead');
  });
}

for (const [order, open, keep] of [['before', 20, 30], ['after', 30, 20]] as const) {
  test(`the host opened the plan ${order} Lena kept it to herself, while apart: each keeps their own word, and the PCs come to rest`, async (t) => {
    const c = await apart(t);
    save(c.host, opened(HOST, open));
    ahead(c.lena, onlyMe(keep, LENA));
    await settled();
    await together(c);
    await atRest(c, 'together again');
    assert.deepEqual(words(c), [{ was: HOST, at: open }, { was: HOST, at: open }, { ref: LENA, at: keep }, { ref: LENA, at: keep }]);
  });
}

test('the host opens the plan on their second PC, which never reached Lena\'s: the first PC, which knows how far her versions had come, brings it there', async (t) => {
  const c = await apart(t);
  save(c.host, onlyMe(20));
  ahead(c.lena, onlyMe(30, LENA));
  await settled();
  await c.meet(c.host, c.lena);
  save(c.lena, opened(LENA, 40));
  await atRest(c, 'Lena opened hers');
  assert.ok(version(c.host2).l < version(c.lena).l, 'the second PC knows nothing of it');

  save(c.host2, opened(HOST, 50));
  await atRest(c, 'the host opened theirs too');
  assert.deepEqual(words(c), all(c).map(() => ({ was: HOST, at: 50 })));
});

test('the host opens the plan on their second PC, which was off, while the first PC\'s own list was further than her removal: it still arrives at Lena\'s', async (t) => {
  const c = await apart(t);
  save(c.host, onlyMe(20));
  await settled();
  c.part(c.host2, c.host);
  ahead(c.lena, ceos());
  repo(c.lena).remove(ID); // as an older app removes it: its line does not say who did
  c.lena.h.bus.emit('account.removed', { id: ID } as never);
  for (let i = 0; i < 40; i++) save(c.host, { id: 'acc_other', email: 'other@example.com', label: `Other ${i}` });
  await settled();
  await c.meet(c.host, c.lena, c.lena2);
  await atRest(c, 'the host\'s first PC and Lena\'s together again');
  assert.ok(version(c.lena).l < c.host.sync.core.feed.clock() - 1, 'the first PC\'s list is further than her removal');

  save(c.host2, opened(HOST, 50));
  assert.ok(version(c.host2).l < version(c.lena).l, 'the second PC\'s change is behind it');
  await c.meet(c.host, c.host2);
  await atRest(c, 'the host\'s second PC is back');
  assert.deepEqual(words(c), all(c).map(() => ({ was: HOST, at: 50 })));
});

test('a plan that came to rest raises no other one: what the second PC changed of a plan Lena had removed keeps its version, and her removal stands', async (t) => {
  const OTHER = { id: 'acc_other', email: 'other@example.com' };
  const line = (pc: Pc) => pc.sync.core.feed.get('accounts', OTHER.id)!;
  const c = await apart(t);
  save(c.host, { ...ceos(), ...OTHER, label: 'Other' });
  await together(c);
  for (const pc of all(c)) assert.ok(repo(pc).get(OTHER.id), `${pc.id} has the other plan first`);
  for (const pc of [c.host, c.host2]) c.part(pc, c.lena, c.lena2);
  c.part(c.host2, c.host);
  save(c.host, onlyMe(20));
  ahead(c.lena, onlyMe(30, LENA), 20);
  await settled();
  await c.meet(c.host, c.lena, c.lena2);
  await atRest(c, 'the host\'s first PC and Lena\'s together again');
  c.part(c.host, c.lena, c.lena2);

  removeAt(c.lena, OTHER.id);
  save(c.host2, { ...ceos(), ...OTHER, label: 'Other, new name' });
  const [removed, changed] = [line(c.lena).l, line(c.host2).l];
  assert.ok(changed < version(c.lena).l, 'the second PC\'s change is behind the version that came to rest');
  await c.meet(c.host, c.host2);
  assert.equal(repo(c.host).get(OTHER.id)?.label, 'Other, new name');
  assert.equal(line(c.host).l, changed, 'it keeps the version it was made with');

  await together(c);
  await atRest(c, 'all together again');
  for (const pc of all(c)) assert.equal(repo(pc).get(OTHER.id), undefined, `${pc.id} has the other plan no more`);
  assert.equal(line(c.lena).l, removed, 'she did not have to say it again');
});

test('a removal that names nobody meets a plan the host keeps: it stays, nobody answers, and the plan arrives again once it is opened', async (t) => {
  const c = await apart(t);
  save(c.host, onlyMe(20));
  ahead(c.lena, ceos());
  repo(c.lena).remove(ID); // as an older app removes it: its line does not say who did
  c.lena.h.bus.emit('account.removed', { id: ID } as never);
  await settled();
  await together(c);
  await atRest(c, 'together again');
  assert.deepEqual(words(c), [{ ref: HOST, at: 20 }, { ref: HOST, at: 20 }, undefined, undefined]);
  for (const pc of [c.lena, c.lena2]) assert.equal(at(pc), undefined, `${pc.id} has no plan`);

  save(c.host, everyone(50));
  await atRest(c, 'the host opened it');
  for (const pc of all(c)) assert.deepEqual(at(pc)?.onlyFor, { was: HOST, at: 50 }, `${pc.id} has it, although the removal was far ahead`);
});
