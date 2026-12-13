// The updater, real finder and real slot switch in a private directory. No real tar, Codex, profile or registry.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { defaultFinderEnv, ExecutableFinder } from '../../../src/runtime/accounts/executables.ts';
import { installCli } from '../../../src/runtime/accounts/install.ts';
import { updateCli, type CliUpdateDeps } from '../../../src/runtime/engines/cli-update.ts';
import { fakeSpawn, testSupervisor } from './fakes.ts';

const old = '0.171.0';
const next = '0.172.0';
const registry = 'https://registry.npmjs.org';
const archive = 'synthetic archive';
const integrity = 'sha512-' + createHash('sha512').update(archive).digest('base64');
const digest = (data: string) => createHash('sha256').update(data).digest('hex');
const tarball = (version: string) => `${registry}/@openai/codex/-/codex-${version}-win32-x64.tgz`;

function rig(t: TestContext) {
  const root = fs.mkdtempSync(path.resolve('.test-codex-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const pointer = path.join(root, 'selected');
  const slot = 'codex-before';
  const previous = path.join(root, slot, 'vendor', 'bin', 'codex.exe');
  fs.mkdirSync(path.dirname(previous), { recursive: true });
  fs.writeFileSync(previous, 'prior binary');
  fs.writeFileSync(path.join(root, slot, 'receipt.json'), JSON.stringify({
    version: old, package: `@openai/codex@${old}-win32-x64`, tarball: tarball(old), integrity, exeSha256: digest('prior binary'),
  }));
  fs.writeFileSync(pointer, slot);
  const finder = new ExecutableFinder({ ...defaultFinderEnv(), home: root, env: {}, platform: 'win32', managedCodexRoot: root });
  const urls: string[] = [];
  const updated: string[] = [];
  const controls = { latest: next, bytes: archive, smoke: next, duringProbe: () => {} };
  const fetcher: typeof fetch = async (input, init) => {
    const url = String(input);
    urls.push(url);
    assert.equal(init?.redirect, 'error');
    assert.equal(init?.headers, undefined);
    if (url === `${registry}/-/package/@openai/codex/dist-tags`) return Response.json({ latest: controls.latest });
    if (url === `${registry}/@openai/codex/${next}-win32-x64`) {
      return Response.json({ name: '@openai/codex', version: next + '-win32-x64', dist: { tarball: tarball(next), integrity } });
    }
    assert.equal(url, tarball(next));
    return new Response(controls.bytes);
  };
  const probes: string[] = [];
  const { spawn, calls } = fakeSpawn(({ command, args, child, options }) => {
    if (args[0] === 'app-server') return;
    setImmediate(() => {
      assert.equal(fs.readFileSync(pointer, 'utf8'), slot);
      assert.equal(fs.readFileSync(previous, 'utf8'), 'prior binary');
      assert.equal(options.env?.OPENAI_API_KEY, undefined);
      assert.equal(options.env?.GITHUB_TOKEN, undefined);
      assert.equal(path.dirname(path.dirname(options.env!.CODEX_HOME!)), root);
      if (command === 'C:\\Windows\\System32\\tar.exe') {
        assert.equal(fs.readFileSync(args[1], 'utf8'), archive);
        const member = 'package/vendor/x86_64-pc-windows-msvc/bin/codex.exe';
        if (args[0] === '-tzf') child.stdout.write(member + '\n');
        else if (args[0] === '-tvzf') child.stdout.write('-rwx ' + member + '\n');
        else {
          assert.deepEqual(args.slice(2), ['-C', args[3], '--strip-components=3', 'package/vendor/x86_64-pc-windows-msvc']);
          fs.mkdirSync(path.join(args[3], 'bin'));
          fs.writeFileSync(path.join(args[3], 'bin', 'codex.exe'), 'candidate');
        }
      } else {
        assert.deepEqual(args, ['--version']);
        assert.equal(fs.readFileSync(command, 'utf8'), 'candidate');
        probes.push(command);
        controls.duringProbe();
        child.stdout.write(`codex-cli ${controls.smoke}\n`);
      }
      child.exit(0);
    });
  });
  const deps: CliUpdateDeps = {
    supervisor: testSupervisor(spawn), finder, fetcher, platform: 'win32', testProfile: false,
    accounts: () => [{ provider: 'codex', enabled: true }],
    env: { SystemRoot: 'C:\\Windows', OPENAI_API_KEY: 'synthetic', GITHUB_TOKEN: 'synthetic', CODEX_HOME: 'forbidden' },
    log: { info() {}, warn() {} }, onUpdated: (cli) => updated.push(cli),
  };
  const unchanged = async () => {
    assert.equal(fs.readFileSync(pointer, 'utf8'), slot);
    assert.equal(fs.readFileSync(previous, 'utf8'), 'prior binary');
    assert.deepEqual(fs.readdirSync(root).sort(), [slot, 'selected']);
    assert.equal((await finder.find('codex', { force: true }))?.command, previous);
    assert.deepEqual(updated, []);
  };
  return { deps, root, previous, pointer, controls, urls, probes, calls, updated, unchanged, run: () => updateCli('codex', deps) };
}

test('a verified package is selected only after its own probe, with the old slot intact', async (t) => {
  const r = rig(t);
  assert.equal(await r.run(), 'updated');
  assert.equal(r.probes.length, 1);
  assert.equal((await r.deps.finder.find('codex'))?.command, r.probes[0]);
  assert.equal((await r.deps.finder.find('codex', { force: true }))?.command, r.probes[0]);
  assert.equal(fs.readFileSync(r.previous, 'utf8'), 'prior binary');
  assert.equal(fs.readdirSync(r.root).length, 3);
  assert.deepEqual(r.updated, ['codex']);
});

test('a zero exit naming the wrong version fails smoke and discards just the candidate', async (t) => {
  const r = rig(t);
  r.controls.smoke = old;
  assert.equal(await r.run(), 'failed');
  assert.equal(r.probes.length, 1);
  await r.unchanged();
});

test('a sharing violation at promotion leaves the original selection and executable available', async (t) => {
  const r = rig(t);
  const rename = t.mock.method(fs, 'renameSync', () => { throw Object.assign(new Error('locked'), { code: 'EBUSY' }); });
  assert.equal(await r.run(), 'failed');
  assert.equal(r.probes.length, 1);
  assert.equal(rename.mock.callCount(), 1);
  assert.equal(rename.mock.calls[0].arguments[1], r.pointer);
  await r.unchanged();
});

test('a newer unverified latest tag never reaches the package request', async (t) => {
  const r = rig(t);
  r.controls.latest = '999.0.0';
  assert.equal(await r.run(), 'current');
  assert.equal(r.urls.length, 1);
  assert.equal(r.calls.length, 0);
  await r.unchanged();
});

test('a corrupt download never reaches tar or the probe', async (t) => {
  const r = rig(t);
  r.controls.bytes += 'corrupt';
  assert.equal(await r.run(), 'failed');
  assert.equal(r.urls.length, 3);
  assert.equal(r.calls.length, 0);
  await r.unchanged();
});

test('a lease starting and ending inside the probe still vetoes promotion', async (t) => {
  const r = rig(t);
  r.controls.duringProbe = () => {
    r.deps.supervisor.spawn({ command: r.previous, args: ['app-server'], owner: 'codex:acc_1' });
    r.calls.at(-1)!.child.exit();
  };
  assert.equal(await r.run(), 'busy');
  assert.equal(r.probes.length, 1);
  await r.unchanged();
});

test('work that starts during smoke keeps its old binary and a later idle attempt can retry', async (t) => {
  const r = rig(t);
  r.controls.duringProbe = () => {
    r.deps.supervisor.spawn({ command: r.previous, args: ['app-server'], owner: 'codex:acc_1' });
  };
  assert.equal(await r.run(), 'busy');
  await r.unchanged();
  const server = r.calls.at(-1)!.child;
  assert.equal(server.killed, false);
  assert.equal(await r.run(), 'busy');
  assert.equal(r.urls.length, 3);
  server.exit();
  r.controls.duringProbe = () => {};
  assert.equal(await r.run(), 'updated');
});

test('an invalid managed selection never falls back to a global installer', async (t) => {
  const r = rig(t);
  fs.writeFileSync(r.pointer, '../elsewhere');
  assert.equal(await r.run(), 'missing');
  await assert.rejects(installCli('codex', r.deps), /Could not install Codex/);
  assert.equal(r.calls.length, 0);
  assert.equal(r.urls.length, 0);
  assert.equal(fs.readFileSync(r.previous, 'utf8'), 'prior binary');
});

test('a concurrent attempt cannot start while the finder is still resolving', async (t) => {
  const r = rig(t);
  const first = r.run();
  assert.equal(await r.run(), 'busy');
  assert.equal(await first, 'updated');
  assert.equal(r.urls.length, 3);
  assert.equal(r.probes.length, 1);
});
