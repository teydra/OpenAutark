// Task 2.1.101: the plans' programs on a phone (accounts/phone-install.ts): npm's newest release straight from the registry, the
// package for this processor and musl, checked against its sha512, a cut download going on where it stopped, npm's layout for the
// finder, no room and no connection in plain words, nothing left behind. And who installs there (accounts/cli-installs.ts): the
// person's own tap, never an account check.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { promises as fsp } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { brotliCompressSync } from 'node:zlib';
import { CliInstalls } from '../../../src/runtime/accounts/cli-installs.ts';
import { ExecutableFinder } from '../../../src/runtime/accounts/executables.ts';
import { installOnPhone, newerForPhone, type PhoneInstallDeps } from '../../../src/runtime/accounts/phone-install.ts';
import { detect } from '../../../src/runtime/accounts/detect.ts';
import type { CliInstalling } from '../../../src/shared/model/providers.ts';
import { fakeSpawn, testSupervisor, tick, type SpawnCall } from '../engines/fakes.ts';
import { row } from './harness.ts';

const PACK = Buffer.from('a package of forty bytes, more or less..');
const REGISTRY = 'https://registry.npmjs.org/';
const sha = (data: Buffer) => `sha512-${createHash('sha512').update(data).digest('base64')}`;

interface Rig { /** What tar unpacks, by path in the package. */ files?: Record<string, string | Buffer>; version?: string; pack?: Buffer; integrity?: string; free?: number; says?: string; tar?: number; answer?: (range: string | undefined, times: number) => Response | Error }

/** A registry, a tar and the programs themselves, all scripted; the files are real, in a folder of their own. */
async function rig(t: TestContext, o: Rig = {}) {
  const programs = path.join(await fsp.mkdtemp(path.join(os.tmpdir(), 'phone-install-')), 'programs');
  t.after(() => fsp.rm(path.dirname(programs), { recursive: true, force: true }));
  const pack = o.pack ?? PACK;
  const asked: string[] = [];
  const ranges: Array<string | undefined> = [];
  const told: CliInstalling[] = [];
  const waits: number[] = [];
  const { spawn, calls } = fakeSpawn((call: SpawnCall) => void (async () => {
    await tick(); // the supervisor listens once spawn has returned
    if (call.command === 'tar') {
      const into = path.join(call.args.at(-1)!, 'package');
      const claude = call.args.at(-1)!.includes(`${path.posix.sep}claude${path.posix.sep}`);
      const files = o.files ?? { [claude ? 'claude' : 'vendor/aarch64-unknown-linux-musl/bin/codex']: 'program' };
      for (const [name, data] of Object.entries({ ...files, 'package.json': '{}' })) {
        await fsp.mkdir(path.dirname(path.join(into, name)), { recursive: true });
        await fsp.writeFile(path.join(into, name), data);
      }
      call.child.exit(o.tar ?? 0);
      return;
    }
    call.child.stdout.write(o.says ?? '2.1.354 (Claude Code)\n');
    call.child.exit(0);
  })());
  const deps: PhoneInstallDeps = {
    supervisor: testSupervisor(spawn), programs, env: {}, now: () => Date.now(), arch: 'arm64', progress: (now) => told.push(now),
    wait: async (ms) => { waits.push(ms); }, free: async () => o.free ?? 5e9,
    fetch: async (url, init) => {
      asked.push(url.slice(REGISTRY.length));
      if (!url.endsWith('.tgz')) return Response.json({ version: o.version ?? (url.includes('codex') ? '0.179.0-linux-arm64' : '2.1.354'), dist: { tarball: `${REGISTRY}pack.tgz`, integrity: o.integrity ?? sha(pack), unpackedSize: 1000 } });
      const range = new Headers(init?.headers).get('range') ?? undefined;
      ranges.push(range);
      const answer = o.answer?.(range, ranges.length) ?? new Response(new Uint8Array(pack), { headers: { 'content-length': String(pack.length) } });
      if (answer instanceof Error) throw answer;
      return answer;
    },
  };
  return { programs, deps, calls, asked, ranges, told, waits };
}

/** A body that ends (or breaks) after `data` although more was announced. */
function cut(data: Buffer, status: number, length: number): Response {
  let sent = false;
  return new Response(new ReadableStream({ pull(to) { if (sent) { to.error(new Error('the network went')); return; } sent = true; to.enqueue(new Uint8Array(data)); } }), { status, headers: { 'content-length': String(length) } });
}
const left = (dir: string): Promise<string[]> => fsp.readdir(dir).then((names) => names.sort(), () => []);

test('Claude Code: the newest musl build for this processor, in the place the finder looks first', async (t) => {
  const r = await rig(t);
  const exe = await installOnPhone('claude', r.deps);
  assert.deepEqual(r.asked, ['@anthropic-ai/claude-code-linux-arm64-musl/latest', 'pack.tgz']);
  assert.equal(path.normalize(exe), path.join(r.programs, 'claude', '2.1.354', 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe'));
  assert.equal(await fsp.readFile(exe, 'utf8'), 'program');
  assert.deepEqual(await left(path.join(r.programs, 'claude')), ['2.1.354'], 'no download, staging folder or lock is left');
  assert.deepEqual(await left(path.join(r.programs, 'claude', '2.1.354')), ['node_modules']);
  assert.deepEqual([...new Set(r.told.map((one) => one.state))], ['downloading', 'unpacking', 'done']);
});

test('the phone stays awake until it ended, also when it failed', async (t) => {
  for (const answer of [undefined, () => new Error('fetch failed')]) {
    const r = await rig(t, answer ? { answer } : {});
    const held: string[] = [];
    await installOnPhone('claude', { ...r.deps, awake: () => { held.push('on'); return () => { held.push('off'); }; } }).catch(() => undefined);
    assert.deepEqual(held, ['on', 'off']);
  }
});

test('Codex: its static build is a version of its own package', async (t) => {
  const r = await rig(t, { says: 'codex-cli 0.179.0\n' });
  const exe = await installOnPhone('codex', r.deps);
  assert.deepEqual(r.asked, ['@openai/codex/linux-arm64', 'pack.tgz'], 'asked for this processor, not for "latest", whose packages come minutes later');
  assert.equal(path.normalize(exe), path.join(r.programs, 'codex', '0.179.0', 'node_modules', '@openai', 'codex-linux-arm64', 'vendor', 'aarch64-unknown-linux-musl', 'bin', 'codex'));
  for (const version of ['0.181.0-alpha.2-linux-arm64', '0.181.0-linux-x64', '0.181.0']) {
    const other = await rig(t, { version });
    await assert.rejects(installOnPhone('codex', other.deps), /Codex/, `${version} is no release for this processor`);
    assert.deepEqual(other.asked, ['@openai/codex/linux-arm64'], 'nothing is downloaded');
  }
});

test('Grok Build: the newest version, then its build for this processor, whose program comes packed once more', async (t) => {
  const r = await rig(t, { version: '1.0.116', says: 'grok 1.0.116 (d45bc0d81417) [stable]\n', files: { 'bin/grok.br': brotliCompressSync('program') } });
  const exe = await installOnPhone('grok-cli', r.deps);
  assert.deepEqual(r.asked, ['@xai-official/grok/latest', '@xai-official/grok-linux-arm64/1.0.116', 'pack.tgz']);
  assert.equal(path.normalize(exe), path.join(r.programs, 'grok', '1.0.116', 'node_modules', '@xai-official', 'grok-linux-arm64', 'bin', 'grok'));
  assert.equal(await fsp.readFile(exe, 'utf8'), 'program');
  assert.deepEqual(await left(path.dirname(exe)), ['grok'], 'the packed one does not stay beside it');
});

test('Copilot CLI: its musl build; Kimi Code and Gemini CLI: a script this runtime\'s own Node.js starts', async (t) => {
  for (const [provider, id, pkg, program] of [
    ['copilot', 'copilot', '@github/copilot-linuxmusl-arm64', 'copilot'],
    ['kimi-cli', 'kimi', '@moonshot-ai/kimi-code', 'dist/main.mjs'],
    ['gemini-cli', 'gemini', '@google/gemini-cli', 'bundle/gemini.js'],
  ] as const) {
    const r = await rig(t, { version: '2.11.1', says: '2.11.1\n', files: { [program]: 'program' } });
    const exe = await installOnPhone(provider, r.deps);
    assert.deepEqual(r.asked, [`${pkg}/${provider === 'copilot' ? '1.0.109' : 'latest'}`, 'pack.tgz'], 'Copilot\'s newer builds for ARM do not start');
    assert.equal(path.normalize(exe), path.join(r.programs, id, '2.11.1', 'node_modules', ...pkg.split('/'), ...program.split('/')));
    const started = r.calls.at(-1)!;
    assert.equal(started.command === process.execPath, provider !== 'copilot', `${provider} starts with ${started.command}`);
  }
});

test('a download that is cut goes on where it stopped; one the server starts anew is not joined to the old half', async (t) => {
  const half = await rig(t, { answer: (range, times) => (times === 1 ? cut(PACK.subarray(0, 10), 200, PACK.length)
    : new Response(new Uint8Array(PACK.subarray(10)), { status: 206, headers: { 'content-length': String(PACK.length - 10) } })) });
  await installOnPhone('claude', half.deps);
  assert.deepEqual(half.ranges, [undefined, 'bytes=10-']);
  const anew = await rig(t, { answer: (_range, times) => (times === 1 ? cut(PACK.subarray(0, 10), 200, PACK.length) : undefined as never) });
  await installOnPhone('claude', anew.deps);
  assert.deepEqual(anew.ranges, [undefined, 'bytes=10-']);
});

test('no connection: five tries with longer waits, then the known words, and nothing left', async (t) => {
  const r = await rig(t, { answer: () => new Error('fetch failed') });
  await assert.rejects(installOnPhone('claude', r.deps), { code: 'unavailable', message: 'Could not install Claude Code. Check your connection and try again.' });
  assert.deepEqual(r.waits, [3000, 6000, 12_000, 24_000]);
  assert.deepEqual(await left(path.join(r.programs, 'claude')), []);
  assert.deepEqual([r.told.at(-1)?.state, r.told.at(-1)?.error], ['failed', 'Could not install Claude Code. Check your connection and try again.']);
});

test('a download the registry does not name is fetched once more, then refused before anything of it is unpacked or run', async (t) => {
  const r = await rig(t, { integrity: sha(Buffer.from('something else')) });
  await assert.rejects(installOnPhone('claude', r.deps), /Could not install Claude Code/);
  assert.equal(r.ranges.length, 2);
  assert.equal(r.calls.length, 0);
  assert.deepEqual(await left(path.join(r.programs, 'claude')), []);
});

test('too little room is said with both numbers before the download starts', async (t) => {
  const r = await rig(t, { free: 90e6 });
  await assert.rejects(installOnPhone('codex', { ...r.deps }), /Codex.* needs about 200 MB of free space while it installs; this phone has 90 MB\. Make room, then try again\./);
  assert.equal(r.ranges.length, 0);
});

test('a program that does not start here, or names another version, is not kept', async (t) => {
  const r = await rig(t, { says: 'Illegal instruction\n' });
  await assert.rejects(installOnPhone('claude', r.deps), /2\.1\.354 was fetched but does not start on this phone\. Nothing was kept\./);
  assert.deepEqual(await left(path.join(r.programs, 'claude')), []);
});

test('what an install the phone ended left behind goes with the next one', async (t) => {
  const r = await rig(t);
  await fsp.mkdir(path.join(r.programs, 'claude', '.staging-00112233'), { recursive: true });
  await installOnPhone('claude', r.deps);
  assert.deepEqual(await left(path.join(r.programs, 'claude')), ['2.1.354']);
});

test('a fetch Android cut off blocks nothing: the next tap takes its lock over at once, whatever process id it names', async (t) => {
  for (const pid of [process.pid, 2 ** 30]) { // after a restart of the phone's Linux the old id is often another program's, or the runtime's own
    const r = await rig(t);
    await fsp.mkdir(path.join(r.programs, 'claude', '.staging-00112233'), { recursive: true });
    await fsp.writeFile(path.join(r.programs, 'claude', '.lock'), JSON.stringify({ pid, at: new Date().toISOString(), nonce: 'of-the-ended-one' }));
    await installOnPhone('claude', r.deps);
    assert.deepEqual(await left(path.join(r.programs, 'claude')), ['2.1.354']);
  }
});

/** An older copy of Claude Code on the phone, as an earlier tap left it. */
async function older(programs: string, version = '2.1.300') {
  const exe = path.join(programs, 'claude', version, 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe');
  await fsp.mkdir(path.dirname(exe), { recursive: true });
  await fsp.writeFile(exe, 'older');
  return path.join(programs, 'claude', version);
}

test('whether there is a newer release is a small question: nothing is downloaded for it (28.12.2026)', async (t) => {
  const r = await rig(t);
  assert.equal(await newerForPhone('claude', r.deps), false, 'not here at all: nothing to update');
  assert.deepEqual(r.asked, []);
  await older(r.programs);
  assert.equal(await newerForPhone('claude', r.deps), true);
  await older(r.programs, '2.1.354');
  assert.equal(await newerForPhone('claude', r.deps), false);
  assert.deepEqual([...new Set(r.asked)], ['@anthropic-ai/claude-code-linux-arm64-musl/latest']);
  assert.equal(r.ranges.length, 0);
});

test('an update puts the newest beside the older one, which is chosen no more and stays for what runs from it; a second one fetches nothing', async (t) => {
  const r = await rig(t);
  const old = await older(r.programs);
  const exe = await installOnPhone('claude', r.deps);
  assert.match(path.normalize(exe), /2\.1\.354/);
  assert.deepEqual(await left(old), ['.retired', 'node_modules']);
  assert.deepEqual(await left(path.join(r.programs, 'claude', '2.1.354')), ['node_modules']);
  await installOnPhone('claude', r.deps);
  assert.equal(r.ranges.length, 1);
});

test('an update that fails leaves the copy that is there as it was', async (t) => {
  const r = await rig(t, { answer: () => new Error('fetch failed') });
  const old = await older(r.programs);
  await assert.rejects(installOnPhone('claude', r.deps), /Could not install Claude Code/);
  assert.deepEqual(await left(old), ['node_modules']);
});

test('a second install beside one that runs says so and leaves it alone', async (t) => {
  let go = () => {};
  const held = new Promise<void>((resolve) => { go = resolve; });
  const r = await rig(t);
  const fetch = r.deps.fetch!;
  const first = installOnPhone('claude', { ...r.deps, fetch: async (url, init) => { if (url.endsWith('.tgz')) await held; return fetch(url, init); } });
  while (!(await left(path.join(r.programs, 'claude'))).includes('.lock')) await tick();
  await assert.rejects(installOnPhone('claude', r.deps), { code: 'unavailable', message: 'Claude Code is being installed or updated on this phone right now. Try again in a few minutes.' });
  go();
  await first;
  assert.deepEqual(await left(path.join(r.programs, 'claude')), ['2.1.354']);
});
/** CliInstalls as a phone's runtime has it: its finder sees only Autark's own copies. */
async function installs(t: TestContext) {
  const r = await rig(t);
  const finder = new ExecutableFinder({
    platform: 'linux', arch: 'arm64', env: {}, home: '/root', programs: r.programs,
    fs: { stat: (file: string) => fsp.stat(file), access: async () => {}, readdir: (dir: string) => fsp.readdir(dir, { withFileTypes: true }), readFile: (file: string) => fsp.readFile(file, 'utf8') },
  } as unknown as ConstructorParameters<typeof ExecutableFinder>[0]);
  const { supervisor, programs, fetch, wait, free, now, progress } = r.deps;
  let rescans = 0;
  const service = new CliInstalls({ supervisor, finder, env: {}, testProfile: false, now, progress, phone: { programs, fetch, wait, free }, rescan: () => { rescans++; }, accounts: () => [], check: () => {} });
  return { ...r, finder, service, rescans: () => rescans };
}

test('on a phone an account check fetches nothing by itself: only the person\'s tap does', async (t) => {
  const r = await installs(t);
  r.service.follow(row('acc_synced', { provider: 'claude', auth: 'cli', state: 'unknown' }), { state: 'error', message: 'Claude Code is not installed.', missing: true });
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(r.asked.length, 0);
});

test('on a phone adding a plan fetches nothing: a missing program is said, one that is there passes', async (t) => {
  const r = await installs(t);
  await assert.rejects(r.service.forPlan('codex'), { code: 'unavailable', message: 'Codex is not on this phone yet. It is a download of about 155 MB, so it is fetched on its own first: "Get" beside Codex in Autark\'s settings on the phone.' });
  assert.equal(r.asked.length, 0);
  await r.service.ensure('claude');
  const asked = r.asked.length;
  await r.service.forPlan('claude');
  assert.equal(r.asked.length, asked);
});
test('on a phone the program that is there passes as it is; only the tap for the newest one updates it', async (t) => {
  const r = await installs(t);
  await older(r.programs);
  await r.service.ensure('claude');
  assert.equal(r.asked.length, 0);
  await r.service.ensure('claude', { newest: true });
  assert.equal(r.ranges.length, 1);
  assert.match((await r.finder.find('claude'))!.path, /2\.1\.354/, 'the next session starts from it');
  assert.equal(r.rescans(), 1);
});

test('on a phone: Google Antigravity says why it does not run there and what does', async (t) => {
  const r = await installs(t);
  await assert.rejects(r.service.ensure('antigravity'), /does not run on a phone: .*Gemini API key works there.*Kimi Code/);
  assert.equal(r.calls.length, 0, 'no installer for a PC ran');
});

test('detection on a phone names what a missing program takes; on a PC it does not', async () => {
  const nothing = { find: async () => undefined, clear: () => {} } as unknown as ExecutableFinder;
  const { spawn } = fakeSpawn((call: SpawnCall) => { setImmediate(() => call.child.exit(1)); });
  const deps = { finder: nothing, supervisor: testSupervisor(spawn), env: {}, fetch: async () => { throw new Error('no server'); } };
  const sizes = (report: Awaited<ReturnType<typeof detect>>) => report.clis.filter((cli) => cli.download).map((cli) => [cli.provider, cli.download!.fetchMb]);
  assert.deepEqual(sizes(await detect({ ...deps, phone: true })), [['codex', 155], ['claude', 160], ['gemini-cli', 25], ['copilot', 180], ['kimi-cli', 17], ['grok-cli', 56]]);
  assert.deepEqual(sizes(await detect(deps)), []);
});
