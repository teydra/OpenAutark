// The Google Antigravity login as a candidate of the picture and transcription pickers (models/functions.ts,
// models/agy/*) with a fake `agy` – a small script run as a real child process: a candidate only while the login is
// connected; the order beside the ChatGPT plan and the other ways; the take passed as a file in the run's own folder;
// a run whose model takes another tool step is stopped; a failed candidate hands on; nothing of a run stays behind.
// Owns: these assertions only. Never: the real CLI, a Google account or the network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { agyAccount, agyCli } from '../../../src/runtime/models/agy/cli.ts';
import { IMAGE_LOGINS, loginsFor, STT_LOGINS } from '../../../src/runtime/models/functions.ts';
import { generateRouted, routesFor, type RouteServices } from '../../../src/runtime/media/generate-route.ts';
import { Transcriber, type FetchFn } from '../../../src/runtime/voice/transcribe.ts';
import { hearingOrder } from '../../../src/runtime/voice/hear-file.ts';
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
import { mkdirSync, readdirSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs';
import path from 'node:path';
const args = process.argv.slice(2);
const after = (flag) => args[args.indexOf(flag) + 1];
const out = process.env.FAKE_AGY_DIR;
const cwd = process.cwd();
const files = Object.fromEntries(readdirSync(cwd).filter((name) => name !== '.agents').map((name) => [name, readFileSync(path.join(cwd, name), 'base64')]));
appendFileSync(path.join(out, 'calls.jsonl'), JSON.stringify({ args, cwd, files, agent: readFileSync(path.join(cwd, '.agents', 'agents', after('--agent') + '.md'), 'utf8'), key: process.env.GEMINI_API_KEY ?? null }) + '\\n');
const id = '11111111-2222-3333-4444-555555555555';
const brain = path.join(out, 'home', 'brain', id);
mkdirSync(brain, { recursive: true });
const line = (event) => process.stdout.write(JSON.stringify(event) + '\\n');
const step = (tool_name, parameters, state) => line({ event: 'step_update', step_update: { step_type: 'tool', tool_name, state, tool_info: { name: tool_name, parameters } } });
const done = (response, status = 'SUCCESS', error) => line({ event: 'result', result: { conversation_id: id, status, response, error } });
const mode = readFileSync(path.join(out, 'mode'), 'utf8');
line({ event: 'init', conversation_id: id });
const recording = Object.keys(files)[0];
if (mode === 'picture') { step('generate_image', { Prompt: 'x' }, 'ACTIVE'); writeFileSync(path.join(brain, 'pic_1.png'), Buffer.from(readFileSync(path.join(out, 'png'))) ); step('generate_image', { Prompt: 'x' }, 'DONE'); done('Made it.'); }
if (mode === 'reference') { step('generate_image', { ImagePaths: ['C:/Users/someone/private.png'] }, 'ACTIVE'); setTimeout(() => done('late'), 5000); }
if (mode === 'heard') { step('read_file', { Path: path.join(cwd, recording) }, 'ACTIVE'); step('read_file', { Path: path.join(cwd, recording) }, 'DONE'); done('Grüß Gott, bitte erinnere mich um neun Uhr.\\n'); }
if (mode === 'not-opened') { done('I cannot listen to audio.'); }
if (mode === 'stray') { step('read_file', { Path: path.join(out, 'secret.txt') }, 'ACTIVE'); setTimeout(() => done('the secret'), 5000); }
if (mode === 'quota') { done('', 'ERROR', 'RESOURCE_EXHAUSTED: quota exceeded'); process.exitCode = 1; }
`;

function fake() {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'wf-agy-'));
  const script = path.join(dir, 'agy.mjs');
  writeFileSync(script, FAKE_AGY);
  writeFileSync(path.join(dir, 'png'), PICTURE);
  mkdirSync(path.join(dir, 'temp'));
  const supervisor = new Supervisor({});
  const agy = agyCli({
    supervisor, finder: { find: async () => ({ command: process.execPath, prefixArgs: [script], path: script }) },
    temp: path.join(dir, 'temp'), home: path.join(dir, 'home'), redact: (text) => text.replaceAll('hunter2', '***'),
    env: { ...process.env, FAKE_AGY_DIR: dir, GEMINI_API_KEY: 'must-not-pass' },
  });
  const calls = () => (existsSync(path.join(dir, 'calls.jsonl')) ? readFileSync(path.join(dir, 'calls.jsonl'), 'utf8').trim().split('\n').map((row) => JSON.parse(row) as { args: string[]; cwd: string; files: Record<string, string>; agent: string; key: string | null }) : []);
  return {
    dir, agy, calls,
    mode: (mode: string) => writeFileSync(path.join(dir, 'mode'), mode),
    left: () => existsSync(path.join(dir, 'home', 'brain', '11111111-2222-3333-4444-555555555555')),
    cleanup: () => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }),
  };
}

function imageServices(f: ReturnType<typeof fake>, accounts: Account[], uses: Record<string, string> = {}, codex = fakeCodex(async () => ({ text: '', stop: 'error' }) as EngineTurnResult)): RouteServices {
  return {
    ...services(accounts, uses, 'gpt-image-1', [LUNA]), catalog: { list: () => [LUNA], get: () => LUNA },
    engines: codex.engines, paths: { temp: path.join(f.dir, 'temp') }, log: { warn: () => {}, info: () => {} }, agy: f.agy,
  } as unknown as RouteServices;
}

test('the Antigravity login is a candidate only while it is connected', () => {
  const f = fake();
  try {
    const ids = (accounts: Account[], uses: Record<string, string> = {}) => loginsFor(imageServices(f, accounts, uses), IMAGE_LOGINS, 'image').picks.map((pick) => pick.login.id);
    assert.deepEqual(ids([GOOGLE]), ['agy-image']);
    assert.deepEqual(ids([{ ...GOOGLE, state: 'needs_login' }]), []);
    assert.deepEqual(ids([{ ...GOOGLE, enabled: false }]), []);
    assert.deepEqual(ids([GOOGLE, PLAN]), ['codex-image', 'agy-image'], 'the ChatGPT plan first');
    assert.deepEqual(ids([GOOGLE, PLAN], { image: 'antigravity' }), ['agy-image', 'codex-image'], 'the Settings choice first');
    assert.deepEqual(ids([GOOGLE], { image: 'off' }), []);
    assert.equal(agyAccount({ ...imageServices(f, [GOOGLE]), agy: undefined } as never), undefined, 'no CLI runner, no candidate');
    assert.deepEqual(loginsFor(imageServices(f, [GOOGLE]), STT_LOGINS, 'stt').picks.map((pick) => pick.login.id), ['agy-stt']);
    const chosen = routesFor(imageServices(f, [PLAN, { ...GOOGLE, state: 'needs_login' }], { image: 'antigravity' }), 'image');
    assert.equal(chosen.first?.via === 'plan' && chosen.first.login.id, 'codex-image', 'a chosen login that is signed out: another one stands in');
    assert.match(chosen.note ?? '', /chosen image generation model is not available/);
    const listed = useChoices({ ...imageServices(f, [GOOGLE]), accounts: { list: () => [GOOGLE], candidates: () => [GOOGLE] }, stt: { localModels: () => ({ models: [] }) } } as unknown as RuntimeServices, []);
    assert.ok(listed.image.some((choice) => choice.value === 'antigravity'), 'Settings offers it for images');
    assert.ok(listed.stt.some((choice) => choice.value === 'antigravity'), 'and for speech to text');
  } finally { f.cleanup(); }
});

test('a picture on the Antigravity login: an agent with the image tool alone, the image read back, nothing left behind', async () => {
  const f = fake();
  try {
    f.mode('picture');
    const s = imageServices(f, [GOOGLE]);
    const made = await generateRouted(s, routesFor(s, 'image'), { prompt: 'a red paper boat, password hunter2' });
    assert.equal(made.model, 'antigravity:generate_image');
    assert.equal(made.mime, 'image/png');
    assert.deepEqual(Buffer.from(made.bytes), PICTURE);
    const [call] = f.calls();
    assert.match(call.agent, /\ntools:\n {2}- generate_image\n---\n/, 'every tool the model has');
    assert.equal(call.args[call.args.indexOf('-p') + 1], 'I make exactly one image with my image generation tool. Prompt: a red paper boat, password ***', 'redacted like every model input');
    assert.ok(call.args.includes('--disable-slash-commands'));
    assert.ok(!call.args.includes('--dangerously-skip-permissions'));
    assert.match(call.args[call.args.indexOf('--settings') + 1], /"command\(\*\)".*"write_file\(\*\)".*"mcp\(\*\)"/);
    assert.equal(call.key, '', 'no API key reaches the plan CLI');
    assert.equal(existsSync(call.cwd), false, 'the run folder is gone');
    assert.equal(f.left(), false, 'and the CLI\'s record of it');
  } finally { f.cleanup(); }
});

test('a failed candidate hands on to the Antigravity login; a reference file of this PC is never allowed', async () => {
  const f = fake();
  try {
    f.mode('picture');
    const s = imageServices(f, [GOOGLE, PLAN]); // the fake Codex turn fails
    const made = await generateRouted(s, routesFor(s, 'image'), { prompt: 'a boat' });
    assert.equal(made.model, 'antigravity:generate_image');
    assert.match(made.note ?? '', /Made with Google Antigravity instead\./);
    f.mode('reference');
    const alone = imageServices(f, [GOOGLE]);
    await assert.rejects(generateRouted(alone, routesFor(alone, 'image'), { prompt: 'like my photo' }), /started something else than asked/);
    f.mode('quota');
    await assert.rejects(generateRouted(alone, routesFor(alone, 'image'), { prompt: 'x' }), (error: { code?: string; message: string }) => error.code === 'rate_limited' && !error.message.includes('RESOURCE'));
    assert.equal(f.left(), false);
  } finally { f.cleanup(); }
});

const FILE_ID = 'a'.repeat(64);
const WHISPER_KEY = account('acc_key', 'api_key', 'https://stt.example/v1', 'compatible');
const WHISPER = model('compatible:whisper-1', 'stt', 'acc_key', 'compatible');

function hearing(f: ReturnType<typeof fake>, options: { accounts?: Account[]; uses?: Record<string, string>; plan?: () => Promise<{ text: string }>; service?: boolean } = {}) {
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
  return { stt, requests: () => asked };
}

test('speech to text: the take goes to the CLI as a file, and its words come back', async () => {
  const f = fake();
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
    assert.match(call.args[call.args.indexOf('-p') + 1], /^Open the audio file recording\.m4a in this folder.*code "de"/s);
    assert.equal(existsSync(call.cwd), false);
    assert.equal(f.left(), false, 'the CLI\'s copy of the recording is removed');
  } finally { f.cleanup(); }
});

test('speech to text order: the ChatGPT plan first, then the login, and before a pay-per-use service', async () => {
  const f = fake();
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
  const f = fake();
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
