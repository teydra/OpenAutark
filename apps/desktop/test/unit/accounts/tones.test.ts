// 2.1.118: a login's number among the logins of its plan kind (accounts/tones.ts) – the lowest one free, given once: a login
// added or removed moves no other, a restart changes nothing, keys have none; two linked devices that numbered a login each
// while they were apart agree again; on an employee's PC the company's plans keep their numbers and the person's go around them.
// Owns: these assertions. Never: a colour (ui/plan-ink.test.ts, styles/login-colours.test.ts), a real login or a second PC.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import type { Account } from '../../../src/shared/model/providers.ts';
import type { AccountService, RuntimeServices } from '../../../src/runtime/contracts.ts';
import { usageSummaries } from '../../../src/runtime/accounts/monitor.ts';
import { AccountRepo } from '../../../src/runtime/accounts/repo.ts';
import { startTones, toneMoves } from '../../../src/runtime/accounts/tones.ts';
import { link, makePc, Net, settle, type Pc } from '../devices/sync-net.ts';
import { harness, row } from './harness.ts';

const login = (id: string, createdAt: number, patch: Partial<Account> = {}): Account =>
  row(id, { provider: 'claude', auth: 'cli', email: `${id}@example.com`, home: path.join('data', 'accounts', 'claude', id), createdAt, ...patch });
const nobody = () => false;
const moves = (accounts: Account[], guest: (id: string) => boolean = nobody) => Object.fromEntries(toneMoves(accounts, guest));

test('each login of a kind gets its own number, the oldest the first; kinds count apart and keys have none', () => {
  const list = [login('c', 3), login('a', 1), login('b', 2), login('x', 4, { provider: 'codex' }), login('key', 0, { provider: 'claude', auth: 'api_key' })];
  assert.deepEqual(moves(list), { a: 0, b: 1, c: 2, x: 0 });
  assert.deepEqual(moves([...list].reverse()), { a: 0, b: 1, c: 2, x: 0 }, 'whatever order they are listed in');
});

test('a number stays: a login that goes moves no other, the next one takes the place that is free', () => {
  assert.deepEqual(moves([login('b', 2, { tone: 1 }), login('c', 3, { tone: 2 })]), {}, 'the first one was removed');
  assert.deepEqual(moves([login('b', 2, { tone: 1 }), login('c', 3, { tone: 2 }), login('d', 4)]), { d: 0 });
});

test('the same number twice: the older login keeps it, the other moves on', () => {
  const list = [login('a', 1, { tone: 0 }), login('c', 3, { tone: 1 }), login('b', 2, { tone: 1 })];
  assert.deepEqual(moves(list), { c: 2 });
  assert.deepEqual(moves([login('q', 5, { tone: 0 }), login('p', 5, { tone: 0 })]), { q: 1 }, 'the same moment: by id');
});

test('the plan of another company is never renumbered; the person\'s own logins go around it', () => {
  const guest = (id: string) => id.startsWith('company');
  assert.deepEqual(moves([login('mine', 1, { tone: 0 }), login('company1', 9, { tone: 0 }), login('company2', 8, { tone: 2 })], guest), { mine: 1 });
  assert.deepEqual(moves([login('company1', 9), login('mine', 1)], guest), { mine: 1 }, 'an older app there sends none: it shows the first colour');
});

test('a running service: numbered at the start and when one is added, told once each, kept over a restart and a save', () => {
  const h = harness();
  const repo = new AccountRepo(h.db);
  repo.save(login('a', 1)); repo.save(login('b', 2));
  const told: string[] = [];
  h.bus.on('account.upserted', (account) => told.push(`${account.id}:${account.tone ?? '-'}`));
  const off = startTones({ db: h.db, bus: h.bus });
  assert.deepEqual(told, ['a:0', 'b:1']);
  repo.save({ ...repo.get('b')!, tone: undefined, label: 'Renamed' });
  assert.equal(repo.get('b')?.tone, 1, 'a save of the login leaves its number');

  repo.save(login('c', 3)); h.bus.emit('account.upserted', repo.get('c')!);
  assert.equal(repo.get('c')?.tone, 2);
  repo.remove('a'); off(); told.length = 0;
  startTones({ db: h.db, bus: h.bus });
  assert.deepEqual([repo.get('b')?.tone, repo.get('c')?.tone, told], [1, 2, []], 'the next start changes nothing');

  const usage = usageSummaries(repo.list().map((account) => ({ ...account, state: 'ok' as const })), 10);
  assert.deepEqual(usage.map((entry) => [entry.accountId, entry.tone]), [['b', 1], ['c', 2]], 'the rail gets it');
});

/** A device whose account service is its table; `start` is what main.ts does once the sync listens. */
function device(net: Net, id: string): { pc: Pc; repo: AccountRepo; add(account: Account): void; tones(): Record<string, number | undefined>; start(): void } {
  const pc = makePc(net, id);
  const repo = new AccountRepo(pc.h.db);
  (pc.h.services as { paths: RuntimeServices['paths'] }).paths = { accounts: path.join('data', id, 'accounts') } as RuntimeServices['paths'];
  pc.h.services.accounts = { get: (key: string) => repo.get(key), list: () => repo.list(), remove: async (key: string) => { repo.remove(key); } } as unknown as AccountService;
  return {
    pc, repo,
    add: (account) => { repo.save(account); pc.h.bus.emit('account.upserted', repo.get(account.id)!); },
    tones: () => Object.fromEntries(repo.list().map((account) => [account.id, account.tone]).sort(([x], [y]) => String(x).localeCompare(String(y)))),
    start: () => { startTones({ db: pc.h.db, bus: pc.h.bus }); },
  };
}

test('linked devices show the same numbers, also after each added a login while they were apart', async () => {
  const net = new Net();
  const a = device(net, 'dev_a');
  const b = device(net, 'dev_b');
  link(a.pc, b.pc);
  a.start(); b.start();
  a.add(login('one', 1));
  a.add(login('two', 2));
  await settle();
  assert.deepEqual(b.tones(), { one: 0, two: 1 });

  net.part(a.pc, b.pc);
  a.add(login('here', 4));
  b.add(login('there', 3));
  assert.deepEqual([a.repo.get('here')?.tone, b.repo.get('there')?.tone], [2, 2], 'apart: both took the next one');
  net.together(a.pc, b.pc);
  a.pc.sync.core.online('dev_b'); b.pc.sync.core.online('dev_a');
  await settle();
  assert.deepEqual(a.tones(), { here: 3, one: 0, there: 2, two: 1 }, 'the older login kept it');
  assert.deepEqual(b.tones(), a.tones());

  b.repo.remove('one'); b.pc.h.bus.emit('account.removed', { id: 'one' });
  await settle();
  assert.deepEqual(a.tones(), { here: 3, there: 2, two: 1 }, 'one removed: the others keep theirs');
});

test('an employee\'s own login goes around the company\'s, whose number stays as it came', async () => {
  const net = new Net();
  const company = device(net, 'dev_a');
  const theirs = device(net, 'dev_b');
  link(company.pc, theirs.pc, 'per_lena000001');
  company.start(); theirs.start();
  theirs.add(login('own', 1, { thisPcOnly: true }));
  assert.equal(theirs.repo.get('own')?.tone, 0);
  company.add(login('shared', 2));
  await settle();
  assert.deepEqual(theirs.tones(), { own: 1, shared: 0 });
  assert.deepEqual(company.tones(), { shared: 0 }, 'the person\'s own login never goes to the company');
});
