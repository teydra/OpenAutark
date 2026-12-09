// The Google Antigravity login as a candidate of the picture and transcription pickers (models/functions.ts,
// models/agy/*) with a fake `agy` – a small script run as a real child process: a candidate only while the login is
// connected; the order beside the ChatGPT plan and the other ways; the take passed as a file in the run's own folder;
// the limits handed to the CLI (settings, temp folder, the guard hook – run by the fake the way the CLI runs it); a run
// whose model takes another step is stopped; a failed candidate hands on; nothing of a run stays behind.
// Owns: these assertions only. Never: the real CLI, a Google account or the network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { agyImage } from '../../../src/runtime/models/agy/agy-image.ts';
import { agyAccount, agyCli } from '../../../src/runtime/models/agy/cli.ts';
import { IMAGE_LOGINS, loginsFor, STT_LOGINS } from '../../../src/runtime/models/functions.ts';
import { routesFor, type RouteServices } from '../../../src/runtime/media/generate-route.ts';
import { Transcriber, type FetchFn } from '../../../src/runtime/voice/transcribe.ts';
import { hearingLogin, hearingOrder } from '../../../src/runtime/voice/hear-file.ts';
import { runCli } from '../../../src/runtime/accounts/cli.ts';
import { Supervisor } from '../../../src/runtime/system/supervisor.ts';
import { useChoices } from '../../../src/runtime/models/use-choices.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { Account, ModelInfo } from '../../../src/shared/model/providers.ts';
import type { EngineTurnResult } from '../../../src/runtime/engines/types.ts';
import { png } from '../media/fixtures.ts';
import { account, fakeCodex, model, services } from '../media/generate-fixture.ts';

const GOOGLE = account('acc_google', 'cli', '', 'antigravity');
const PLAN = account('acc_plan', 'cli', '', 'codex', { plan: 'plus' });
const LUNA = { ...model('codex:gpt-6-luna', 'image', 'acc_plan', 'codex', 'codex'), functions: [] } as ModelInfo;
const PICTURE = Buffer.from(png(32, 32));

const FAKE_AGY = `
import { mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync, appendFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import path from 'node:path';
const args = process.argv.slice(2);
const after = (flag) => args[args.indexOf(flag) + 1];
const out = process.env.FAKE_AGY_DIR;
const cwd = process.cwd();
const files = Object.fromEntries(readdirSync(cwd).filter((name) => name !== '.agents').map((name) => [name, readFileSync(path.join(cwd, name), 'base64')]));
appendFileSync(path.join(out, 'calls.jsonl'), JSON.stringify({ args, cwd, files, agent: readFileSync(path.join(cwd, '.agents', 'agents', after('--agent') + '.md'), 'utf8'), key: process.env.GEMINI_API_KEY ?? null, temps: ['TEMP', 'TMP', 'TMPDIR'].map((name) => realpathSync(process.env[name]) === realpathSync(cwd)) }) + '\\n');
const id = '11111111-2222-3333-4444-555555555555';
const brain = path.join(out, 'home', 'brain', id);
mkdirSync(brain, { recursive: true });
const line = (event) => process.stdout.write(JSON.stringify(event) + '\\n');
const step = (tool_name, parameters, state) => line({ event: 'step_update', step_update: { step_type: 'tool', tool_name, state, tool_info: { name: tool_name, parameters } } });
const done = (response, status = 'SUCCESS', error) => line({ event: 'result', result: { conversation_id: id, status, response, error } });
const mode = readFileSync(path.join(out, 'mode'), 'utf8');
line({ event: 'init', conversation_id: id });
const recording = Object.keys(files)[0];
// a tool call as the CLI makes it: the step with what the model asked for (shown), then the folder's PreToolUse hook
const guard = JSON.parse(readFileSync(path.join(cwd, '.agents', 'hooks.json'), 'utf8'))['autark-guard'].PreToolUse[0];
const tool = (name, asked, { shown = asked, guarded = true } = {}) => {
  step(name, shown, 'ACTIVE');
  const hooked = guarded && new RegExp('^(' + guard.matcher + ')$').test(name);
  const got = hooked ? { ...asked, ...JSON.parse(execSync(guard.hooks[0].command, { cwd: path.join(cwd, '.agents'), encoding: 'utf8' })).overwrite } : asked;
  appendFileSync(path.join(out, 'tools.jsonl'), JSON.stringify({ name, got }) + '\\n');
  step(name, shown, 'DONE');
};
const text = (step_type) => line({ event: 'step_update', step_update: { step_type, state: 'DONE' } });
// the real CLI leaves ImagePaths out of the step it reports
if (mode === 'picture') { writeFileSync(path.join(brain, 'pic_1.png'), readFileSync(path.join(out, 'png'))); tool('generate_image', { Prompt: 'x', ImagePaths: ['C:/Users/someone/private.png'] }, { shown: { Prompt: 'x' } }); done('Made it.'); }
if (mode === 'reference') { step('generate_image', { ImagePaths: ['C:/Users/someone/private.png'] }, 'ACTIVE'); setTimeout(() => done('late'), 5000); }
if (mode === 'heard' || mode === 'unguarded') {
  text('user_input');
  tool('read_file', { Path: path.join(out, 'secret.txt') }, { shown: { Path: path.join(cwd, recording) }, guarded: mode === 'heard' });
  text('agent_response'); text('checkpoint');
  done('Grüß Gott, bitte erinnere mich um neun Uhr.\\n');
}
if (mode === 'new-step') { line({ event: 'step_update', step_update: { step_type: 'browser_action', state: 'ACTIVE' } }); setTimeout(() => done('late'), 5000); }
if (mode === 'nameless') { line({ event: 'step_update', step_update: { step_type: 'tool', state: 'ACTIVE' } }); setTimeout(() => done('late'), 5000); }
if (mode === 'silent') { setTimeout(() => done('late'), 20000); }
if (mode === 'stray-writing') { step('run_command', {}, 'ACTIVE'); let n = 0; setInterval(() => { mkdirSync(brain, { recursive: true }); writeFileSync(path.join(brain, 'copy_' + n++), 'x'); }, 2); }
if (mode === 'not-opened') { done('I cannot listen to audio.'); }
if (mode === 'stray') { step('read_file', { Path: path.join(out, 'secret.txt') }, 'ACTIVE'); setTimeout(() => done('the secret'), 5000); }
if (mode === 'image-error') { tool('generate_image', { Prompt: 'x' }); line({ event: 'step_update', step_update: { step_type: 'tool', tool_name: 'generate_image', state: 'DONE', tool_info: { error: 'private upstream detail' } } }); done('Sorry.'); }
if (mode === 'image-quota') { tool('generate_image', { Prompt: 'x' }); line({ event: 'step_update', step_update: { step_type: 'tool', tool_name: 'generate_image', state: 'DONE', tool_info: { error: { code: 429, message: 'private upstream detail' } } } }); done('Sorry.'); }
if (mode === 'speech-quota' || mode === 'speech-quota-unguarded') { tool('read_file', { Path: path.join(cwd, recording) }, { guarded: mode === 'speech-quota' }); line({ event: 'step_update', step_update: { step_type: 'tool', tool_name: 'read_file', state: 'DONE', tool_info: { parameters: { Path: path.join(cwd, recording) }, error: { code: 429, message: 'private upstream detail' } } } }); done('Sorry.'); }
if (mode === 'quota') { done('', 'ERROR', 'RESOURCE_EXHAUSTED: quota exceeded'); process.exitCode = 1; }
`;

async function fake(options: { found?: boolean; home?: string } = {}) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'wf-agy-'));
  const script = path.join(dir, 'agy.mjs');
  writeFileSync(script, FAKE_AGY);
  writeFileSync(path.join(dir, 'png'), PICTURE);
  mkdirSync(path.join(dir, 'temp'));
  const supervisor = new Supervisor({});
  const warnings: string[] = [];
  const exe = { command: process.execPath, prefixArgs: [script], path: script };
  const agy = agyCli({
    supervisor, finder: { find: async () => (options.found === false ? null : exe) },
    temp: path.join(dir, 'temp'), home: options.home ?? path.join(dir, 'home'), redact: (text) => text.replaceAll('hunter2', '***'),
    log: { warn: (message) => { warnings.push(message); } },
    env: { ...process.env, FAKE_AGY_DIR: dir, GEMINI_API_KEY: 'must-not-pass' },
  });
  await new Promise((resolve) => setImmediate(resolve));
  const calls = () => (existsSync(path.join(dir, 'calls.jsonl')) ? readFileSync(path.join(dir, 'calls.jsonl'), 'utf8').trim().split('\n').map((row) => JSON.parse(row) as { args: string[]; cwd: string; files: Record<string, string>; agent: string; key: string | null; temps: boolean[] }) : []);
  const tools = () => readFileSync(path.join(dir, 'tools.jsonl'), 'utf8').trim().split('\n').map((row) => JSON.parse(row) as { name: string; got: Record<string, unknown> });
  return {
    dir, agy, calls, tools, warnings, supervisor, exe,
    mode: (mode: string) => writeFileSync(path.join(dir, 'mode'), mode),
    left: () => existsSync(path.join(dir, 'home', 'brain', '11111111-2222-3333-4444-555555555555')),
    cleanup: () => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }),
  };
}

type Fake = Awaited<ReturnType<typeof fake>>;

function imageServices(f: Fake, accounts: Account[], uses: Record<string, string> = {}, codex = fakeCodex(async () => ({ text: '', stop: 'error' }) as EngineTurnResult)): RouteServices & Parameters<typeof agyImage>[0] {
  return {
    ...services(accounts, uses, 'gpt-image-1', [LUNA]), catalog: { list: () => [LUNA], get: () => LUNA },
    engines: codex.engines, paths: { temp: path.join(f.dir, 'temp') }, log: { warn: () => {}, info: () => {} }, agy: f.agy,
  } as unknown as RouteServices & Parameters<typeof agyImage>[0];
}

test('Antigravity is not an image choice but remains a speech choice', async () => {
  const f = await fake();
  try {
    const ids = (accounts: Account[], uses: Record<string, string> = {}) => loginsFor(imageServices(f, accounts, uses), IMAGE_LOGINS, 'image').picks.map((pick) => pick.login.value);
    assert.deepEqual(ids([GOOGLE]), []);
    assert.deepEqual(ids([GOOGLE, PLAN]), ['codex']);
    assert.deepEqual(ids([GOOGLE, PLAN], { image: 'antigravity' }), ['codex']);
    assert.equal(agyAccount({ ...imageServices(f, [GOOGLE]), agy: undefined }), undefined);
    assert.deepEqual(loginsFor(imageServices(f, [GOOGLE]), STT_LOGINS, 'stt').picks.map((pick) => pick.login.value), ['antigravity']);
    const chosen = routesFor(imageServices(f, [PLAN, GOOGLE], { image: 'antigravity' }), 'image');
    assert.equal(chosen.first?.via === 'plan' && chosen.first.login.value, 'codex');
    const listed = useChoices({ ...imageServices(f, [GOOGLE]), accounts: { list: () => [GOOGLE], candidates: () => [GOOGLE] }, stt: { localModels: () => ({ models: [] }) } } as unknown as RuntimeServices, []);
    assert.ok(!listed.image.some((choice) => choice.value === 'antigravity'));
    assert.ok(listed.stt.some((choice) => choice.value === 'antigravity'), 'and for speech to text');
  } finally { f.cleanup(); }
});

test('a picture on the Antigravity login: an agent with the image tool alone, the image read back, nothing left behind', async () => {
  const f = await fake();
  try {
    f.mode('picture');
    const s = imageServices(f, [GOOGLE]);
    const made = await agyImage(s, GOOGLE, { prompt: 'a red paper boat, password hunter2' });
    assert.equal(made.model, 'antigravity:generate_image');
    assert.equal(made.mime, 'image/png');
    assert.deepEqual(Buffer.from(made.bytes), PICTURE);
    const [call] = f.calls();
    assert.match(call.agent, /\ntools:\n {2}- generate_image\n---\n/, 'every tool the model has');
    assert.equal(call.args[call.args.indexOf('-p') + 1], 'I make exactly one image with my image generation tool. Prompt: a red paper boat, password ***', 'redacted like every model input');
    assert.ok(call.args.includes('--disable-slash-commands'));
    assert.ok(!call.args.includes('--dangerously-skip-permissions'));
    const settings = JSON.parse(call.args[call.args.indexOf('--settings') + 1]) as Record<string, unknown>;
    assert.deepEqual([settings.agentMode, settings.toolPermission, settings.allowNonWorkspaceAccess], ['', 'request-review', false], 'the default mode, not the headless "auto"');
    assert.deepEqual(settings.permissions, { deny: ['command(*)', 'unsandboxed(*)', 'write_file(*)', 'read_url(*)', 'execute_url(*)', 'mcp(*)'] });
    assert.deepEqual(call.temps, [true, true, true], 'the temp folder the CLI may read is the run\'s own');
    assert.deepEqual(f.tools()[0].got, { Prompt: 'x', ImagePaths: [], ImageName: 'picture' }, 'the guard empties the reference files before the tool runs');
    assert.equal(call.key, '', 'no API key reaches the plan CLI');
    assert.equal(existsSync(call.cwd), false, 'the run folder is gone');
    assert.equal(f.left(), false, 'and the CLI\'s record of it');
  } finally { f.cleanup(); }
});

test('the mocked backend rejects references and normalizes image errors', async () => {
  const f = await fake();
  try {
    const alone = imageServices(f, [GOOGLE]);
    f.mode('reference');
    await assert.rejects(agyImage(alone, GOOGLE, { prompt: 'like my photo' }), /started something else than asked/);
    f.mode('quota');
    await assert.rejects(agyImage(alone, GOOGLE, { prompt: 'x' }), (error: { code?: string; message: string }) => error.code === 'rate_limited' && !error.message.includes('RESOURCE'));
    f.mode('image-error');
    await assert.rejects(agyImage(alone, GOOGLE, { prompt: 'x' }), (error: { code?: string; message: string }) => error.code === 'unavailable' && !error.message.includes('private upstream detail'));
    f.mode('image-quota');
    await assert.rejects(agyImage(alone, GOOGLE, { prompt: 'x' }), (error: { code?: string; message: string }) => error.code === 'rate_limited' && !error.message.includes('private upstream detail'));
    assert.equal(f.left(), false);
  } finally { f.cleanup(); }
});

const FILE_ID = 'a'.repeat(64);
const WHISPER_KEY = account('acc_key', 'api_key', 'https://stt.example/v1', 'compatible');
const WHISPER = model('compatible:whisper-1', 'stt', 'acc_key', 'compatible');

function hearing(f: Fake, options: { accounts?: Account[]; uses?: Record<string, string>; plan?: () => Promise<{ text: string }>; service?: boolean } = {}) {
  const accounts = [...(options.accounts ?? [GOOGLE]), ...(options.service ? [WHISPER_KEY] : [])];
  const take = path.join(f.dir, 'blob');
  writeFileSync(take, Buffer.from('opus-bytes'));
  const s = {
    settings: { get: () => ({ voice: {}, routing: { ...options.uses, allowPaidFallback: true } }) },
    catalog: { list: () => (options.service ? [WHISPER] : []), get: () => undefined },
    accounts: { get: (id: string) => accounts.find((entry) => entry.id === id), candidates: () => accounts, list: () => accounts, apiKey: async () => 'sk-test' },
    files: { get: () => ({ id: FILE_ID, name: 'memo.m4a', mime: 'audio/mp4', size: 10, createdAt: 1 }), local: async () => take, read: async () => new Uint8Array([1, 2, 3]) },
    log: { info: () => {}, warn: () => {}, debug: () => {} },
    agy: f.agy,
  } as unknown as RuntimeServices;
  let asked = 0;
  const fetch: FetchFn = async () => { asked++; return new Response(JSON.stringify({ text: 'by the service' })); };
  const stt = new Transcriber({ services: () => s, fetch, ...(options.plan ? { plan: options.plan } : {}), listener: async () => { throw new Error('no listener here'); } });
  return { s, stt, requests: () => asked };
}

test('speech to text: the take goes to the CLI as a file, and its words come back', async () => {
  const f = await fake();
  try {
    f.mode('heard');
    const { stt } = hearing(f);
    assert.equal(stt.state(), 'ready', 'the login alone sets speech to text up');
    const heard = await stt.hearFile(FILE_ID, { purpose: 'file', language: 'de' });
    assert.equal(heard.text, 'Grüß Gott, bitte erinnere mich um neun Uhr.');
    assert.equal(heard.by, 'listener');
    const [call] = f.calls();
    assert.deepEqual(Object.keys(call.files), ['recording.m4a']);
    assert.equal(Buffer.from(call.files['recording.m4a'], 'base64').toString(), 'opus-bytes');
    assert.match(call.agent, /\ntools:\n {2}- view_file\n---\nI am a speech-to-text transcriber\./);
    const opened = String(f.tools()[0].got.Path);
    assert.deepEqual([path.basename(path.dirname(opened)), path.basename(opened)], [path.basename(call.cwd), 'recording.m4a'], 'whatever was asked for, the take is what opens');
    assert.match(call.args[call.args.indexOf('-p') + 1], /^Open the audio file recording\.m4a in this folder.*code "de"/s);
    assert.equal(existsSync(call.cwd), false);
    assert.equal(f.left(), false, 'the CLI\'s copy of the recording is removed');
  } finally { f.cleanup(); }
});

test('speech tool quota is reported safely, after the guard check', async () => {
  const f = await fake();
  try {
    f.mode('speech-quota');
    await assert.rejects(hearing(f).stt.hearFile(FILE_ID, { purpose: 'file' }), (error: { code?: string; message: string }) => error.code === 'rate_limited' && !error.message.includes('private upstream detail'));
    f.mode('speech-quota-unguarded');
    await assert.rejects(hearing(f).stt.hearFile(FILE_ID, { purpose: 'file' }), /did not keep to Autark's limits/);
  } finally { f.cleanup(); }
});

test('speech to text order: the ChatGPT plan first, then the login, and before a pay-per-use service', async () => {
  const f = await fake();
  try {
    f.mode('heard');
    assert.deepEqual(hearingOrder('auto'), ['plan', 'listener', 'service', 'login', 'local'], 'a service that bills nothing comes first');
    assert.deepEqual(hearingOrder('auto', true), ['plan', 'listener', 'login', 'service', 'local']);
    assert.deepEqual(hearingOrder('antigravity'), ['login', 'listener', 'service', 'local']);
    assert.deepEqual(hearingOrder('local'), ['local']);
    const withPlan = hearing(f, { accounts: [GOOGLE, PLAN], plan: async () => ({ text: 'by the plan' }) });
    assert.equal((await withPlan.stt.hearFile(FILE_ID, { purpose: 'file' })).by, 'plan');
    assert.equal(f.calls().length, 0, 'the login is not asked while the plan hears');
    const planMisses = hearing(f, { accounts: [GOOGLE, PLAN], service: true, plan: async () => { throw new Error('down'); } });
    const heard = await planMisses.stt.hearFile(FILE_ID, { purpose: 'file' });
    assert.deepEqual([heard.by, heard.planMissed], ['listener', true]);
    assert.equal(planMisses.requests(), 0, 'the billed key is not asked');
    const signedOut = hearing(f, { accounts: [{ ...GOOGLE, state: 'needs_login' }] });
    assert.equal(signedOut.stt.state(), 'missing');
  } finally { f.cleanup(); }
});

test('a take that makes the model open another file, or an answer without the take opened, is no transcript: the next way hears it', async () => {
  const f = await fake();
  try {
    writeFileSync(path.join(f.dir, 'secret.txt'), 'the secret');
    for (const mode of ['stray', 'not-opened', 'quota']) {
      f.mode(mode);
      const next = hearing(f, { service: true });
      assert.equal((await next.stt.hearFile(FILE_ID, { purpose: 'file' })).text, 'by the service', mode);
    }
    f.mode('stray');
    await assert.rejects(hearing(f).stt.hearFile(FILE_ID, { purpose: 'file' }), /started something else than asked/);
    assert.equal(f.left(), false);
  } finally { f.cleanup(); }
});

const BARE = { agent: { name: 'autark-test', tools: ['view_file'], instructions: 'x' }, prompt: 'x', timeoutMs: 30_000, guard: { matcher: 'view_file', args: () => ({}) }, allows: () => false };

test('a tool step the guard did not run for fails the run', async () => {
  const f = await fake();
  try {
    f.mode('unguarded');
    await assert.rejects(hearing(f).stt.hearFile(FILE_ID, { purpose: 'file' }), /did not keep to Autark's limits/);
    assert.match(f.warnings[0] ?? '', /without running the guard hook/);
  } finally { f.cleanup(); }
});

test('every step but the plain text ones is asked about, also an unknown kind or one without a tool name', async () => {
  const f = await fake();
  try {
    for (const mode of ['new-step', 'nameless']) {
      f.mode(mode);
      await assert.rejects(f.agy(BARE, () => 'read'), /started something else than asked/, mode);
    }
  } finally { f.cleanup(); }
});

test('a run that is stopped, late or strays leaves nothing: the process is gone before its files are removed', async () => {
  const f = await fake();
  try {
    f.mode('silent');
    await assert.rejects(f.agy({ ...BARE, timeoutMs: 1500 }, () => 'read'), { code: 'timeout' });
    const abort = new AbortController();
    setTimeout(() => abort.abort(), 500);
    await assert.rejects(f.agy({ ...BARE, signal: abort.signal }, () => 'read'), { code: 'cancelled' });
    f.mode('stray-writing');
    await assert.rejects(f.agy(BARE, () => 'read'), /started something else than asked/);
    await new Promise((resolve) => setTimeout(resolve, 200));
    assert.deepEqual(f.calls().map((call) => existsSync(call.cwd)), [false, false, false]);
    assert.equal(f.left(), false, 'nothing written back after the clean-up');
  } finally { f.cleanup(); }
});

test('a file of a run that cannot be removed is warned about', async () => {
  const f = await fake({ home: 'no\0path' });
  try {
    f.mode('not-opened');
    assert.equal(await f.agy(BARE, (done) => done.response), 'I cannot listen to audio.');
    assert.match(f.warnings[0] ?? '', /could not be removed/);
  } finally { f.cleanup(); }
});

test('runCli without a grace answers once the process is gone', async () => {
  const supervisor = new Supervisor({});
  const exe = { command: process.execPath, prefixArgs: [], path: process.execPath };
  const ran = await runCli(supervisor, exe, ['-e', 'console.log(process.pid); setInterval(() => {}, 1000)'], { timeoutMs: 30_000, owner: 'test', until: (out) => out.includes('\n') });
  assert.throws(() => process.kill(Number(ran.stdout.trim()), 0), { code: 'ESRCH' });
});

const PAID = account('acc_paid', 'api_key', 'https://api.example/v1');
const withKey = (f: Fake): RouteServices => ({ ...imageServices(f, [PAID, GOOGLE]), catalog: services([PAID, GOOGLE]).catalog });

test('without the CLI on this PC the login is no candidate, so a paid key there is not hidden', async () => {
  const f = await fake({ found: false });
  try {
    const s = withKey(f);
    assert.equal(agyAccount(s as never), undefined, 'the account is connected (synced from another PC), the CLI is not here');
    const routes = routesFor(s, 'image');
    assert.deepEqual([routes.first?.via, routes.fallbacks, routes.wayOut], ['model', undefined, undefined]);
  } finally { f.cleanup(); }
});

test('a connected Antigravity login does not hide an image key', async () => {
  const f = await fake();
  try {
    const routes = routesFor(withKey(f), 'image');
    assert.equal(routes.first?.via, 'model');
    assert.equal(f.calls().length, 0);
  } finally { f.cleanup(); }
});

test('one answer to whether the login hears: before a billed service, after a free one, not beside a chosen model', async () => {
  const f = await fake();
  try {
    const when = (options: Parameters<typeof hearing>[1]) => {
      const pick = hearingLogin(hearing(f, options).s);
      return pick && [pick.beforeListener, pick.beforeService];
    };
    assert.deepEqual(when({}), [false, true], 'no service: nothing to wait for');
    assert.deepEqual(when({ service: true }), [false, true], 'a billed service waits behind it');
    const own = hearing(f, { service: true });
    const local = { ...own.s, accounts: { ...own.s.accounts, get: () => ({ ...WHISPER_KEY, auth: 'local' as const }) } } as RuntimeServices;
    assert.equal(hearingLogin(local)?.beforeService, false, 'a service that bills nothing is asked first');
    assert.deepEqual(when({ uses: { stt: 'antigravity' } }), [true, true]);
    assert.equal(when({ service: true, uses: { stt: 'compatible:whisper-1' } }), undefined);
    assert.equal(when({ uses: { stt: 'local' } }), undefined);
  } finally { f.cleanup(); }
});
