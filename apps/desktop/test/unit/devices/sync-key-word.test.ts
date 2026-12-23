// 3.1.42 (22.12.2026): two PCs were apart, an agent put another key behind an account on one of them, and the person changed the same
// account on the other. The newer row won as a whole, so "Plan credits" and the person's yes, given for the old key, stood on the
// agent's. Now they go by the key they were given for (migration 156, accounts/new-key.ts keyWord), on both PCs alike.
// Owns: these assertions only. Never: a real key, account or second PC (the sync test harness, sync-net.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import type { Account } from '../../../src/shared/model/providers.ts';
import type { AccountService, RuntimeServices } from '../../../src/runtime/contracts.ts';
import { keySwapped, keyWord, UNMARKED } from '../../../src/runtime/accounts/new-key.ts';
import { AccountRepo } from '../../../src/runtime/accounts/repo.ts';
import { link, makePc, Net, settle, type Pc } from './sync-net.ts';

const ID = 'acc_key';
const KEY: Account = { id: ID, provider: 'anthropic', label: 'Claude key', auth: 'api_key', secretId: 'claude-key', state: 'ok', priority: 0, enabled: true, detected: false, createdAt: 1 };
const MARKED = { credits: true, personKey: 'claude-key' } as const;

/** Two of the person's PCs that hold the same key account; `change` is an edit in Settings, `swap` an agent's other value in the key's entry. */
async function pcs(first: Partial<Account>) {
  const net = new Net();
  const [a, b] = [makePc(net, 'dev_a'), makePc(net, 'dev_b')];
  link(a, b);
  const repo = (pc: Pc) => new AccountRepo(pc.h.db);
  for (const pc of [a, b]) {
    (pc.h.services as { paths: RuntimeServices['paths'] }).paths = { accounts: path.join('data', pc.id, 'accounts') } as RuntimeServices['paths'];
    pc.h.services.accounts = { get: (id: string) => repo(pc).get(id), list: () => repo(pc).list() } as unknown as AccountService;
  }
  const save = (pc: Pc, account: Account) => { pc.h.clock.advance(1000); pc.h.bus.emit('account.upserted', repo(pc).save(account)); };
  save(a, { ...KEY, ...first });
  await settle();
  assert.equal(repo(b).get(ID)?.label, 'Claude key');
  net.part(a, b);
  return {
    a, b, change: (pc: Pc, patch: Partial<Account>) => save(pc, { ...repo(pc).get(ID)!, ...patch }),
    swap: (pc: Pc) => { repo(pc).countSwap('claude-key'); for (const account of keySwapped(repo(pc).list(), 'claude-key')) save(pc, account); }, // as accounts/service.ts hears the vault
    /** Together again: what each PC says of the account then. */
    both: async () => {
      net.together(a, b);
      a.sync.core.online(b.id);
      b.sync.core.online(a.id);
      for (let i = 0; i < 4; i++) await settle();
      const [onA, onB] = [a, b].map((pc) => { const account = repo(pc).get(ID)!; return { label: account.label, credits: account.credits === true, yes: account.personKey !== undefined }; });
      assert.deepEqual(onA, onB, 'both PCs say the same');
      return onA!;
    },
  };
}

test('an agent swapped the key on one PC while the person renamed the account on the other: the name stays, the mark and the yes do not', async () => {
  for (const swapper of ['a', 'b'] as const) {
    const w = await pcs(MARKED);
    const [agents, persons] = swapper === 'a' ? [w.a, w.b] : [w.b, w.a];
    w.swap(agents);
    for (const label of ['Work', 'Work key']) w.change(persons, { label }); // the newer row, also by its count of changes
    assert.deepEqual(await w.both(), { label: 'Work key', credits: false, yes: false }, swapper);
  }
});

test('the person marked the key while an agent swapped it elsewhere, also one that carried nothing: the mark was for the other key', async () => {
  const w = await pcs({});
  w.swap(w.a);
  w.change(w.b, { label: 'Work' });
  w.change(w.b, MARKED);
  assert.deepEqual(await w.both(), { label: 'Work', credits: false, yes: false });
});

test('without a swap the newer word counts as before, and a word given after the swap was seen stands', async () => {
  const w = await pcs(MARKED);
  w.change(w.a, { label: 'Old name' });
  w.change(w.b, { label: 'Work' });
  w.change(w.b, { priority: 3 });
  assert.deepEqual(await w.both(), { label: 'Work', credits: true, yes: true });
  w.swap(w.a);
  await settle();
  w.change(w.b, MARKED); // B has heard of it, and the person says yes to this key
  assert.deepEqual(await w.both(), { label: 'Work', credits: true, yes: true });
  w.change(w.a, { ...UNMARKED });
  assert.deepEqual(await w.both(), { label: 'Work', credits: false, yes: true });
});

test('a draw keeps only what both say; another key and a PC from before bring their own', () => {
  const row = { auth: 'api_key', secret_id: 'claude-key', credits: 1, person_key: 'claude-key', key_no: 2 };
  assert.equal(keyWord(row, { ...row }), undefined);
  assert.deepEqual(keyWord(row, { ...row, credits: 0 }), { credits: 0, person_key: 'claude-key' });
  assert.deepEqual(keyWord({ ...row, credits: 0 }, { ...row, person_key: null }), { credits: 0, person_key: null });
  assert.deepEqual(keyWord({ ...row, credits: 0, person_key: null, key_no: 4 }, row), { credits: 0, person_key: null, key_no: 4 });
  assert.equal(keyWord({ ...row, credits: 0, key_no: 1 }, row), undefined, 'the other PC saw more');
  assert.equal(keyWord({ ...row, key_no: 9 }, { ...row, secret_id: 'other-key' }), undefined);
  const { key_no: _count, ...older } = row;
  assert.equal(keyWord({ ...row, credits: 0, key_no: 9 }, older), undefined);
});