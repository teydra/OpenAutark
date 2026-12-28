// Plan logins as units of the version-vector sync (devices/sync/kinds/logins.ts), on the rig's devices with temporary
// homes: a login reaches the other PC's own home for that account whole (no temp file, mode 0600) and the account is
// checked; the newer login wins by its own time – an older one never replaces it, and one newer here goes back; a change
// the CLI writes (the home's watch) goes at once and nothing echoes; a login found in a CLI's default home travels and
// comes back there only over the same account; a PC with the same login itself (provider and e-mail) takes it into its own
// account; never over a login of another account, nor a refresh token another plan here holds; a plan signed out here
// takes none until one is made here again; a login kept "Only on this PC" and an emptied one never travel, Claude Code on
// a Mac has none; an employee's PC gets the company's shared plan and its refresh comes back, the person's own stays; a
// login that comes before its account's row comes again (the engine's retry) once the row is there; a login the CLI renews
// the moment it arrives still goes back; one that comes while a sign-in to its plan runs waits for that one's end; the
// workspace of a Claude Code login comes along and is noted, and is no change of its own; of two plans at one address a login
// of another account id goes into the one of its workspace or into none, and never into the note of a sign-in that runs.

import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Account } from '../../../src/shared/model/providers.ts';
import { planWho, readNote, signedOut, writeNote } from '../../../src/runtime/accounts/cli-homes.ts';
import { loginsKind } from '../../../src/runtime/devices/sync/kinds/logins.ts';
import { markOrigin } from '../../../src/runtime/devices/sync/employee.ts';
import { firstPulled } from '../../../src/runtime/devices/sync/service.ts';
import { gate, link, makePc, Net, quietWatch, settle, unitCalls, type Pc } from './sync-net.ts';
import { plan as basePlan, until, withAccounts, withFolders } from './sync-kinds-rig.ts';

const LENA = 'per_lena000001';
const plan = (id: string, provider: Account['provider'], extra: Partial<Account> = {}): Account => basePlan(id, { provider, label: provider, ...extra });
const codexLogin = (refresh: string, at: string, accountId = 'org-1') =>
  JSON.stringify({ OPENAI_API_KEY: null, tokens: { id_token: 'id', access_token: `access-${refresh}`, refresh_token: refresh, account_id: accountId }, last_refresh: at });
const claudeLogin = (refresh: string, expiresAt: number) => JSON.stringify({ claudeAiOauth: { accessToken: `a-${refresh}`, refreshToken: refresh, expiresAt, scopes: [], subscriptionType: 'max' } });

type LoginPc = Pc & ReturnType<typeof withAccounts> & { home: string; watchers: Map<string, (event: string, name: string | null) => void>; own(account: string, provider?: string): string; done(): void };

/** A device with temporary homes, an accounts list and the logins kind on (`platform` as the CLI's files are read there). */
function withLogins(net: Net, id: string, accounts: Account[], platform: NodeJS.Platform = 'win32'): LoginPc {
  const watchers = new Map<string, (event: string, name: string | null) => void>();
  const pc = makePc(net, id);
  const folders = withFolders(pc);
  const home = path.join(folders.root, 'user');
  const plans = withAccounts(pc, accounts);
  const own = (account: string, provider = 'codex') => path.join(folders.accounts, provider, account);
  for (const account of accounts) if (account.home === 'own') account.home = own(account.id, account.provider);
  const kinds = { logins: { platform, env: {}, homeDir: home, watch: (dir: string, listener: (event: string, name: string | Buffer | null) => void) => { watchers.set(dir, listener as never); return quietWatch(); } } };
  const restart = pc.restart;
  pc.restart = (again = kinds) => restart(again); // a restart keeps these homes
  pc.restart();
  return Object.assign(pc, plans, { home, watchers, own, done: folders.done });
}

const put = async (file: string, text: string) => { await mkdir(path.dirname(file), { recursive: true }); await writeFile(file, text); };
const read = (file: string) => readFile(file, 'utf8').catch(() => undefined);
const temps = async (dir: string) => (await readdir(dir).catch(() => [] as string[])).filter((name) => name.endsWith('.tmp'));
const settled = async () => { for (let i = 0; i < 4; i++) await settle(); };
/** The CLI on `pc` rewrote `account`'s login: its home's watch fires (the kind reads it after SETTLE_MS). */
const refreshed = (pc: LoginPc, account: Account) => pc.watchers.get(account.home!)?.('rename', 'auth.json');

test('a Claude Code renewal reaches the Linux PC while both PCs are still scanning files after reconnecting', async (t) => {
  const net = new Net();
  const plans = () => [plan('acc_cl', 'claude', { home: 'own', email: 'lena@example.com' })];
  const a = withLogins(net, 'dev_a', plans(), 'win32');
  const b = withLogins(net, 'dev_b', plans(), 'linux');
  const end = gate();
  t.after(() => { end.open(); a.detach(); b.detach(); a.done(); b.done(); });
  const file = (pc: LoginPc) => path.join(pc.own('acc_cl', 'claude'), '.credentials.json');
  const first = claudeLogin('first', 1_793_800_000_000);
  await put(file(a), first);
  a.restart();
  link(a, b);
  await until(async () => await read(file(b)) === first);
  assert.equal(await read(file(b)), first);
  await settled();

  net.part(a, b);
  const scanning = new Set<string>();
  for (const pc of [a, b]) {
    const files = pc.sync.core.kinds.get('file')!;
    files.refresh = () => { scanning.add(pc.id); return end.passed; };
  }
  net.together(a, b);
  a.sync.core.online(b.id); b.sync.core.online(a.id);
  await until(() => scanning.size === 2);
  assert.equal(scanning.size, 2);
  const newer = claudeLogin('renewed', 1_793_810_000_000);
  await put(file(a), newer);
  a.watchers.get(a.own('acc_cl', 'claude'))?.('rename', '.credentials.json');
  await until(async () => await read(file(b)) === newer);
  assert.equal(await read(file(b)), newer, 'the renewal arrived before either scan ended');
  end.open();
  await settled();
});

test('a plan\'s login reaches the other PC\'s own home whole and the account is checked; the newer login wins, a refresh there comes back, nothing echoes', async (t) => {
  const net = new Net();
  const a = withLogins(net, 'dev_a', [plan('acc_cx', 'codex', { home: 'own', email: 'lena@example.com' })]);
  const b = withLogins(net, 'dev_b', [plan('acc_cx', 'codex', { home: 'own', email: 'lena@example.com', state: 'needs_login' })]); // its row came with the rows
  t.after(() => { a.done(); b.done(); });
  await put(path.join(a.own('acc_cx'), 'auth.json'), codexLogin('r1', '2026-11-04T10:00:00Z'));
  a.restart(); // the login was there before the sync started
  link(a, b);
  await settled();
  const there = path.join(b.own('acc_cx'), 'auth.json');
  await until(async () => await read(there) !== undefined);
  assert.equal(await read(there), codexLogin('r1', '2026-11-04T10:00:00Z'), 'the same login, byte for byte');
  assert.deepEqual(await temps(b.own('acc_cx')), [], 'written whole: no temp file stays');
  if (process.platform !== 'win32') assert.equal((await stat(there)).mode & 0o777, 0o600);
  assert.deepEqual(b.checked, ['acc_cx'], 'the account there is checked (it was not signed in)');
  assert.ok(b.watchers.has(b.own('acc_cx')), 'B watches the account\'s home');

  await put(there, codexLogin('r2', '2026-11-04T11:00:00Z')); // Codex refreshed on B
  refreshed(b, b.accounts[0]);
  await until(async () => await read(path.join(a.own('acc_cx'), 'auth.json')) === codexLogin('r2', '2026-11-04T11:00:00Z'));
  assert.equal(await read(path.join(a.own('acc_cx'), 'auth.json')), codexLogin('r2', '2026-11-04T11:00:00Z'), 'the refresh came back at once');
  const calls = unitCalls(net, 'logins').length;
  refreshed(a, a.accounts[0]); // A's own write of what came: no echo
  await new Promise((resolve) => setTimeout(resolve, 700));
  await settled();
  assert.equal(unitCalls(net, 'logins').length, calls, 'what came is no change of A\'s');

  await put(path.join(a.own('acc_cx'), 'auth.json'), codexLogin('r0', '2026-11-04T09:00:00Z')); // an older login appears on A
  refreshed(a, a.accounts[0]);
  await new Promise((resolve) => setTimeout(resolve, 700));
  await settled();
  await until(async () => await read(path.join(a.own('acc_cx'), 'auth.json')) === codexLogin('r2', '2026-11-04T11:00:00Z'));
  assert.equal(await read(there), codexLogin('r2', '2026-11-04T11:00:00Z'), 'an older login never replaces the newer one');
  assert.equal(await read(path.join(a.own('acc_cx'), 'auth.json')), codexLogin('r2', '2026-11-04T11:00:00Z'), 'the newer one went back to A');
});

for (const moment of ['before the sync looks at it again', 'after the sync noted what it wrote'] as const) {
  test(`a login the CLI renews the moment it arrives, ${moment}, goes back to the PC it came from`, async (t) => {
    const net = new Net();
    const a = withLogins(net, 'dev_a', [plan('acc_cx', 'codex', { home: 'own', email: 'lena@example.com' })]);
    const b = withLogins(net, 'dev_b', [plan('acc_cx', 'codex', { home: 'own', email: 'lena@example.com', state: 'needs_login' })]);
    t.after(() => { a.done(); b.done(); });
    const there = path.join(b.own('acc_cx'), 'auth.json');
    const renewed = codexLogin('r2', '2026-11-04T11:00:00Z');
    let renewals = 0;
    const renew = () => { if (!renewals++) { writeFileSync(there, renewed); refreshed(b, b.accounts[0]); } };
    if (moment === 'before the sync looks at it again') {
      const info = b.h.services.log.info.bind(b.h.services.log);
      b.h.services.log.info = (message, ...rest) => { info(message, ...rest); if (message === 'login taken from a linked device') renew(); };
    } else {
      const check = b.h.services.accounts.checkNow!.bind(b.h.services.accounts);
      b.h.services.accounts.checkNow = (id) => { renew(); return check(id); }; // the check runs the CLI, and that may renew
    }
    await put(path.join(a.own('acc_cx'), 'auth.json'), codexLogin('r1', '2026-11-04T10:00:00Z'));
    a.restart();
    link(a, b);
    await until(async () => await read(path.join(a.own('acc_cx'), 'auth.json')) === renewed);
    assert.equal(renewals, 1, 'renewed once, right after the login arrived');
    assert.equal(await read(path.join(a.own('acc_cx'), 'auth.json')), renewed, 'the PC it came from has the renewed login');
    assert.equal(await read(there), renewed, 'and the one here stays');
  });
}

test('a login renewed the moment it arrives on a PC whose clock is behind stays there, and its next renewal reaches the other PC', async (t) => {
  const net = new Net();
  const a = withLogins(net, 'dev_a', [plan('acc_cx', 'codex', { home: 'own', email: 'lena@example.com' })]);
  const b = withLogins(net, 'dev_b', [plan('acc_cx', 'codex', { home: 'own', email: 'lena@example.com', state: 'needs_login' })]);
  t.after(() => { a.done(); b.done(); });
  const [at, there] = [a, b].map((pc) => path.join(pc.own('acc_cx'), 'auth.json'));
  const behind = codexLogin('r2', '2026-11-04T09:59:00Z'); // renewed after 10:00, by a clock that says 9:59
  const info = b.h.services.log.info.bind(b.h.services.log);
  let renewals = 0;
  b.h.services.log.info = (message, ...rest) => { info(message, ...rest); if (message === 'login taken from a linked device' && !renewals++) { writeFileSync(there, behind); refreshed(b, b.accounts[0]); } };
  await put(at, codexLogin('r1', '2026-11-04T10:00:00Z'));
  a.restart();
  link(a, b);
  await until(() => renewals > 0);
  await new Promise((resolve) => setTimeout(resolve, 1200));
  await settled();
  assert.equal(await read(there), behind, 'the spent login does not come back over it');
  assert.equal(renewals, 1);
  const next = codexLogin('r3', '2026-11-04T11:00:00Z');
  await put(there, next);
  refreshed(b, b.accounts[0]);
  await until(async () => await read(at) === next);
  assert.deepEqual([await read(at), await read(there)], [next, next]);
});

test('a PC that was off has the login another one renewed meanwhile when its first pull ends; one that stays off holds nothing up for long', async (t) => {
  const net = new Net();
  const a = withLogins(net, 'dev_a', [plan('acc_cx', 'codex', { home: 'own', email: 'lena@example.com' })]);
  const b = withLogins(net, 'dev_b', [plan('acc_cx', 'codex', { home: 'own', email: 'lena@example.com' })]);
  t.after(() => { a.done(); b.done(); });
  const [at, there] = [a, b].map((pc) => path.join(pc.own('acc_cx'), 'auth.json'));
  await put(at, codexLogin('r1', '2026-11-04T10:00:00Z'));
  a.restart();
  await firstPulled(a.h.services, a.sync.core); // no other PC: no wait
  link(a, b);
  await until(async () => await read(there) !== undefined);
  await settled();

  net.part(a, b); // A is off, and B's CLI renews
  for (const pc of [a, b]) pc.h.clock.advance(60_000);
  await put(there, codexLogin('r2', '2026-11-04T11:00:00Z'));
  refreshed(b, b.accounts[0]);
  await new Promise((resolve) => setTimeout(resolve, 700));
  await settled();
  assert.equal(await read(at), codexLogin('r1', '2026-11-04T10:00:00Z'));

  a.restart(); // A starts again, and the link comes up
  net.together(a, b);
  const ready = firstPulled(a.h.services, a.sync.core, 5000);
  a.sync.core.online(b.id);
  b.sync.core.online(a.id);
  await ready;
  assert.equal(await read(at), codexLogin('r2', '2026-11-04T11:00:00Z'), 'here before the first check would try the spent one');

  net.part(a, b);
  a.restart();
  const start = Date.now();
  await firstPulled(a.h.services, a.sync.core, 50);
  assert.ok(Date.now() - start < 3000);
});

test('a login that goes into a CLI\'s default home is noted as the person\'s own or somebody else\'s, outside the CLI\'s folder', async (t) => {
  for (const signer of ['own', 'other'] as const) {
    const net = new Net();
    const a = withLogins(net, 'dev_a', [plan('acc_found', 'codex', { detected: true, email: 'lena@example.com' })]); // in ~/.codex
    const b = withLogins(net, 'dev_b', [plan('acc_found', 'codex', { home: 'own', email: 'lena@example.com' })]);
    t.after(() => { a.done(); b.done(); });
    const data = path.join(a.home, 'autark');
    Object.assign(a.h.services.host, { app: { dataDir: path.join(data, 'first'), companies: { dir: data, first: path.join(data, 'first') } } });
    const note = path.join(data, '.profiles', 'defaults', 'codex');
    await put(path.join(b.own('acc_found'), 'auth.json'), codexLogin('r1', '2026-11-04T10:00:00Z'));
    writeNote(b.own('acc_found'), { signer });
    b.restart();
    link(a, b);
    await until(async () => await read(path.join(a.home, '.codex', 'auth.json')) !== undefined);
    await until(async () => readNote(note).signer === signer);
    assert.equal(readNote(note).signer, signer);
    assert.deepEqual(await readdir(path.join(a.home, '.codex')), ['auth.json']);
  }
});

test('a login that comes while a sign-in to its plan runs waits for that one\'s end, then is taken with its mark', async (t) => {
  const net = new Net();
  const a = withLogins(net, 'dev_a', [plan('acc_cx', 'codex', { home: 'own', email: 'lena@example.com' })]);
  const b = withLogins(net, 'dev_b', [plan('acc_cx', 'codex', { home: 'own', email: 'lena@example.com' })]);
  t.after(() => { a.done(); b.done(); });
  await put(path.join(a.own('acc_cx'), 'auth.json'), codexLogin('r1', '2026-11-04T10:00:00Z'));
  writeNote(a.own('acc_cx'), { signer: 'own' });
  await mkdir(b.own('acc_cx'), { recursive: true });
  writeNote(b.own('acc_cx'), { signer: 'open', was: 'none', stamp: 'none', pid: process.pid });
  a.restart();
  link(a, b);
  await settled();
  const waiting = () => new KvRepo(b.h.db).get<{ retry: string[][] }>('sync.pos', 'dev_a')?.retry ?? [];
  await until(async () => waiting().length > 0);
  assert.deepEqual(waiting(), [['logins', 'acc_cx']]);
  assert.equal(await read(path.join(b.own('acc_cx'), 'auth.json')), undefined);
  assert.equal(readNote(b.own('acc_cx')).signer, 'open');
  writeNote(b.own('acc_cx'), { signer: undefined, was: undefined, stamp: undefined, pid: undefined }); // it was stopped
  await until(async () => readNote(b.own('acc_cx')).signer === 'own');
  assert.equal(await read(path.join(b.own('acc_cx'), 'auth.json')), codexLogin('r1', '2026-11-04T10:00:00Z'));
  assert.equal(readNote(b.own('acc_cx')).signer, 'own');
});

test('a login whose mark changes while it is read leaves without a name', async (t) => {
  const net = new Net();
  const a = withLogins(net, 'dev_a', [plan('acc_cx', 'codex', { home: 'own', email: 'lena@example.com' })]);
  t.after(() => a.done());
  await put(path.join(a.own('acc_cx'), 'auth.json'), codexLogin('r1', '2026-11-04T10:00:00Z'));
  const kind = loginsKind(a.h.services, { platform: 'win32', env: {}, homeDir: a.home });
  const reads = async (meanwhile?: () => void) => {
    writeNote(a.own('acc_cx'), { signer: 'own' });
    const reading = kind.read('acc_cx');
    meanwhile?.();
    return await reading as { signer?: string; files: unknown[] } | undefined;
  };
  assert.ok((await reads())?.signer);
  const crossed = await reads(() => writeNote(a.own('acc_cx'), { signer: 'unclear' })); // another PC's login is on its way in
  assert.equal(crossed?.files.length, 1);
  assert.equal(crossed?.signer, undefined, 'the file may be the new one already, the name the old one');
});

test('a sign-out made while the login is read stays; one from before ends, as the login there now came later', async (t) => {
  const net = new Net();
  const a = withLogins(net, 'dev_a', [plan('acc_cx', 'codex', { home: 'own', email: 'lena@example.com' })]);
  t.after(() => a.done());
  await put(path.join(a.own('acc_cx'), 'auth.json'), codexLogin('r1', '2026-11-04T10:00:00Z'));
  const kind = loginsKind(a.h.services, { platform: 'win32', env: {}, homeDir: a.home });
  const mark = (at: number) => signedOut.mark(a.h.db, { id: 'acc_cx', home: a.own('acc_cx') }, at);
  mark(1);
  assert.ok(await kind.read('acc_cx'));
  assert.equal(readNote(a.own('acc_cx')).signedOut, undefined);
  const reading = kind.read('acc_cx');
  mark(2);
  await reading;
  assert.equal(readNote(a.own('acc_cx')).signedOut, 2);
});

test('a login found in a CLI\'s default home travels and comes back there – never over a file of another account', async (t) => {
  const net = new Net();
  const a = withLogins(net, 'dev_a', [plan('acc_found', 'codex', { detected: true, email: 'lena@example.com' })]); // in ~/.codex
  const b = withLogins(net, 'dev_b', [plan('acc_found', 'codex', { home: 'own', email: 'lena@example.com', state: 'unknown' })]);
  t.after(() => { a.done(); b.done(); });
  const defaultHome = path.join(a.home, '.codex', 'auth.json');
  await put(defaultHome, codexLogin('r1', '2026-11-04T10:00:00Z'));
  a.restart();
  link(a, b);
  await until(async () => await read(path.join(b.own('acc_found'), 'auth.json')) !== undefined);
  assert.equal(await read(path.join(b.own('acc_found'), 'auth.json')), codexLogin('r1', '2026-11-04T10:00:00Z'), 'B keeps it in its own home for the account');

  await put(path.join(b.own('acc_found'), 'auth.json'), codexLogin('r2', '2026-11-04T11:00:00Z'));
  refreshed(b, b.accounts[0]);
  await until(async () => await read(defaultHome) === codexLogin('r2', '2026-11-04T11:00:00Z'));
  assert.equal(await read(defaultHome), codexLogin('r2', '2026-11-04T11:00:00Z'), 'the newer login went into ~/.codex: the same account');
  assert.deepEqual(a.checked, [], 'A\'s account was signed in already: no extra check');

  await put(defaultHome, codexLogin('x1', '2026-11-04T08:00:00Z', 'org-2')); // someone signed in another account in ~/.codex
  await put(path.join(b.own('acc_found'), 'auth.json'), codexLogin('r3', '2026-11-04T12:00:00Z'));
  refreshed(b, b.accounts[0]);
  await new Promise((resolve) => setTimeout(resolve, 700));
  await settled();
  assert.equal(await read(defaultHome), codexLogin('x1', '2026-11-04T08:00:00Z', 'org-2'), 'never over a file whose account differs');
});

test('a PC with the same login itself takes it into its own account (provider and e-mail); Gemini CLI keeps one per PC', async (t) => {
  const net = new Net();
  const a = withLogins(net, 'dev_a', [plan('acc_a', 'codex', { home: 'own', email: 'lena@example.com' }), plan('acc_ga', 'gemini-cli', { detected: true })]);
  const b = withLogins(net, 'dev_b', [plan('acc_b', 'codex', { detected: true, email: 'lena@example.com', state: 'needs_login' }), plan('acc_gb', 'gemini-cli', { detected: true })]);
  t.after(() => { a.done(); b.done(); });
  await put(path.join(a.own('acc_a'), 'auth.json'), codexLogin('r1', '2026-11-04T10:00:00Z'));
  const geminiCreds = JSON.stringify({ access_token: 'g', refresh_token: 'gr', expiry_date: 1_793_800_000_000 });
  await put(path.join(a.home, '.gemini', 'oauth_creds.json'), geminiCreds);
  await put(path.join(a.home, '.gemini', 'google_accounts.json'), JSON.stringify({ active: 'lena@example.com', old: [] }));
  a.restart();
  link(a, b);
  await until(async () => await read(path.join(b.home, '.gemini', 'google_accounts.json')) !== undefined && await read(path.join(b.home, '.codex', 'auth.json')) !== undefined);
  assert.equal(await read(path.join(b.home, '.codex', 'auth.json')), codexLogin('r1', '2026-11-04T10:00:00Z'), 'into B\'s own Codex login');
  assert.deepEqual(b.checked, ['acc_b']);
  assert.equal(await read(path.join(b.home, '.gemini', 'oauth_creds.json')), geminiCreds);
  assert.equal(await read(path.join(b.home, '.gemini', 'google_accounts.json')), JSON.stringify({ active: 'lena@example.com', old: [] }), 'both of its files');
});

test('never over a login of another account; a refresh token another plan here holds is neither sent nor taken', async (t) => {
  const net = new Net();
  const a = withLogins(net, 'dev_a', [plan('acc_cx', 'codex', { home: 'own', email: 'lena@example.com' }), plan('acc_c2', 'claude', { home: 'own' }), plan('acc_c3', 'claude', { home: 'own' })]);
  const b = withLogins(net, 'dev_b', [plan('acc_cx', 'codex', { home: 'own', email: 'lena@example.com' }), plan('acc_c2', 'claude', { home: 'own' }), plan('acc_c3', 'claude', { home: 'own' })]);
  t.after(() => { a.done(); b.done(); });
  const cred = (pc: LoginPc, account: string) => path.join(pc.own(account, 'claude'), '.credentials.json');
  await put(path.join(a.own('acc_cx'), 'auth.json'), codexLogin('r1', '2026-11-04T10:00:00Z'));
  await put(path.join(b.own('acc_cx'), 'auth.json'), codexLogin('y1', '2026-11-04T09:00:00Z', 'org-2')); // B signed this plan in with another account
  // On A, Claude Code 2's home holds Claude Code 3's login: whose it is stays unclear, so A sends neither.
  await put(cred(a, 'acc_c2'), claudeLogin('r3', 1_793_900_000_000));
  await put(cred(a, 'acc_c3'), claudeLogin('r3', 1_793_900_000_000));
  await put(cred(b, 'acc_c2'), claudeLogin('r2', 1_793_800_000_000));
  await put(cred(b, 'acc_c3'), claudeLogin('r3', 1_793_800_000_000));
  a.restart();
  b.restart();
  link(a, b);
  await settled();
  await new Promise((resolve) => setTimeout(resolve, 300));
  await settled();
  assert.equal(await read(path.join(b.own('acc_cx'), 'auth.json')), codexLogin('y1', '2026-11-04T09:00:00Z', 'org-2'), 'the newer login of another account stays out');
  assert.equal(await read(cred(b, 'acc_c2')), claudeLogin('r2', 1_793_800_000_000), 'one login in two plans: sent by neither');
  assert.equal(await read(cred(b, 'acc_c3')), claudeLogin('r3', 1_793_800_000_000));
  assert.deepEqual(b.checked, []);
  // An arriving copy of a token another plan here holds is not taken either (B's Claude Code 3 holds r3).
  const unit = { k: 'logins', id: 'acc_c2', l: 1_000_000, by: a.id, at: a.h.clock.now() + 9_000, s: { provider: 'claude', at: 1_793_950_000_000, files: [{ name: '.credentials.json', data: Buffer.from(claudeLogin('r3', 1_793_950_000_000)).toString('base64') }] } };
  await b.sync.receive([unit], a.id);
  assert.equal(await read(cred(b, 'acc_c2')), claudeLogin('r2', 1_793_800_000_000), 'plan 2 keeps its own login');
});

test('persons told apart on one PC: a refresh token in any of its plan stores is still neither sent nor taken', async (t) => {
  const store = path.join('.profiles', '00000000-0000-0000-0000-000000000002');
  for (const moved of [true, false]) { // this company runs in a store of its own / in the old one
    const net = new Net();
    const a = withLogins(net, 'dev_a', []);
    const b = withLogins(net, 'dev_b', [plan('acc_c2', 'claude', { home: 'own' })]);
    t.after(() => { a.done(); b.done(); });
    const old = b.h.services.paths.accounts;
    if (moved) b.h.services.paths.accounts = path.join(old, store);
    const twin = path.join(old, ...(moved ? [] : [store]), 'claude', 'acc_theirs', '.credentials.json'); // no account of this company
    await put(twin, claudeLogin('r3', 1_793_800_000_000));
    const unit = { k: 'logins', id: 'acc_c2', l: 1_000_000, by: 'dev_a', at: b.h.clock.now() + 9_000, s: { provider: 'claude', at: 1_793_950_000_000, files: [{ name: '.credentials.json', data: Buffer.from(claudeLogin('r3', 1_793_950_000_000)).toString('base64') }] } };
    link(a, b);
    await b.sync.receive([unit], a.id);
    assert.equal(await read(path.join(b.own('acc_c2', 'claude'), '.credentials.json')), undefined, moved ? 'held in the old store' : 'held in another person\'s store');
    await b.sync.receive([{ ...unit, l: 1_000_001, s: { ...unit.s, files: [{ name: '.credentials.json', data: Buffer.from(claudeLogin('r4', 1_793_950_000_000)).toString('base64') }] } }], a.id);
    assert.equal(await read(path.join(b.own('acc_c2', 'claude'), '.credentials.json')), claudeLogin('r4', 1_793_950_000_000), 'a login of its own comes in');
  }
});

test('a plan signed out here takes no login until one is made here again; one not shared with others still reaches the user\'s own PCs', async (t) => {
  const net = new Net();
  const a = withLogins(net, 'dev_a', [plan('acc_cx', 'codex', { home: 'own', email: 'lena@example.com', state: 'needs_login' }), plan('acc_mine', 'codex', { home: 'own', thisPcOnly: true })]);
  const b = withLogins(net, 'dev_b', [plan('acc_cx', 'codex', { home: 'own', email: 'lena@example.com' }), plan('acc_mine', 'codex', { home: 'own' })]);
  t.after(() => { a.done(); b.done(); });
  const mine = path.join(a.own('acc_cx'), 'auth.json');
  const theirs = path.join(b.own('acc_cx'), 'auth.json');
  await put(theirs, codexLogin('r2', '2026-11-04T11:00:00Z'));
  await put(path.join(a.own('acc_mine'), 'auth.json'), codexLogin('m1', '2026-11-04T11:00:00Z', 'org-9'));
  await mkdir(a.own('acc_cx'), { recursive: true });
  signedOut.mark(a.h.db, a.accounts[0], 1); // the person signed out on A (the CLI removed the file; the mark is the home's)
  a.restart();
  b.restart();
  link(a, b);
  await settled();
  assert.equal(await read(mine), undefined, 'A stays signed out');
  assert.deepEqual(a.checked, []);
  assert.equal(await read(path.join(b.own('acc_mine'), 'auth.json')), codexLogin('m1', '2026-11-04T11:00:00Z', 'org-9'), 'U14: the person\'s own PC gets it, shared with others or not');

  await put(mine, codexLogin('r3', '2026-11-04T12:00:00Z')); // the person signed in on A again
  refreshed(a, a.accounts[0]);
  await until(async () => await read(theirs) === codexLogin('r3', '2026-11-04T12:00:00Z'));
  assert.equal(signedOut.has(a.h.db, a.accounts[0]), false, 'a login here ends the mark');
  assert.equal(await read(theirs), codexLogin('r3', '2026-11-04T12:00:00Z'), 'and goes to B');
  await put(theirs, codexLogin('r4', '2026-11-04T13:00:00Z'));
  refreshed(b, b.accounts[0]);
  await until(async () => await read(mine) === codexLogin('r4', '2026-11-04T13:00:00Z'));
  assert.equal(await read(mine), codexLogin('r4', '2026-11-04T13:00:00Z'), 'B\'s refresh reaches A again');
});

test('22.11.2026: a shared plan goes to an employee\'s PC and its refresh comes back; the person\'s own plan stays; a Mac keeps it in the Keychain', async (t) => {
  const net = new Net();
  const a = withLogins(net, 'dev_a', [plan('acc_cl', 'claude', { home: 'own' }), plan('acc_lena', 'claude', { home: 'own', state: 'needs_login' })]);
  const e = withLogins(net, 'dev_e', [plan('acc_cl', 'claude', { home: 'own', state: 'needs_login' }), plan('acc_lena', 'claude', { home: 'own' })]);
  const mac = withLogins(net, 'dev_mac', [plan('acc_cl', 'claude', { home: 'own', state: 'needs_login' })], 'darwin');
  t.after(() => { a.done(); e.done(); mac.done(); });
  markOrigin(e.h.db, { t: 'accounts', id: 'acc_cl', row: {} }, 'dev_a', 0); // the company's plan came with its row
  const file = (pc: LoginPc, account: string) => path.join(pc.own(account, 'claude'), '.credentials.json');
  await put(file(a, 'acc_cl'), claudeLogin('r', 1_793_800_000_000));
  await put(file(e, 'acc_lena'), claudeLogin('lena', 1_793_800_000_000));
  for (const pc of [a, e]) pc.restart();
  link(a, e, LENA);
  link(a, mac);
  await until(async () => await read(file(e, 'acc_cl')) !== undefined && e.checked.length > 0);
  assert.equal(await read(file(e, 'acc_cl')), claudeLogin('r', 1_793_800_000_000), 'the company\'s plan reaches the employee\'s PC');
  assert.deepEqual(e.checked, ['acc_cl']);
  assert.equal(await read(file(mac, 'acc_cl')), undefined, 'a Mac keeps it in the Keychain: nothing written');

  await put(file(e, 'acc_cl'), claudeLogin('r2', 1_793_850_000_000)); // Claude Code refreshed there
  e.watchers.get(e.own('acc_cl', 'claude'))?.('rename', '.credentials.json');
  await until(async () => await read(file(a, 'acc_cl')) === claudeLogin('r2', 1_793_850_000_000));
  assert.equal(await read(file(a, 'acc_cl')), claudeLogin('r2', 1_793_850_000_000), 'its refresh comes back to the company');
  assert.equal(await read(file(a, 'acc_lena')), undefined, 'the person\'s own plan stays on their PC');
});

test('the workspace of a Claude Code login is noted on the other PC, goes on from there, and is forgotten with that login', async (t) => {
  const net = new Net();
  const plans = (home: Partial<Account> = {}) => [plan('acc_cl', 'claude', { home: 'own', email: 'lena@example.com', ...home })];
  const a = withLogins(net, 'dev_a', plans());
  const b = withLogins(net, 'dev_b', plans({ state: 'needs_login' }));
  t.after(() => { a.done(); b.done(); });
  const file = (pc: LoginPc) => path.join(pc.own('acc_cl', 'claude'), '.credentials.json');
  const who = (pc: LoginPc) => planWho(pc.accounts[0]!, {}, pc.home);
  const renew = async (pc: LoginPc, refresh: string, at: number) => { await put(file(pc), claudeLogin(refresh, at)); pc.watchers.get(pc.own('acc_cl', 'claude'))?.('rename', '.credentials.json'); };
  await put(file(a), claudeLogin('r1', 1_793_800_000_000));
  await put(path.join(a.own('acc_cl', 'claude'), '.claude.json'), JSON.stringify({ oauthAccount: { emailAddress: 'lena@example.com', organizationUuid: 'org-own' } }));
  a.restart();
  link(a, b);
  await until(async () => await read(file(b)) !== undefined && who(b) !== undefined);
  assert.ok(who(a));
  assert.equal(who(b), who(a), 'the same workspace, though its .claude.json did not come');
  await settled();
  const units = unitCalls(net, 'logins').length;
  for (const pc of [a, b]) pc.watchers.get(pc.own('acc_cl', 'claude'))?.('rename', '.autark-login.json');
  await settled();
  assert.equal(unitCalls(net, 'logins').length, units, 'nothing echoes');

  await renew(b, 'r2', 1_793_810_000_000);
  await until(async () => await read(file(a)) === claudeLogin('r2', 1_793_810_000_000));
  await until(async () => readNote(a.own('acc_cl', 'claude')).who !== undefined); // told after the file: else it lands on the note cleared below
  assert.equal(who(a), who(b), 'a renewal there leaves it known on both');

  await rm(path.join(a.own('acc_cl', 'claude'), '.claude.json'));
  writeNote(a.own('acc_cl', 'claude'), { who: undefined }); // as a PC with an older version: it names none
  await renew(a, 'r3', 1_793_820_000_000);
  await until(async () => await read(file(b)) === claudeLogin('r3', 1_793_820_000_000));
  await until(async () => who(b) === undefined);
  assert.equal(who(b), undefined, 'a login nobody names a workspace for is not taken for the one before');
});

test('of two plans at one address a login goes into the one of its workspace, and into neither when no plan here is of it', async (t) => {
  const at = (hours: number) => 1_793_800_000_000 + hours * 3_600_000;
  const net = new Net();
  const mine = (id: string) => plan(id, 'claude', { home: 'own', email: 'lena@example.com' });
  const a = withLogins(net, 'dev_a', [mine('acc_seat')]);
  const b = withLogins(net, 'dev_b', [mine('acc_own'), mine('acc_team')]);
  t.after(() => { a.done(); b.done(); });
  const file = (pc: LoginPc, id: string) => path.join(pc.own(id, 'claude'), '.credentials.json');
  const signIn = async (pc: LoginPc, id: string, refresh: string, hours: number, org: string) => {
    await put(file(pc, id), claudeLogin(refresh, at(hours)));
    await put(path.join(pc.own(id, 'claude'), '.claude.json'), JSON.stringify({ oauthAccount: { emailAddress: 'lena@example.com', organizationUuid: org } }));
  };
  await signIn(b, 'acc_own', 'own-1', 1, 'org-own');
  await signIn(b, 'acc_team', 'team-1', 1, 'org-team');
  await signIn(a, 'acc_seat', 'team-2', 5, 'org-team');
  for (const pc of [a, b]) pc.restart();
  link(a, b);
  await until(async () => await read(file(b, 'acc_team')) === claudeLogin('team-2', at(5)));
  await settled();
  assert.equal(await read(file(b, 'acc_team')), claudeLogin('team-2', at(5)), 'the plan of the same workspace takes it');
  assert.equal(await read(file(b, 'acc_own')), claudeLogin('own-1', at(1)), 'the other one keeps its own');

  await signIn(a, 'acc_seat', 'third-1', 9, 'org-third');
  a.watchers.get(a.own('acc_seat', 'claude'))?.('rename', '.credentials.json');
  await new Promise((resolve) => setTimeout(resolve, 1200));
  await settled();
  assert.deepEqual([await read(file(b, 'acc_own')), await read(file(b, 'acc_team'))], [claudeLogin('own-1', at(1)), claudeLogin('team-2', at(5))], 'a third workspace is neither of them');
  assert.equal(await read(file(a, 'acc_seat')), claudeLogin('third-1', at(9)));
});

test('a sign-in that runs keeps its note as it is when the same login comes with its workspace', async (t) => {
  const net = new Net();
  const mine = () => [plan('acc_cl', 'claude', { home: 'own', email: 'lena@example.com' })];
  const a = withLogins(net, 'dev_a', mine());
  const b = withLogins(net, 'dev_b', mine());
  t.after(() => { a.done(); b.done(); });
  for (const pc of [a, b]) await put(path.join(pc.own('acc_cl', 'claude'), '.credentials.json'), claudeLogin('r1', 1_793_800_000_000));
  await put(path.join(a.own('acc_cl', 'claude'), '.claude.json'), JSON.stringify({ oauthAccount: { emailAddress: 'lena@example.com', organizationUuid: 'org-own' } }));
  writeNote(b.own('acc_cl', 'claude'), { signer: 'open', was: 'own', stamp: 'none', pid: process.pid });
  a.restart();
  link(a, b);
  await settled();
  await new Promise((resolve) => setTimeout(resolve, 200));
  await settled();
  const calls = unitCalls(net, 'logins').length;
  assert.ok(calls > 0, 'it came');
  assert.deepEqual([readNote(b.own('acc_cl', 'claude')).signer, readNote(b.own('acc_cl', 'claude')).who], ['open', undefined]);
});

test('a login that comes before its account\'s row is answered as failed and comes again once the row is there', async (t) => {
  const net = new Net();
  const a = withLogins(net, 'dev_a', [plan('acc_cx', 'codex', { home: 'own', email: 'lena@example.com' })]);
  const b = withLogins(net, 'dev_b', []);
  t.after(() => { a.done(); b.done(); });
  await put(path.join(a.own('acc_cx'), 'auth.json'), codexLogin('r1', '2026-11-04T10:00:00Z'));
  a.restart();
  link(a, b);
  await settled();
  const waiting = () => new KvRepo(b.h.db).get<{ retry: string[][] }>('sync.pos', 'dev_a')?.retry ?? [];
  assert.deepEqual(waiting(), [['logins', 'acc_cx']], 'not applied: asked for again');
  b.set(plan('acc_cx', 'codex', { home: b.own('acc_cx'), email: 'lena@example.com', state: 'needs_login' })); // the row arrives
  await until(async () => await read(path.join(b.own('acc_cx'), 'auth.json')) !== undefined);
  assert.equal(await read(path.join(b.own('acc_cx'), 'auth.json')), codexLogin('r1', '2026-11-04T10:00:00Z'), 'the engine sent it again');
  await settled();
  assert.deepEqual(waiting(), [], 'nothing left to ask for');
});
