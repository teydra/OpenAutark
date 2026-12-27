// What the tests of a plan kept to one CEO share (sync-only-me.test.ts, sync-only-me-word.test.ts): a company with two CEOs on
// a fake mesh, two PCs each, with one plan, its switch and its removal as a person makes them, and the login files if asked for.
// Owns: that company. Never: an assertion about the rules, a real login, account or company.

import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { Account, AccountLimits } from '../../../src/shared/model/providers.ts';
import type { AccountService, RuntimeServices } from '../../../src/runtime/contracts.ts';
import { AccountRepo } from '../../../src/runtime/accounts/repo.ts';
import { applySwitches, noteRemoved } from '../../../src/runtime/accounts/switches.ts';
import { POSITION_NS, type Position } from '../../../src/runtime/devices/sync/position.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { link, makePc, Net, quietWatch, settle, type Pc } from './sync-net.ts';
import { until } from './sync-kinds-rig.ts';

export const [HOST, LENA, ID] = ['human', 'per_lena000001', 'acc_codex'];
export const MAIL = 'host@example.com';
export const plan = (patch: Partial<Account> = {}): Account => ({
  id: ID, provider: 'codex', auth: 'cli', label: 'Codex', state: 'ok', priority: 0, enabled: true, detected: false, createdAt: 1, email: MAIL, ...patch,
});
/** The three choices, as the switch writes them (accounts/switches.ts). */
export const onlyMe = (at: number, ref = HOST): Partial<Account> => ({ thisPcOnly: true, onlyFor: { ref, at } });
export const ceos = (at?: number): Partial<Account> => ({ thisPcOnly: true, ...(at ? { onlyFor: { was: HOST, at } } : {}) });
export const everyone = (at: number): Partial<Account> => ({ onlyFor: { was: HOST, at } });

export const settled = async () => { for (let i = 0; i < 4; i++) await settle(); };
export const repo = (pc: Pc) => new AccountRepo(pc.h.db);
export const at = (pc: Pc) => repo(pc).get(ID);
export const version = (pc: Pc) => pc.sync.core.feed.get('accounts', ID)!;
export const rowOf = (pc: Pc) => ({ ...pc.h.db.get<Record<string, unknown>>('SELECT * FROM accounts WHERE id = ?', [ID])! });
export const save = (pc: Pc, patch: Partial<Account>) => { pc.h.clock.advance(1000); const next = plan(patch); repo(pc).save(next); pc.h.bus.emit('account.upserted', next); };
/** This PC's person takes the plan off the company, as the service does it (accounts/service.ts remove). */
export const removeAt = (pc: Pc, id = ID) => { pc.h.clock.advance(1000); repo(pc).remove(id); noteRemoved(here(pc), id); pc.h.bus.emit('account.removed', { id } as never); };
const here = (pc: Pc) => ({ db: pc.h.db, app: undefined, numbers: pc.numbers });
/** This PC's person uses the switch "Who uses it", at `now`: what comes of it is the switch's own (accounts/switches.ts). */
export function choose(pc: Pc, patch: { thisPcOnly: boolean; ceos?: boolean }, now: number): void {
  pc.h.clock.advance(1000);
  const account = at(pc)!;
  const next = { ...account };
  applySwitches(account, next, patch, here(pc), now);
  repo(pc).save(next);
  pc.h.bus.emit('account.upserted', next);
}

/** Two CEOs with two PCs each, all linked: `host` and `host2`, `lena` and `lena2`. `accounts`: a folder, for the login files too; `role`: what Lena is at first. */
export function company(accounts?: string, role: 'ceo' | 'member' = 'ceo') {
  const net = new Net();
  net.users.set(2, { n: 2, kind: 'human', name: 'Lena', role, ref: LENA, status: 'active' });
  const make = (id: string, user: number) => {
    const kinds = accounts ? { logins: { platform: 'win32' as const, env: {}, homeDir: path.join(accounts, id, 'user'), watch: quietWatch } } : undefined;
    const pc = makePc(net, id, { user, ...(kinds ? { kinds } : {}) });
    const folder = (name: string) => path.join(accounts ?? 'data', id, name);
    (pc.h.services as { paths: RuntimeServices['paths'] }).paths = { accounts: folder('accounts'), data: folder('data'), workspace: folder('workspace'), blobs: folder('blobs') } as RuntimeServices['paths'];
    pc.h.services.accounts = {
      get: (key: string) => repo(pc).get(key), list: () => repo(pc).list(), checkNow: async () => {},
      // The removal another PC sent is written before the call returns, a person's own only later, as in the service.
      remove: async (key: string, options?: { synced?: boolean }) => {
        if (options?.synced) { repo(pc).remove(key); return; }
        await Promise.resolve();
        repo(pc).remove(key);
        noteRemoved(here(pc), key);
      },
      updateLimits: (key: string, read: AccountLimits) => { const account = repo(pc).get(key); if (account) repo(pc).save({ ...account, limits: read }); },
    } as unknown as AccountService;
    pc.restart(); // the kinds of what hangs on a plan need the accounts
    return pc;
  };
  const [host, host2, lena, lena2] = [make('dev_host', 1), make('dev_host2', 1), make('dev_lena', 2), make('dev_lena2', 2)];
  const all = [host, host2, lena, lena2];
  for (const [i, a] of all.entries()) for (const b of all.slice(i + 1)) link(a, b, role === 'member' && a.device.user !== b.device.user ? LENA : undefined);
  const part = (a: Pc, ...from: Pc[]) => { for (const b of from) net.part(a, b); };
  const meet = async (a: Pc, ...others: Pc[]) => {
    for (const b of others) { net.together(a, b); a.sync.core.online(b.id); b.sync.core.online(a.id); }
    await settled();
  };
  return { net, host, host2, lena, lena2, part, meet };
}

/** The plan is the host's alone: on both their PCs, on none of Lena's. */
export function hostsAlone({ host, host2, lena, lena2 }: ReturnType<typeof company>, note: string): void {
  for (const pc of [host, host2]) assert.equal(at(pc)?.onlyFor?.ref, HOST, `${note}: ${pc.id} keeps it, as its person's alone`);
  for (const pc of [lena, lena2]) assert.equal(at(pc), undefined, `${note}: ${pc.id} has it no more`);
}

/** How `pc` stood with `peer` when its app knew nothing of the choice: its position is past the plan's line. */
export function olderApp(pc: Pc, peer: Pc): void {
  const kv = new KvRepo(pc.h.db);
  const { plans: _new, ...saved } = kv.get<Position>(POSITION_NS, peer.id)!;
  assert.equal(_new, true);
  kv.set(POSITION_NS, peer.id, saved, pc.h.clock.now());
}

export const FIRST = JSON.stringify({ OPENAI_API_KEY: null, tokens: { id_token: 'id', access_token: 'a-r1', refresh_token: 'r1', account_id: 'org-1' }, last_refresh: '2026-11-04T10:00:00Z' });

/** The company with login files: the host is signed in to the plan, which starts with `choice`. `all`: the login there is the host's on every one of these PCs, `none`: there is none on any of them. */
export async function signedIn(t: TestContext, choice: Partial<Account>, role?: 'member') {
  const root = await mkdtemp(path.join(os.tmpdir(), 'wf-only-me-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 3 }));
  const c = company(root, role);
  const home = (pc: Pc) => path.join(root, pc.id, 'accounts', 'codex', ID);
  const login = (pc: Pc) => readFile(path.join(home(pc), 'auth.json'), 'utf8').catch(() => undefined);
  const each = async (pcs: Pc[], text: string | undefined) => {
    const same = async () => (await Promise.all(pcs.map(login))).every((there) => there === text);
    await until(same);
    return same();
  };
  const all = (pcs: Pc[]) => each(pcs, FIRST);
  const none = (pcs: Pc[]) => each(pcs, undefined);
  await settled();
  await mkdir(home(c.host), { recursive: true });
  await writeFile(path.join(home(c.host), 'auth.json'), FIRST);
  const choose = async (next: Partial<Account>) => { save(c.host, { ...next, home: home(c.host) }); await settled(); };
  await choose(choice);
  c.host.restart();
  await c.meet(c.host, c.host2, c.lena, c.lena2);
  assert.ok(await all([c.host, c.host2]), 'the owner\'s PCs have the login');
  return { ...c, c, home, login, all, none, choose };
}
