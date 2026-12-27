// The calls to Claude Code for a cloud machine, against a small program that stands in for it and notes how it was called:
// the text goes in on stdin and never on the command line, one call about a machine at a time, no copied transcript stays,
// and every measured error text becomes the fault it means.
// Owns: nothing in production. Never starts Claude Code.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import type { Account } from '../../../src/shared/model/providers.ts';
import { ClaudeChannel } from '../../../src/runtime/cloud/claude/channel.ts';
import { nodeFiles } from '../../../src/runtime/engines/claude/files.ts';
import { projectFolder } from '../../../src/runtime/engines/claude/stale.ts';
import { classify, cloudEnv, readText, resetsAt, sendText } from '../../../src/runtime/cloud/claude/cli.ts';
import { Supervisor } from '../../../src/runtime/system/supervisor.ts';
import { hello } from '../../../src/runtime/cloud/messages.ts';
import { quoteArg } from '../../../src/shared/windows-args.ts';
import { machineRow } from './fake.ts';

const SESSION = 'session_01TestTestTestTestTestTest';

/** Stands in for the CLI: notes args, stdin and folder in calls.jsonl; answers as the real one was seen to. */
const CLI = `
import fs from 'node:fs'; import path from 'node:path';
const home = process.env.CLAUDE_CONFIG_DIR; const args = process.argv.slice(2); const note = (row) => fs.appendFileSync(path.join(home, 'calls.jsonl'), JSON.stringify(row) + '\\n');
note({ begin: args[1] });
const text = fs.readFileSync(0, 'utf8');
await new Promise((resolve) => setTimeout(resolve, 150));
note({ args, text, cwd: process.cwd(), nested: process.env.CLAUDECODE ?? '', key: process.env.ANTHROPIC_API_KEY ?? '' });
const fault = path.join(home, 'fault.txt');
if (fs.existsSync(fault)) { const said = fs.readFileSync(fault, 'utf8'); if (args[1] === '--cloud') console.log(JSON.stringify({ ok: false, session_id: args[2], error: said })); console.error('Error: ' + said); process.exit(1); }
if (args[1] === '--cloud') console.log(JSON.stringify({ ok: true, session_id: args[2] }));
else {
  const slug = path.join(home, 'projects', 'some-folder'); fs.mkdirSync(path.join(slug, 'copy-1'), { recursive: true });
  fs.writeFileSync(path.join(slug, 'copy-1.jsonl'), '{"type":"user"}\\n'); fs.writeFileSync(path.join(slug, 'mine.jsonl'), 'a session of the person');
  console.log(JSON.stringify({ type: 'result', session_id: 'copy-1' }));
}
`;

function setup(t: TestContext) {
  const root = mkdtempSync(path.join(tmpdir(), 'autark-cloud-cli-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const home = path.join(root, 'login'); mkdirSync(home);
  const script = path.join(root, 'cli.mjs'); writeFileSync(script, CLI);
  const account = { id: 'acc_one', provider: 'claude', auth: 'cli', home, enabled: true, state: 'ok' } as Account;
  const deps = {
    supervisor: new Supervisor(), finder: { find: async () => ({ command: process.execPath, prefixArgs: [script], path: script }) }, cwd: path.join(root, 'cloud', 'cwd'),
    env: { ...process.env, CLAUDECODE: '1', CLAUDE_CODE_ENTRYPOINT: 'cli', ANTHROPIC_API_KEY: 'not-this-one' },
  };
  const calls = () => readFileSync(path.join(home, 'calls.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line) as Record<string, never>);
  return { root, home, account, deps, calls };
}

test('a message goes in on stdin, in an empty folder, with the plan of this account only', async (t) => {
  const { account, deps, calls } = setup(t);
  const text = `<autark-job>${'ü'.repeat(200_000)}</autark-job>`; // far more than a Windows command line takes
  await sendText(deps, account, 'cloud:cm_1', SESSION, text);
  const call = calls()[1];
  assert.deepEqual(call.args, ['-p', '--cloud', SESSION, '--output-format', 'json']);
  assert.equal(call.text, text);
  assert.equal(path.basename(call.cwd), 'cwd');
  assert.deepEqual(readdirSync(deps.cwd), []);
  assert.deepEqual([call.nested, call.key], ['', '']);
});

test('a look costs no model call and leaves no copy among the sessions of the person', async (t) => {
  const { account, deps, calls, home } = setup(t);
  assert.equal(await readText(deps, account, 'cloud:cm_1', SESSION), '{"type":"user"}\n');
  assert.deepEqual([calls()[1].args, calls()[1].text], [['-p', '--teleport', SESSION, '--output-format', 'json'], '/model']); // 2.1.256: /cost reads every session saved under the plan first
  assert.deepEqual(readdirSync(path.join(home, 'projects', 'some-folder')), ['mine.jsonl']);
});

test('2.1.272: a copy that another program holds does not cost the look its text; the transcript stays, by which the next clearing finds it', async (t) => {
  const { account, deps, home } = setup(t);
  t.mock.method(nodeFiles, 'rm', async () => { throw new Error('EBUSY'); });
  assert.equal(await readText(deps, account, 'cloud:cm_1', SESSION), '{"type":"user"}\n');
  assert.deepEqual(readdirSync(path.join(home, 'projects', 'some-folder')).sort(), ['copy-1.jsonl', 'mine.jsonl']);
});

test('2.1.256: copies that looks cut off left behind go with the next look, also when that one fails; what is new and what lies elsewhere stays', async (t) => {
  const { account, deps, home } = setup(t);
  mkdirSync(deps.cwd, { recursive: true });
  const own = path.join(home, 'projects', projectFolder(deps.cwd)); const other = path.join(home, 'projects', 'C--Work');
  const put = (folder: string, name: string, minutes: number) => {
    mkdirSync(path.join(folder, name), { recursive: true });
    writeFileSync(path.join(folder, `${name}.jsonl`), 'a copy');
    const at = new Date(Date.now() - minutes * 60_000); utimesSync(path.join(folder, `${name}.jsonl`), at, at);
  };
  const [old, now] = ['1', '2'].map((one) => `${one.repeat(8)}-0000-4000-8000-000000000000`);
  put(own, old, 30); put(own, now, 5); put(other, old, 600); // another look may still write one of five minutes ago
  writeFileSync(path.join(home, 'fault.txt'), 'connect ECONNREFUSED 127.0.0.1:9');
  await assert.rejects(readText(deps, account, 'cloud:cm_1', SESSION), { fault: 'offline', why: undefined });
  assert.deepEqual([readdirSync(own).sort(), readdirSync(other).sort()], [[now, `${now}.jsonl`], [old, `${old}.jsonl`]]);
});

test('a call that takes longer than its two minutes says that this PC was slow, not that the machine is gone', async (t) => {
  const { account, deps } = setup(t);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let started = () => {}; const spawned = new Promise<void>((resolve) => { started = resolve; });
  const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough() }); // it never answers
  const supervisor = { spawnAlone: async () => { started(); return { child, releaseAfter: async () => {} }; } } as never;
  let ended = false;
  const look = readText({ ...deps, supervisor }, account, 'cloud:cm_1', SESSION).finally(() => { ended = true; });
  const said = assert.rejects(look, { fault: 'offline', why: 'slow', message: 'Claude Code did not answer in 2 minutes.' });
  const pass = async (ms: number) => { t.mock.timers.tick(ms); await new Promise(setImmediate); };
  await spawned; await pass(0);
  await pass(119_999);
  assert.equal(ended, false);
  await pass(1);
  await said;
});

test('calls about one machine run one after another', async (t) => {
  const { account, deps, calls } = setup(t);
  await Promise.all([sendText(deps, account, 'cloud:cm_1', SESSION, 'a'), readText(deps, account, 'cloud:cm_1', SESSION), sendText(deps, account, 'cloud:cm_1', SESSION, 'b')]);
  assert.deepEqual(calls().map((row) => ('begin' in row ? 'begin' : 'end')), ['begin', 'end', 'begin', 'end', 'begin', 'end']);
});

test('a refused message and a failed look carry the reason Claude Code gave', async (t) => {
  const { account, deps, home } = setup(t);
  writeFileSync(path.join(home, 'fault.txt'), `failed to send message to cloud session ${SESSION}: Session not found`);
  await assert.rejects(sendText(deps, account, 'cloud:cm_1', SESSION, 'a'), { name: 'CloudError', fault: 'gone' });
  await assert.rejects(readText(deps, account, 'cloud:cm_1', SESSION), { name: 'CloudError', fault: 'gone' });
});

test('each error text seen is sorted into the fault it means', () => {
  const now = Date.parse('2026-12-22T09:00:00Z');
  const fault = (text: string) => classify(text, now).fault;
  assert.equal(fault('Error: Cloud sessions require a claude.ai sign-in. Run claude auth login.'), 'signed_out');
  assert.equal(fault('Failed to authenticate. API Error: 401'), 'signed_out');
  assert.equal(fault('Error: Session not found: session_x'), 'gone');
  assert.equal(fault('Error: invalid session ID'), 'gone');
  assert.equal(fault('Error: session session_x is archived'), 'gone');
  assert.equal(fault('connect ECONNREFUSED 127.0.0.1:9'), 'offline');
  assert.equal(fault('getaddrinfo ENOTFOUND api.anthropic.com'), 'offline');
  assert.equal(fault("Error: Cloud sessions are disabled by your organization's policy."), 'other');
  assert.equal(classify("first line\nError: Cloud sessions are disabled by your organization's policy.", now).message, "Cloud sessions are disabled by your organization's policy.");
  const limit = classify("You've hit your weekly limit · resets Dec 28, 4pm (Europe/Vienna)", now);
  assert.equal(limit.fault, 'limit');
  assert.equal(limit.freeAt, new Date(2026, 11, 28, 16).getTime());
  const older = classify('Claude usage limit reached. Your limit will reset at 11pm (Europe/Vienna).', now);
  assert.deepEqual([older.fault, older.freeAt], ['limit', new Date(2026, 11, 22, 23).getTime()]);
});

test('the hour a plan is free again is always ahead of now', () => {
  const evening = new Date(2026, 11, 30, 22, 0).getTime();
  assert.equal(resetsAt('resets 4:30pm (Europe/Vienna)', evening), new Date(2026, 11, 31, 16, 30).getTime());
  assert.equal(resetsAt('resets 11pm', evening), new Date(2026, 11, 30, 23).getTime());
  assert.equal(resetsAt('resets Jan 2, 12am', evening), new Date(2027, 0, 2, 0).getTime());
  assert.equal(resetsAt('resets soon', evening), undefined);
  assert.equal(resetsAt('resets 10pm', evening), undefined, 'just passed: asked again soon, not tomorrow');
  assert.equal(resetsAt('resets Dec 30, 9:30pm', evening), undefined, 'and not in a year');
});

test('the environment names this login and no other key or session', () => {
  const env = cloudEnv({ provider: 'claude', home: '/logins/one' }, { PATH: '/bin', CLAUDECODE: '1', CLAUDE_CODE_SESSION_ID: 'x', ANTHROPIC_API_KEY: 'x', ANTHROPIC_BASE_URL: 'x' });
  assert.equal(env.CLAUDE_CONFIG_DIR, '/logins/one');
  assert.equal(env.PATH, '/bin');
  assert.deepEqual(Object.keys(env).filter((name) => /^(CLAUDECODE|CLAUDE_CODE_SESSION|ANTHROPIC)/.test(name)), []);
});

/** A start whose "window" is a program that leaves `said` as the window's last lines, as the real one does. */
async function start(t: TestContext, said: string | undefined, quiet?: boolean, more: { still?: () => boolean; plan?: () => Partial<Account>; terminal?: { platform: 'linux'; access: () => Promise<void> } } = {}): Promise<{ session: Promise<string | undefined>; asked: string[]; dir: string }> {
  const { root, account, deps } = setup(t);
  const asked: string[] = [];
  const supervisor = { spawn: (input: { args: string[]; env: NodeJS.ProcessEnv }) => {
    asked.push(input.env.WORKFORCE_TERMINAL_ARGS!, input.env.CCR_FORCE_BUNDLE!, input.env.WORKFORCE_TERMINAL_QUIET!);
    const exited = new Promise<number>((resolve) => { setTimeout(() => { if (said !== undefined) writeFileSync(input.env.WORKFORCE_TERMINAL_KEEP!, said); resolve(0); }, 30); });
    return { exited, child: { once() {}, on() {} } };
  } };
  const channel = new ClaudeChannel({ ...deps, supervisor: supervisor as never, account: () => ({ ...account, ...more.plan?.() }), ...(more.terminal ? { env: { ...deps.env, PATH: '/usr/bin' } } : {}), terminal: more.terminal ?? { platform: 'win32' }, pollMs: 10, startMs: 5_000 });
  const session = channel.start(machineRow({ name: 'Cloud machine' }), root, hello(), quiet, more.still);
  return { session, asked, dir: path.join(root, 'cloud') };
}

test('the session is read from the window the person answered in', async (t) => {
  const { session, asked, dir } = await start(t, `Created cloud session\nView: https://claude.ai/code/${SESSION}?m=0\nResume with: claude --teleport ${SESSION}\n`);
  assert.equal(await session, SESSION);
  assert.ok(asked[0].includes(`--cloud ${quoteArg(hello())} --model haiku --effort low -n "Cloud machine"`), asked[0]);
  assert.equal(asked[1], '1');
  assert.deepEqual(readdirSync(dir), ['cwd']); // what the window showed does not stay
});

test('only the window of a start that nobody asked for just now opens small, for twenty seconds', async (t) => {
  for (const [quiet, ms] of [[undefined, undefined], [false, undefined], [true, '20000']] as const) {
    const { session, asked } = await start(t, `View: https://claude.ai/code/${SESSION}\n`, quiet);
    assert.equal(await session, SESSION);
    assert.equal(asked[2], ms);
  }
});

test('a window without a session says why: closed, signed out, or what Claude Code said', async (t) => {
  for (const nothing of [undefined, '']) await assert.rejects((await start(t, nothing)).session, { fault: 'other', why: 'window_closed' });
  await assert.rejects((await start(t, 'Error: Cloud sessions require a claude.ai sign-in.\n')).session, { fault: 'signed_out' });
  await assert.rejects((await start(t, 'Session not started.\n')).session, { fault: 'other', why: 'no_session', message: 'Session not started.' });
});

test('a start that is not wanted any more, or whose plan was switched off meanwhile, opens no window', async (t) => {
  const withdrawn = await start(t, `View: https://claude.ai/code/${SESSION}\n`, true, { still: () => false });
  assert.deepEqual([await withdrawn.session, withdrawn.asked], [undefined, []]);
  let reads = 0; // on when the start begins, off by the time its window would open
  const off = await start(t, `View: https://claude.ai/code/${SESSION}\n`, false, { plan: () => ({ enabled: (reads += 1) === 1 }) });
  await assert.rejects(off.session, { fault: 'other', why: 'setup', message: /switched off in Settings/ });
  assert.deepEqual(off.asked, []);
});

test('on Linux too: a start withdrawn, or a plan switched off, while a terminal is looked for opens no window', async (t) => {
  let on = true;
  const terminal = { platform: 'linux' as const, access: async () => { on = false; } };
  const withdrawn = await start(t, undefined, true, { still: () => on, terminal });
  assert.deepEqual([await withdrawn.session, withdrawn.asked], [undefined, []]);
  on = true;
  const off = await start(t, undefined, true, { plan: () => ({ enabled: on }), terminal });
  await assert.rejects(off.session, { fault: 'other', why: 'setup', message: /switched off in Settings/ });
  assert.deepEqual(off.asked, []);
});

test('a machine whose plan is signed out starts no program', async (t) => {
  const { deps, home, account } = setup(t);
  const channel = new ClaudeChannel({ ...deps, account: () => ({ ...account, state: 'needs_login' }) });
  await assert.rejects(channel.look(machineRow({ session: SESSION })), { fault: 'signed_out' });
  await assert.rejects(async () => channel.send(machineRow({ session: SESSION }), 'x'), { fault: 'signed_out' });
  assert.equal(existsSync(path.join(home, 'calls.jsonl')), false);
});
