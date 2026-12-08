// 07.12.2026 (live: Claude plans reached a PC by device sync, `claude` was never installed there, and for an hour no model
// could answer): a failing check keeps its reason on the account (Account.checkMessage, logged once per new reason), a check
// that finds no program for a Codex/Claude Code plan installs it in the background (accounts/cli-installs.ts) with the one
// waiting rule between tries, and "not found" is believed for a minute only (accounts/executables.ts).
// Owns: these assertions only. Never: a real installer, CLI, account or network (scripted supervisor, finder and files).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ExecutableFinder, NOT_FOUND_MS, type FinderEnv } from '../../../src/runtime/accounts/executables.ts';
import { ClaudeEngine } from '../../../src/runtime/engines/claude/engine.ts';
import { checkReason } from '../../../src/runtime/accounts/check-result.ts';
import { AccountRepo } from '../../../src/runtime/accounts/repo.ts';
import type { AccountCheck } from '../../../src/runtime/engines/types.ts';
import type { Logger } from '../../../src/runtime/contracts.ts';
import { memoryFiles, testSupervisor, tick, type SpawnCall } from '../engines/fakes.ts';
import { claudeCli } from '../engines/claude-fixture.ts';
import { harness, row, type HarnessOptions } from './harness.ts';

const MINUTE = 60_000;
const MISSING: AccountCheck = { state: 'error', message: 'Claude Code is not installed.', missing: true };

/** A plan as device sync leaves it on a PC: the row and its home, never checked here. */
const synced = (id: string, provider: 'claude' | 'codex' = 'claude') => row(id, { provider, auth: 'cli', state: 'unknown', home: `/fake-homes/${provider}/${id}` });

function logger() {
  const warned: Array<[string, Record<string, unknown> | undefined]> = [];
  const log: Logger = { debug: () => {}, info: () => {}, warn: (message, data) => { warned.push([message, data]); }, error: () => {} };
  return { log, warned };
}

/** The harness with plans stored; `installs` lists the installer runs, `answer` decides how each ends. */
function setup(options: HarnessOptions = {}, answer: (call: SpawnCall) => void = (call) => { setImmediate(() => call.child.exit(1)); }) {
  const installs: SpawnCall[] = [];
  const h = harness({ ...options, install: (call) => { installs.push(call); answer(call); } });
  const plan = (id: string, provider: 'claude' | 'codex' = 'claude') => { h.repo.save(synced(id, provider)); return id; };
  /** One background read, as the monitor makes it; waits until it and what it started ended. */
  const read = async (id: string) => { h.service.monitor.checkOnce(id); await rest(); };
  const rest = async () => { for (let i = 0; i < 3; i++) await h.settle(); };
  return { ...h, installs, plan, read, rest };
}

test('a synced Claude account on a PC without the program installs it by itself and turns ok, without a restart', async () => {
  // the real finder and the real Claude engine over scripted files and processes
  const files = new Set<string>();
  const finderEnv: FinderEnv = {
    platform: 'linux', env: { PATH: '/usr/bin' }, home: '/home/p',
    fs: {
      stat: async (file) => { if (!files.has(file)) throw new Error('none'); return { isFile: () => true, isDirectory: () => false }; },
      access: async () => {}, readdir: async () => [], readFile: async () => '',
    },
  };
  const finder = new ExecutableFinder(finderEnv);
  const claude = claudeCli();
  const engine = new ClaudeEngine({ supervisor: testSupervisor(claude.spawn), finder, tempDir: '/fake-temp', files: memoryFiles().files, env: {} });
  let finish: (() => void) | undefined;
  const h = setup({ finder, realEngine: (id) => (id === 'claude' ? engine : undefined) },
    (call) => { finish = () => { files.add('/home/p/.local/bin/claude'); call.child.exit(0); }; });
  const id = h.plan('acc_synced');

  await h.read(id);
  assert.equal(h.installs.length, 1, 'the installer started by itself');
  assert.match(h.installs[0]!.args.join(' '), /claude\.ai\/install/);
  assert.deepEqual([h.service.get(id)?.state, h.service.get(id)?.checkMessage], ['error', 'Claude Code is not installed.'], 'the reason shows while it fails');

  finish!();
  for (let i = 0; i < 20 && h.service.get(id)?.state !== 'ok'; i++) await h.rest();
  assert.deepEqual([h.service.get(id)?.state, h.service.get(id)?.checkMessage], ['ok', undefined], 'found without a restart');
  assert.equal(h.installs.length, 1);
  await engine.dispose();
});

test('after the install the plan is checked again and turns ok; the reason goes', async () => {
  const h = setup({ clis: { claude: null } }, (call) => {
    setImmediate(() => { h.clis.claude = '/bin/claude'; h.answers.delete('acc_a'); h.answers.delete('acc_b'); call.child.exit(0); });
  });
  const [a, b] = [h.plan('acc_a'), h.plan('acc_b')];
  h.answers.set(a, MISSING);
  h.answers.set(b, MISSING);
  await h.read(a);
  assert.equal(h.installs.length, 1);
  assert.deepEqual([a, b].map((id) => [h.repo.get(id)?.state, h.repo.get(id)?.checkMessage]), [['ok', undefined], ['ok', undefined]], 'every plan of the provider is read again');
});

test('one install per provider at a time; Codex too; a failed one waits 1 minute, then 2, before it runs again', async () => {
  let hang: SpawnCall | undefined;
  const h = setup({ clis: { claude: null, codex: null } }, (call) => { hang = call; });
  const [a, b] = [h.plan('acc_a'), h.plan('acc_b')];
  const c = h.plan('acc_c', 'codex');
  h.answers.set(a, MISSING);
  h.answers.set(b, MISSING);
  h.answers.set(c, { state: 'error', message: 'Codex is not installed.', missing: true });
  await h.read(a);
  await h.read(b);
  assert.equal(h.installs.length, 1, 'the second plan joins the running install');
  hang!.child.exit(1);
  await h.rest();

  const claude = () => h.installs.filter((call) => call.args.join(' ').includes('claude.ai')).length;
  await h.read(a);
  assert.equal(claude(), 1, 'a failed install is not repeated at the next check');
  h.clock.advance(MINUTE);
  await h.read(a);
  assert.equal(claude(), 2);
  hang!.child.exit(1);
  await h.rest();
  h.clock.advance(MINUTE);
  await h.read(a);
  assert.equal(claude(), 2, 'the wait doubles');
  h.clock.advance(MINUTE);
  await h.read(a);
  assert.equal(claude(), 3);
  hang!.child.exit(1);
  await h.rest();
  assert.equal(h.repo.get(a)?.checkMessage, 'Claude Code is not installed.');

  await h.read(c);
  assert.match(h.installs.at(-1)!.args.join(' '), /chatgpt\.com\/codex\/install/);
  hang!.child.exit(1);
  await h.rest();
});

test('an installer that ends well but leaves the check without a program does not loop', async () => {
  const h = setup({ clis: { claude: null } }, (call) => { setImmediate(() => { h.clis.claude = '/bin/claude'; call.child.exit(0); }); });
  const a = h.plan('acc_a');
  h.answers.set(a, MISSING);
  await h.read(a);
  await h.rest();
  assert.equal(h.installs.length, 1);
  assert.ok(h.checks.filter((id) => id === a).length <= 3, `checked ${h.checks.length} times`);
});

test('nothing is installed for a switched-off plan, an API key, in the demo or a test profile; another failure installs nothing', async () => {
  const h = setup({ clis: { claude: null } });
  h.repo.save({ ...synced('acc_off'), enabled: false });
  h.repo.save(row('acc_key', { provider: 'anthropic' }));
  const busy = h.plan('acc_busy');
  h.answers.set('acc_off', MISSING);
  h.answers.set('acc_key', MISSING);
  h.answers.set(busy, { state: 'error', message: 'Claude Code did not answer the account check.' });
  await h.service.check('acc_off');
  await h.service.check('acc_key');
  await h.service.check(busy);
  const demo = setup({ clis: { claude: null }, demo: true });
  demo.answers.set(demo.plan('acc_demo'), MISSING);
  await demo.service.check('acc_demo');
  const profile = setup({ clis: { claude: null }, testProfile: true });
  profile.answers.set(profile.plan('acc_test'), MISSING);
  await profile.service.check('acc_test');
  await h.rest();
  await demo.rest();
  await profile.rest();
  assert.equal(h.installs.length + demo.installs.length + profile.installs.length, 0);
  assert.equal(profile.repo.get('acc_test')?.checkMessage, 'Claude Code is not installed.', 'the reason still shows');
});

test('the reason of a failing check stays on the account, is logged once per new reason and goes when the check is ok', async () => {
  const { log, warned } = logger();
  const h = setup({ log });
  const a = h.plan('acc_a');
  const fail = (message: string) => h.answers.set(a, { state: 'error', message });
  fail('Claude Code did not answer the account check.');
  await h.service.check(a);
  await h.service.check(a);
  assert.equal(h.repo.get(a)?.checkMessage, 'Claude Code did not answer the account check.', 'stored');
  assert.deepEqual(warned, [['account check failed', { account: a, message: 'Claude Code did not answer the account check.' }]], 'once, not at every check');

  fail('Claude Code stopped.');
  await h.read(a);
  assert.deepEqual([h.repo.get(a)?.state, h.repo.get(a)?.checkMessage], ['error', 'Claude Code stopped.'], 'a background read names what fails now');
  assert.equal(warned.length, 2);

  h.answers.delete(a);
  await h.service.check(a);
  assert.deepEqual([h.repo.get(a)?.state, h.repo.get(a)?.checkMessage], ['ok', undefined]);

  fail('Claude Code stopped.');
  await h.read(a);
  assert.deepEqual([h.repo.get(a)?.state, h.repo.get(a)?.checkMessage], ['ok', undefined], 'a failed background read still changes no working account');
  assert.equal(warned.length, 3, 'but it is in the log');
});

test('the reason leaves with the failing state, and holds no address, user name or key', async () => {
  const h = setup();
  const a = h.plan('acc_a');
  h.answers.set(a, { state: 'error', message: 'No answer for person@example.com in /home/person/.claude · try again\nsecond line' });
  await h.service.check(a);
  assert.equal(h.repo.get(a)?.checkMessage, 'No answer for [email] in /home/[user]/.claude, try again');
  h.service.markLimited(a, h.clock.now() + MINUTE);
  assert.equal(h.repo.get(a)?.checkMessage, undefined);
  assert.equal(checkReason('C:\\Users\\person\\x failed'), 'C:\\Users\\[user]\\x failed');
  assert.ok(checkReason('x'.repeat(500))!.length <= 121);
  assert.equal(checkReason('  \n '), undefined);
});

test('"not found" is believed for a minute only; what was found stays', async () => {
  const files = new Set<string>();
  let stats = 0;
  let now = 1_000;
  const finder = new ExecutableFinder({
    platform: 'linux', env: { PATH: '' }, home: '/home/p', now: () => now,
    fs: {
      stat: async (file) => { stats += 1; if (!files.has(file)) throw new Error('none'); return { isFile: () => true, isDirectory: () => false }; },
      access: async () => {}, readdir: async () => [], readFile: async () => '',
    },
  });
  assert.equal(await finder.find('claude'), null);
  files.add('/home/p/.local/bin/claude');
  now += NOT_FOUND_MS - 1;
  const looked = stats;
  assert.equal(await finder.find('claude'), null);
  assert.equal(stats, looked, 'within the minute no new search');
  now += 1;
  await tick();
  assert.equal((await finder.find('claude'))?.path, '/home/p/.local/bin/claude', 'installed meanwhile: found without a restart');
  files.clear();
  now += 10 * NOT_FOUND_MS;
  assert.equal((await finder.find('claude'))?.path, '/home/p/.local/bin/claude');
});

test('an added and a removed account each write one line: its id and provider, never who it is', () => {
  const lines: Array<[string, Record<string, unknown> | undefined]> = [];
  const h = setup({ log: { ...logger().log, info: (message, data) => { lines.push([message, data]); } } });
  const repo = new AccountRepo(h.db, { ...logger().log, info: (message, data) => { lines.push([message, data]); } });
  repo.save(row('acc_a', { provider: 'grok-cli', auth: 'cli', email: 'sam@example.com' }));
  repo.save(row('acc_a', { provider: 'grok-cli', auth: 'cli', state: 'ok' })); // a later save is no new account
  repo.remove('acc_a');
  repo.remove('acc_a');
  assert.deepEqual(lines, [['account added', { account: 'acc_a', provider: 'grok-cli' }], ['account removed', { account: 'acc_a', provider: 'grok-cli' }]]);
});
