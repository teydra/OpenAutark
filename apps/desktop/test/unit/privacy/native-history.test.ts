// The person's "Delete histories" of a Claude Code account (privacy/native-history.ts): `claude purge --all --yes`
// runs only on request, only for this app's isolated homes, never during a running turn, and its sessions start
// fresh; ClaudeEngine.purgeHistories runs the CLI with the account's CLAUDE_CONFIG_DIR and reads its answer.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { claimHome } from '../../../src/runtime/accounts/home-access.ts';
import { AccountRepo } from '../../../src/runtime/accounts/repo.ts';
import { createDataLifecycle } from '../../../src/runtime/compose/data-lifecycle.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { NativeHistory } from '../../../src/runtime/privacy/native-history.ts';
import { profileLogins } from '../../../src/runtime/root/profiles.ts';
import { homeRoots } from '../../../src/runtime/system/paths.ts';
import { ClaudeEngine } from '../../../src/runtime/engines/claude/engine.ts';
import { PURGE_ARGS } from '../../../src/runtime/engines/claude/purge.ts';
import type { Engine } from '../../../src/runtime/engines/types.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { account, fakeFinder, fakeSpawn, helpAnswered, memoryFiles, testSupervisor, tick, turnInput } from '../engines/fakes.ts';
import { clock, memoryDb } from '../store/helpers.ts';

const ROOT = path.resolve('/data/accounts');
const LOGINS = path.resolve('/companies/logins'); // this PC's logins folder (Paths.accounts)

function world(engines: Partial<Record<string, Partial<Engine>>>, accounts = [account({ id: 'acc_codex' })]) {
  const db = memoryDb();
  const time = clock();
  const history = new NativeHistory({ db, clock: time, accounts: () => accounts, engine: (id) => engines[id] as Engine | undefined, accountsRoots: homeRoots({ data: path.dirname(ROOT), accounts: LOGINS }) });
  const run = (agentId: string, status: string, accountId = 'acc_codex') => db.run(`INSERT INTO runs (id, agent_id, trigger, status, account_id, engine) VALUES (?, ?, 'message', ?, ?, 'codex')`, [`run_${agentId}_${status}`, agentId, status, accountId]);
  const session = (agentId: string, engine: string, ref: string, accountId: string) => db.run(
    `INSERT INTO engine_sessions (agent_id, conversation_id, engine, account_id, session_ref, cursor_seq, generation, updated_at) VALUES (?, 'chat_1', ?, ?, ?, 0, 0, ?)`, [agentId, engine, accountId, ref, time.now()]);
  return { db, time, history, run, session, accounts };
}

test('Claude Code: purge only for this app\'s own homes, never during a running turn; its sessions start fresh', async () => {
  const purged: string[] = [];
  const claude = { purgeHistories: async (item: { id: string }) => { purged.push(item.id); return { purged: true }; } };
  const own = account({ id: 'acc_own', provider: 'claude', label: 'Claude · work', home: path.join(ROOT, 'claude', 'acc_own') });
  const detected = account({ id: 'acc_mine', provider: 'claude', label: 'Claude · mine', home: path.resolve('/home/me/.claude'), detected: true });
  const w = world({ claude }, [own, detected]);
  w.session('ag_a', 'claude', 'uuid-a', 'acc_own');
  w.session('ag_b', 'codex', 'thr_b', 'acc_own');
  await assert.rejects(w.history.purgeClaude('acc_mine'), (error: unknown) => error instanceof WorkforceError && error.code === 'bad_request');
  w.run('ag_a', 'running', 'acc_own');
  await assert.rejects(w.history.purgeClaude('acc_own'), (error: unknown) => error instanceof WorkforceError && error.code === 'conflict');
  w.db.run(`UPDATE runs SET status = 'done'`);
  const result = await w.history.purgeClaude('acc_own');
  assert.deepEqual(result, { accountId: 'acc_own', label: 'Claude · work', purged: true, renewed: 1 });
  assert.deepEqual(purged, ['acc_own']);
  assert.deepEqual(w.db.all<{ engine: string }>('SELECT engine FROM engine_sessions').map((row) => row.engine), ['codex'], 'only the Claude sessions of that account renew');
});

test('the app\'s own homes are those in this PC\'s logins folder and those that stayed in <data>/accounts (macOS, a move refused)', async () => {
  const shared = account({ id: 'acc_shared', provider: 'claude', label: 'Claude · shared', home: path.join(LOGINS, 'claude', 'acc_shared') });
  const stayed = account({ id: 'acc_mac', provider: 'claude', label: 'Claude · mac', home: path.join(ROOT, 'claude', 'acc_mac') });
  const other = account({ id: 'acc_other', provider: 'claude', label: 'Claude · other', home: path.resolve('/elsewhere/claude/acc_other') });
  const w = world({ claude: {} }, [shared, stayed, other]);
  const code = (accountId: string) => w.history.purgeClaude(accountId).then(() => 'ok', (error: unknown) => (error as WorkforceError).code);
  // An own home passes the home check and reaches the engine (this fake cannot purge); another folder is refused first.
  assert.deepEqual([await code('acc_shared'), await code('acc_mac'), await code('acc_other')], ['unavailable', 'unavailable', 'bad_request']);
});

test('Claude Code: a home another person\'s company here also runs is never purged; one\'s own companies share theirs', async (t) => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'wf-purge-'));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 3 }));
  const companies = { first: path.join(root, 'first'), dir: path.join(root, 'more') };
  const logins = path.join(companies.dir, 'logins');
  const other = '00000000-0000-0000-0000-000000000002';
  const sibling = path.join(companies.dir, 'company-2');
  mkdirSync(companies.first);
  mkdirSync(sibling, { recursive: true });
  const bind = (folder: string, value: object) => writeFileSync(path.join(folder, '.local-profile.json'), JSON.stringify(value));
  bind(companies.first, { id: 'legacy', shown: 'legacy' });
  // Recorded as this person's from the start, so each refusal below comes from the companies' rows as they are now.
  const own = account({ id: 'acc_own', provider: 'claude', home: claimHome({ dataDir: companies.first, companies }, logins, 'claude', 'acc_own') });
  assert.equal(own.home, path.join(logins, 'claude', 'acc_own'));
  const book = path.join(sibling, 'workforce.db');
  const adopted = (home: string) => {
    const db = new Db(book);
    migrate(db);
    db.run('DELETE FROM accounts');
    new AccountRepo(db).save(account({ id: 'acc_adopted', provider: 'claude', home }));
    db.close();
  };
  const purged: string[] = [];
  const db = memoryDb();
  const s = {
    db, clock: clock(), paths: { data: companies.first, accounts: logins }, settings: { get: () => ({}) }, accounts: { list: () => [own] },
    engines: { get: () => ({ purgeHistories: async (item: { id: string }) => { purged.push(item.id); return { purged: true }; } }) },
    host: { app: { dataDir: companies.first, companies } },
  } as unknown as RuntimeServices;
  createDataLifecycle(s);
  db.run(`INSERT INTO engine_sessions (agent_id, conversation_id, engine, account_id, session_ref, cursor_seq, generation, updated_at) VALUES ('ag_a', 'chat_1', 'claude', 'acc_own', 'uuid-a', 0, 0, 1)`);
  const refused = async (why: string) => {
    await assert.rejects(s.privacy!.purgeProviderHistory('acc_own'), (error: unknown) => error instanceof WorkforceError && error.code === 'conflict', why);
    assert.deepEqual(purged, [], why);
    assert.equal(db.all('SELECT 1 FROM engine_sessions').length, 1, 'its sessions stay too');
  };
  adopted(own.home);
  bind(sibling, { id: other, company: 'Stan' });
  await refused('another profile runs this home');
  bind(sibling, { id: 'legacy', shown: other });
  await refused('one plan store, but another person');
  writeFileSync(path.join(sibling, '.local-profile.json'), '{');
  await refused('whose company it is cannot be read');
  bind(sibling, { id: other, company: 'Stan' });
  for (const suffix of ['', '-wal', '-shm']) rmSync(book + suffix, { force: true });
  writeFileSync(book, 'not a database');
  await refused('its accounts cannot be read');

  rmSync(book);
  adopted(path.join(logins, 'claude', 'acc_else'));
  assert.equal((await s.privacy!.purgeProviderHistory('acc_own')).purged, true, 'that person runs another home');
  adopted(own.home);
  bind(sibling, { id: 'legacy', company: 'Mine too' });
  assert.equal((await s.privacy!.purgeProviderHistory('acc_own')).purged, true, 'the same person\'s company');

  bind(sibling, { id: other, company: 'Stan' });
  profileLogins({ dataDir: sibling, companies }); // that person's company starts with it
  adopted(path.join(logins, 'claude', 'acc_else'));
  purged.length = 0;
  await assert.rejects(s.privacy!.purgeProviderHistory('acc_own'), { code: 'conflict' }, 'their row is gone, their transcripts are not');
  assert.deepEqual(purged, []);
});

test('engine: Claude Code runs purge with the account home and reads its answer', async () => {
  const answers = [{ code: 0, out: 'Purged 3 item(s) across all projects.' }, { code: 1, out: 'No Claude Code project state found under /h.' }, { code: 2, out: 'boom' }];
  const calls: Array<{ args: string[]; env?: NodeJS.ProcessEnv }> = [];
  const cli = fakeSpawn(({ child, args, options }) => {
    calls.push({ args, env: options.env });
    const answer = answers[calls.length - 1];
    setImmediate(() => { child.stdout.write(answer.out); child.exit(answer.code); });
  });
  const claude = new ClaudeEngine({ supervisor: testSupervisor(cli.spawn), finder: fakeFinder({ claude: '/bin/claude' }), tempDir: '/tmp' });
  const home = account({ provider: 'claude', home: '/data/accounts/claude/acc_1' });
  assert.deepEqual(await claude.purgeHistories(home), { purged: true });
  assert.deepEqual(await claude.purgeHistories(home), { purged: false, message: 'Claude Code had no stored sessions for this account.' });
  await assert.rejects(claude.purgeHistories(home), /could not delete its histories \(exit 2\)/);
  assert.deepEqual(calls[0].args, [...PURGE_ARGS]);
  assert.equal(calls[0].env?.CLAUDE_CONFIG_DIR, '/data/accounts/claude/acc_1');
});

test('Claude Code: a turn of the account that starts during the purge waits for it; a second purge is refused meanwhile', async () => {
  const order: string[] = [];
  let finish: (() => void) | undefined;
  const cli = fakeSpawn((call) => {
    if (helpAnswered(call)) return;
    const { child, args } = call;
    if (args[0] === 'purge') {
      order.push('purge');
      finish = () => { child.stdout.write('Purged 1 item(s) across all projects.'); child.exit(0); };
    } else {
      order.push('turn');
      // One line first: a start that ends without any line is a refused lean flag, retried today's way (B-049 F2, claude/lean.ts).
      setImmediate(() => { child.send({ type: 'system', subtype: 'init' }); child.exit(1); });
    }
  });
  const claude = new ClaudeEngine({ supervisor: testSupervisor(cli.spawn), finder: fakeFinder({ claude: '/bin/claude' }), tempDir: '/tmp', files: memoryFiles().files });
  const home = account({ id: 'acc_own', provider: 'claude', home: '/data/accounts/claude/acc_own' });
  const purge = claude.purgeHistories(home);
  await assert.rejects(claude.purgeHistories(home), /already deleting/);
  const turn = claude.run(turnInput({ account: home, model: 'claude-sonnet-4-5' }).input);
  for (let index = 0; index < 5; index++) await tick();
  assert.deepEqual(order, ['purge'], 'the turn has not started its CLI');
  finish!();
  assert.deepEqual(await purge, { purged: true });
  await turn;
  assert.deepEqual(order, ['purge', 'turn'], 'it starts once the purge ended');
  const other = claude.run(turnInput({ runId: 'run_2', account: account({ id: 'acc_other', provider: 'claude' }), model: 'claude-sonnet-4-5' }).input);
  await other;
  assert.deepEqual(order, ['purge', 'turn', 'turn'], 'other accounts never wait');
});
