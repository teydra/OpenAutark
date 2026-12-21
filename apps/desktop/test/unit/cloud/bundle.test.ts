import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BUNDLE_LIMIT, HOOK_COMMAND, hookSettings, makeCloudBundle } from '../../../src/runtime/cloud/bundle.ts';
import { relayOverride } from '../../../src/shared/model/relay.ts';

const desktop = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
/** A whole join code: 923864144 is the Company ID of the key 'A'×43 (companyIdOf), so its check digit holds. */
const CODE = `AJ1-923864144-${'A'.repeat(43)}`;

/** A built app as the bundle reads it: a fake runtime-cli.mjs and build.json, the real resources and node_modules. */
function fakeSource(): { root: string; source: string } {
  const root = mkdtempSync(path.join(tmpdir(), 'cloud-bundle-'));
  const source = path.join(root, 'src');
  mkdirSync(path.join(source, 'app'), { recursive: true });
  writeFileSync(path.join(source, 'app', 'runtime-cli.mjs'), 'console.log("fake runtime");\n');
  writeFileSync(path.join(source, 'app', 'build.json'), JSON.stringify({ version: '2.1.87-test' }));
  return { root, source };
}

const input = (source: string, out: string) => ({ out, source, resources: path.join(desktop, 'resources'), modules: path.join(desktop, 'node_modules') });

test('the bundle holds the runtime, its hook and settings.json, far under what claude --cloud uploads', async (t) => {
  const { root, source } = fakeSource();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const out = path.join(root, 'out');
  const made = await makeCloudBundle({ ...input(source, out), relay: 'wss://Relay.Example.com:443/autark/', join: ` ${CODE}\n` });

  for (const file of [
    '.claude/settings.json', 'autark/session-start.sh', 'autark/.gitattributes', 'autark/relay', 'autark/join',
    'autark/runtime/app/runtime-cli.mjs', 'autark/runtime/app/build.json', 'autark/runtime/package.json',
    'autark/runtime/resources/cloud/session-start.sh', 'autark/runtime/node_modules/pdfjs-dist/legacy/build/pdf.mjs',
    'autark/runtime/node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs', 'autark/runtime/node_modules/@thednp/dommatrix/package.json',
  ]) assert.ok(made.files.includes(file), file);
  assert.deepEqual(made.files, [...made.files].sort());
  assert.ok(!made.files.some((file) => file.includes('\\')), 'paths use /');
  assert.ok(made.bytes > 0 && made.bytes < 20 * 1024 * 1024, `${made.bytes} bytes`);
  assert.ok(made.bytes < BUNDLE_LIMIT);

  const settings = JSON.parse(readFileSync(path.join(out, '.claude', 'settings.json'), 'utf8'));
  assert.deepEqual(settings, hookSettings());
  const hook = settings.hooks.SessionStart[0].hooks[0];
  assert.equal(hook.type, 'command');
  assert.equal(hook.command, HOOK_COMMAND);
  assert.ok(hook.async === true || (typeof hook.timeout === 'number' && hook.timeout <= 600), 'async or bounded');
  assert.equal('matcher' in settings.hooks.SessionStart[0], false, 'every start and resume');

  const script = readFileSync(path.join(out, 'autark', 'session-start.sh'), 'utf8');
  assert.ok(script.startsWith('#!/bin/sh\n') && !script.includes('\r'), 'LF only: sh reads a CR as part of a word');
  assert.equal(readFileSync(path.join(out, 'autark', 'relay'), 'utf8'), 'wss://relay.example.com/autark\n');
  assert.equal(readFileSync(path.join(out, 'autark', 'join'), 'utf8'), `${CODE}\n`);
  assert.equal(JSON.parse(readFileSync(path.join(out, 'autark', 'runtime', 'package.json'), 'utf8')).version, '2.1.87-test');
  if (process.platform !== 'win32') {
    assert.equal(statSync(path.join(out, 'autark', 'join')).mode & 0o777, 0o600);
    assert.equal(statSync(path.join(out, 'autark', 'session-start.sh')).mode & 0o777, 0o755);
  }
});

test('a rerun replaces autark/ whole and keeps the rest of the folder; no code and no relay write no files', async (t) => {
  const { root, source } = fakeSource();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const out = path.join(root, 'out');
  await makeCloudBundle({ ...input(source, out), join: CODE });
  mkdirSync(path.join(out, '.git'));
  writeFileSync(path.join(out, '.git', 'HEAD'), 'ref: refs/heads/main\n');
  writeFileSync(path.join(out, 'autark', 'stale.txt'), 'old');
  const again = await makeCloudBundle(input(source, out));
  assert.equal(existsSync(path.join(out, 'autark', 'stale.txt')), false);
  assert.equal(existsSync(path.join(out, 'autark', 'join')), false, 'the old code is gone');
  assert.equal(existsSync(path.join(out, 'autark', 'relay')), false);
  assert.equal(readFileSync(path.join(out, '.git', 'HEAD'), 'utf8'), 'ref: refs/heads/main\n');
  assert.ok(!again.files.some((file) => file.startsWith('.git/')));
  await makeCloudBundle({ ...input(source, out), relay: 'off' });
  assert.equal(readFileSync(path.join(out, 'autark', 'relay'), 'utf8'), 'off\n');
});

test('settings.json that is there keeps its other hooks and settings, our hook stands once; a foreign non-JSON file is refused', async (t) => {
  const { root, source } = fakeSource();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const out = path.join(root, 'out');
  mkdirSync(path.join(out, '.claude'), { recursive: true });
  const other = { hooks: [{ type: 'command', command: 'echo theirs' }] };
  writeFileSync(path.join(out, '.claude', 'settings.json'), JSON.stringify({ permissions: { allow: ['Bash(ls:*)'] }, hooks: { SessionStart: [other], Stop: [other] } }));
  await makeCloudBundle(input(source, out));
  await makeCloudBundle(input(source, out));
  const settings = JSON.parse(readFileSync(path.join(out, '.claude', 'settings.json'), 'utf8'));
  assert.deepEqual(settings.permissions, { allow: ['Bash(ls:*)'] });
  assert.deepEqual(settings.hooks.Stop, [other]);
  assert.deepEqual(settings.hooks.SessionStart, [other, ...hookSettings().hooks.SessionStart], 'theirs first, ours once after two runs');

  writeFileSync(path.join(out, '.claude', 'settings.json'), '{ not json');
  writeFileSync(path.join(out, 'autark', 'keep.txt'), 'the bundle before');
  await assert.rejects(makeCloudBundle(input(source, out)), /not a JSON object/);
  assert.equal(readFileSync(path.join(out, '.claude', 'settings.json'), 'utf8'), '{ not json', 'never overwritten');
  assert.equal(existsSync(path.join(out, 'autark', 'keep.txt')), true, 'a refused run leaves autark/ as it was');
});

test('a module missing in node_modules stops the bundle before the one that is there is touched', async (t) => {
  const { root, source } = fakeSource();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const out = path.join(root, 'out');
  await makeCloudBundle(input(source, out));
  const empty = path.join(root, 'modules');
  mkdirSync(empty);
  await assert.rejects(makeCloudBundle({ ...input(source, out), modules: empty }), /pdfjs-dist.*is missing/);
  assert.equal(existsSync(path.join(out, 'autark', 'runtime', 'app', 'runtime-cli.mjs')), true, 'the previous bundle stays whole');
});

test('a wrong relay, a wrong code or an unbuilt app stops the bundle, and the code is never in the message', async (t) => {
  const { root, source } = fakeSource();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const out = path.join(root, 'out');
  await assert.rejects(makeCloudBundle({ ...input(source, out), relay: 'ws://relay.example.com' }), /wss:\/\//);
  await assert.rejects(makeCloudBundle({ ...input(source, out), relay: 'https://relay.example.com' }), /wss:\/\//);
  // A cut code (or one with a typo in its Company ID) would only fail on the VM, after the upload.
  for (const join of ['not-a-code', 'aj1-two words', 'aj1-realcheck-0123456789abcdef', CODE.slice(0, -1), CODE.replace('923864144', '923864145'), `${CODE.slice(0, 20)} ${CODE.slice(20)}`]) {
    await assert.rejects(makeCloudBundle({ ...input(source, out), join }), (error: Error) => /join code/.test(error.message) && !error.message.includes(join));
  }
  rmSync(path.join(source, 'app', 'build.json'));
  await assert.rejects(makeCloudBundle(input(source, out)), /build\.json is missing/);
  assert.equal(existsSync(path.join(out, 'autark')), false, 'nothing written');
});

test('relayOverride: the flag wins over AUTARK_RELAY, off turns it off, a bad address is refused, nothing keeps the setting', () => {
  assert.equal(relayOverride(undefined, undefined), undefined);
  assert.equal(relayOverride(undefined, '  '), undefined);
  assert.equal(relayOverride(undefined, 'wss://Meet.Example.com/x/'), 'wss://meet.example.com/x');
  assert.equal(relayOverride('wss://a.example.com', 'wss://b.example.com'), 'wss://a.example.com');
  assert.equal(relayOverride('off', 'wss://b.example.com'), '');
  assert.equal(relayOverride(undefined, 'off'), '');
  assert.equal(relayOverride('ws://relay.example.com', undefined), null, 'ws:// only on this PC or a home network');
  assert.equal(relayOverride('ws://127.0.0.1:8787', undefined), 'ws://127.0.0.1:8787');
  assert.equal(relayOverride(undefined, 'telecoding-relay.onrender.com'), null);
});
