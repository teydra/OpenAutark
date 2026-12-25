// 2.1.272: copies of cloud sessions that cut-off looks left on a PC go by themselves after the start (cloud/claude/left.ts in the
// app's own wiring, compose/cloud.ts), without a machine, a look or a plan that still stands in Autark. All files are real ones.

import assert from 'node:assert/strict';
import { existsSync, mkdirSync, utimesSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { createCloud, stopCloud } from '../../../src/runtime/compose/cloud.ts';
import { projectFolder } from '../../../src/runtime/engines/claude/stale.ts';
import type { Account } from '../../../src/shared/model/providers.ts';
import { MemoryLogger } from '../fakes.ts';
import { rpcFixture } from '../rpc/s1-helpers.ts';
import { FakeClock } from './fake.ts';

const SESSION = '11111111-0000-4000-8000-000000000000';
const DAY = 24 * 60;

/** A PC with two companies: the first one, and company-3, whose Autark this is. No Claude Code can be started here. */
function pc(t: TestContext) {
  const f = rpcFixture();
  const root = path.dirname(f.paths.data);
  const companies = { first: path.join(root, 'Autark'), dir: path.join(root, 'Autark Companies') };
  const paths = { ...f.paths, data: path.join(companies.dir, 'company-3'), accounts: path.join(companies.dir, 'logins') };
  const own = path.join(root, 'person', '.claude');
  const before = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = own; // the CLI's default home, so that no test looks into the one of whoever runs it
  const accounts: Partial<Account>[] = [];
  const log = new MemoryLogger();
  let started = 0;
  Object.assign(f.services, {
    paths, log, host: { ...f.services.host, app: { dataDir: paths.data, companies } }, secrets: { redact: (text: string) => text },
    accounts: { list: () => accounts, get: (id: string) => accounts.find((one) => one.id === id) },
  });
  t.after(() => {
    stopCloud(f.services); f.cleanup();
    if (before === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = before;
  });
  /** A session of `cwd` in `home`, last written so many minutes ago: its transcript and the folder beside it. */
  const session = (home: string, cwd: string, minutes = DAY, name = SESSION): string => {
    const file = path.join(home, 'projects', projectFolder(cwd), `${name}.jsonl`);
    mkdirSync(file.slice(0, -'.jsonl'.length), { recursive: true });
    writeFileSync(path.join(file.slice(0, -'.jsonl'.length), 'result.txt'), 'long');
    writeFileSync(file, 'a copy');
    const at = new Date(Date.now() - minutes * 60_000); utimesSync(file, at, at);
    return file;
  };
  const clock = new FakeClock();
  return {
    companies, own, accounts, log, session, clock, started: () => started, services: f.services,
    login: (id: string) => path.join(paths.accounts, 'claude', id),
    cwdOf: (data: string) => path.join(data, 'cloud', 'cwd'),
    start: () => createCloud(f.services, { supervisor: {} as never, finder: { find: async () => { started += 1; return null; } }, clock }),
  };
}

const there = (file: string): [boolean, boolean] => [existsSync(file), existsSync(file.slice(0, -'.jsonl'.length))];

/** Until the first pass is over: the clock is asked for the next one. */
async function passed(clock: FakeClock): Promise<void> {
  for (const end = Date.now() + 10_000; clock.naps < 2 && Date.now() < end;) await new Promise((resolve) => { setTimeout(resolve, 5); });
  assert.equal(clock.naps, 2, 'the first pass ended');
}

test('after the start the copies go from every login on this PC, with no cloud machine and no look', async (t) => {
  const p = pc(t);
  const cwd = p.cwdOf(path.join(p.companies.dir, 'company-3'));
  p.accounts.push(
    { id: 'acc_used', provider: 'claude', auth: 'cli', enabled: true, home: p.login('acc_used') },
    { id: 'acc_off', provider: 'claude', auth: 'cli', enabled: false, state: 'needs_login', home: path.join(p.companies.dir, 'company-3', 'accounts', 'claude', 'acc_off') },
    { id: 'acc_found', provider: 'claude', auth: 'cli', enabled: true },
  );
  const copies = [
    p.session(p.accounts[0].home!, cwd), p.session(p.accounts[1].home!, cwd), p.session(p.own, cwd),
    p.session(p.login('acc_removed'), cwd), // its plan is no longer in Autark; the login's home stays on the PC
    p.session(path.join(p.companies.dir, 'logins', '.profiles', 'prf_one', 'claude', 'acc_theirs'), cwd),
  ];
  p.start();
  await passed(p.clock);
  assert.deepEqual(copies.map(there), copies.map(() => [false, false]));
  assert.equal(p.started(), 0, 'no program was looked for');
  assert.deepEqual(p.log.entries.map(({ level, data }) => [level, data]), [['info', { sessions: copies.length }]]);
});

test('each company of the PC has a cloud folder of its own: those of the others go too, also of one that is not there any more', async (t) => {
  const p = pc(t);
  const home = p.login('acc_shared');
  const copies = [p.companies.first, ...['company-3', 'company-4', 'company-12'].map((id) => path.join(p.companies.dir, id))].map((data) => p.session(home, p.cwdOf(data)));
  assert.equal(new Set(copies).size, 4);
  p.start();
  await passed(p.clock);
  assert.deepEqual(copies.map(there), copies.map(() => [false, false]));
});

test('everything else in a login stays: a look that may still run, other names, and every other project folder', async (t) => {
  const p = pc(t);
  const home = p.login('acc_one'); const data = path.join(p.companies.dir, 'company-3');
  const stays = [
    p.session(home, p.cwdOf(data), 5), // a look of five minutes ago may still write it
    p.session(home, p.cwdOf(data), DAY, 'notes'),
    p.session(home, path.join(data, 'workspace')),
    p.session(home, path.join(data, 'workspace', 'cloud', 'cwd')),
    p.session(home, path.join(p.own, 'work', 'company-3', 'cloud', 'cwd')), // a person's folder that only ends alike
    p.session(home, path.join(data, 'cloud', 'cwd', 'inner')),
    p.session(home, path.join(data, 'cloud')),
    p.session(p.login('default'), path.join(data, 'workspace')),
  ];
  const goes = p.session(home, p.cwdOf(data), 30, '22222222-0000-4000-8000-000000000000');
  p.start();
  await passed(p.clock);
  assert.deepEqual(there(goes), [false, false]);
  assert.deepEqual(stays.map(there), stays.map(() => [true, true]));
});

test('an Autark that ends before that deletes nothing any more, and plans that cannot be read stop nothing', async (t) => {
  const p = pc(t);
  const copy = p.session(p.login('acc_one'), p.cwdOf(path.join(p.companies.dir, 'company-3')));
  p.start();
  stopCloud(p.services);
  for (let round = 0; round < 20; round++) await new Promise((resolve) => { setImmediate(resolve); });
  assert.deepEqual([there(copy), p.clock.naps], [[true, true], 1]);

  p.services.accounts.list = () => { throw new Error('database is locked'); };
  p.clock.naps = 0;
  p.start();
  await passed(p.clock);
  assert.deepEqual([there(copy), p.log.entries.map(({ level, data }) => [level, data])], [[true, true], [['warn', { error: 'Error: database is locked' }]]]);
});
