// A Linux start without Chromium's sandbox is never silent (Settings, diagnostics, STATUS.md), and the command that fixes
// it writes the same AppArmor line as scripts/install-linux.sh does (task 25.1.56).
import { strict as assert } from 'node:assert';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { sandboxFixCommand, sandboxOff, sandboxProfile, usernsRestricted, type SandboxDeps } from '../../../src/host/linux-sandbox.ts';
import { diagnosticsText } from '../../../src/runtime/repair/diagnostics.ts';
import { statusFacts, statusLines } from '../../../src/runtime/root/status.ts';
import type { SandboxOff } from '../../../src/shared/model/system.ts';

const APP = '/home/maria/Applications/Autark.AppImage';
const deps = (over: Partial<SandboxDeps> = {}): SandboxDeps => ({
  platform: 'linux', packaged: true, noSandbox: true, appImage: APP, uid: 1000, restricted: () => true, realpath: file => file, deb: () => false, ...over,
});

test('nothing is said while the sandbox is on, or away from an installed Linux app', () => {
  assert.equal(sandboxOff(deps({ noSandbox: false })), undefined);
  assert.equal(sandboxOff(deps({ platform: 'win32' })), undefined);
  assert.equal(sandboxOff(deps({ platform: 'darwin' })), undefined);
  assert.equal(sandboxOff(deps({ packaged: false })), undefined);
});

test('a start without the sandbox is always said; the command only where it helps', () => {
  assert.equal(sandboxOff(deps())?.fix, sandboxFixCommand(APP, 1000));
  // no restriction (another distribution), a .deb, no AppImage, root, an unreadable file: said, without a command
  for (const over of [{ restricted: () => false }, { deb: () => true }, { appImage: undefined }, { uid: 0 }, { uid: undefined }, { realpath: () => { throw new Error('gone'); } }]) {
    assert.deepEqual(sandboxOff(deps(over)), {});
  }
  assert.match(sandboxOff(deps({ realpath: () => '/mnt/real/Autark.AppImage' }))!.fix!, /"\/mnt\/real\/Autark\.AppImage"/);
});

test('the restriction is the Ubuntu switch together with AppArmor 4', () => {
  assert.equal(usernsRestricted(() => '1\n', () => true), true);
  assert.equal(usernsRestricted(() => '0\n', () => true), false);
  assert.equal(usernsRestricted(() => '1\n', () => false), false);
  assert.equal(usernsRestricted(() => { throw new Error('ENOENT'); }, () => true), false);
});

test('the profile names the one file, with every pattern character escaped', () => {
  assert.equal(sandboxProfile(APP, 1000), `abi <abi/4.0>, profile autark-appimage-1000 "${APP}" flags=(unconfined) { userns, }`);
  const escaped = (name: string) => /"(.*)" flags/.exec(sandboxProfile(`/h/${name}`, 1)!)![1]!.slice(3);
  assert.equal(escaped('a b'), 'a b');
  assert.equal(escaped('*?[x]{y,z}^'), '\\*\\?\\[x\\]\\{y,z\\}\\^');
  assert.equal(escaped('q"b\\s'), 'q\\"b\\\\s');
  assert.equal(escaped('@{HOME}'), '@\\{HOME\\}');
  assert.equal(escaped("o'$&é"), "o'$&é");
  for (const bad of ['relative.AppImage', '/h/new\nline', '/h/tab\tbed', '/h/del\u007f']) {
    assert.equal(sandboxProfile(bad, 1), null, JSON.stringify(bad));
    assert.equal(sandboxFixCommand(bad, 1), null);
  }
});

test('the command downloads nothing and gives root only tee and the profile loader', () => {
  const command = sandboxFixCommand(APP, 1000)!;
  assert.equal(command, `printf '%s\\n' '${sandboxProfile(APP, 1000)}' | sudo tee /etc/apparmor.d/autark-appimage-1000 >/dev/null && sudo apparmor_parser -r /etc/apparmor.d/autark-appimage-1000`);
  assert.doesNotMatch(command, /curl|wget|http|\|\s*(sudo\s+)?(ba)?sh\b|sysctl/);
});

const unix = { skip: process.platform === 'win32' && 'needs bash' };

test('the shell reads the command’s text back exactly, whatever the file is called', unix, () => {
  for (const name of ["it's", 'a b', '$(touch x)', '`id`', 'semi; rm -rf ~', 'a\\nb', '!bang', '--help', '50%']) {
    const file = `/h/${name}/Autark.AppImage`;
    const printed = execFileSync('bash', ['-c', sandboxFixCommand(file, 7)!.split(' | sudo tee ')[0]!], { encoding: 'utf8' });
    assert.equal(printed, `${sandboxProfile(file, 7)}\n`, name);
  }
});

const script = readFileSync(new URL('../../../../../scripts/install-linux.sh', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const part = (name: string) => new RegExp(`^${name}\\(\\) \\{.*\\n(?:[\\s\\S]*?\\n)?\\}\\n`, 'm').exec(script)?.[0] ?? assert.fail(`the installer has no ${name}()`);

test('scripts/install-linux.sh writes the same profile line', unix, () => {
  const functions = part('sandbox_profile');
  for (const name of ['Autark.AppImage', "a b/it's", 'x*?[y]{z}^', 'q"b\\s', '@{HOME}/$x', 'é & ; |', 'a}]b']) {
    const file = `/home/maria/${name}`;
    const printed = execFileSync('bash', ['-c', `set -euo pipefail\n${functions}sandbox_profile "$1" 1000`, 'bash', file], { encoding: 'utf8' });
    assert.equal(printed, `${sandboxProfile(file, 1000)}\n`, name);
  }
  assert.notEqual(spawnSync('bash', ['-c', `${functions}sandbox_profile "$1" 1000`, 'bash', '/h/new\nline']).status, 0);
});

test('the installer sets the sandbox up once, never fails for it, and leaves other systems alone', unix, () => {
  const dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'sbx-')));
  try {
    const etc = path.join(dir, 'apparmor.d'), bin = path.join(dir, 'bin'), switchFile = path.join(dir, 'restrict'), calls = path.join(dir, 'calls');
    mkdirSync(path.join(etc, 'abi'), { recursive: true });
    mkdirSync(bin);
    writeFileSync(path.join(etc, 'abi', '4.0'), '');
    writeFileSync(switchFile, '1\n');
    const tool = (name: string, body: string) => { writeFileSync(path.join(bin, name), `#!/bin/sh\n${body}\n`); chmodSync(path.join(bin, name), 0o755); };
    // sudo: notes the call and runs it, or refuses like a wrong password
    tool('sudo', `echo "sudo $*" >>'${calls}'\n[ -z "\${REFUSE:-}" ] || exit 1\nexec "$@"`);
    tool('apparmor_parser', `echo "parser $*" >>'${calls}'\n[ -z "\${BROKEN:-}" ] || [ "$1" != -r ]`);
    const functions = ['say', 'has_command', 'sandbox_profile', 'sandbox_needed', 'setup_sandbox']
      .map(name => new RegExp(`^${name}\\(\\) \\{.*\\}\\n`, 'm').exec(script)?.[0] ?? part(name)).join('');
    const app = path.join(dir, 'My Apps', 'Autark.AppImage');
    mkdirSync(path.dirname(app));
    writeFileSync(app, '');
    symlinkSync(app, path.join(dir, 'link.AppImage'));
    const run = (env: Record<string, string> = {}, file = app) => {
      writeFileSync(calls, '');
      const out = execFileSync('bash', ['-c', `set -euo pipefail\n${functions}setup_sandbox "$1"\necho END`, 'bash', file],
        { encoding: 'utf8', env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, AUTARK_APPARMOR_DIR: etc, AUTARK_USERNS_SWITCH: switchFile, ...env } });
      assert.match(out, /END\n$/, 'the install goes on');
      return { out, calls: readFileSync(calls, 'utf8') };
    };
    const profile = path.join(etc, `autark-appimage-${process.getuid!()}`);

    const refused = run({ REFUSE: '1' });
    assert.match(refused.out, /Skipped the sandbox setup/);
    assert.match(refused.out, /Run this install line again/, 'how to set it up later');
    assert.throws(() => readFileSync(profile));

    const broken = run({ BROKEN: '1' });
    assert.match(broken.out, /Skipped the sandbox setup/);
    assert.throws(() => readFileSync(profile), 'a profile the loader refused does not stay');

    const first = run({}, path.join(dir, 'link.AppImage'));
    assert.match(first.out, /sandbox is set up/);
    assert.equal(readFileSync(profile, 'utf8'), `${sandboxProfile(app, process.getuid!())}\n`, 'the real file, not the link');
    assert.match(first.calls, /parser -r /);

    const second = run();
    assert.equal(second.calls.includes('sudo'), false, 'twice: no password again');

    rmSync(profile);
    writeFileSync(switchFile, '0\n');
    assert.deepEqual(run(), { out: 'END\n', calls: '' });
    rmSync(switchFile);
    assert.deepEqual(run(), { out: 'END\n', calls: '' });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('STATUS.md says it: needs you where a command fixes it, else a fallback', () => {
  const said = (sandbox?: SandboxOff) => statusLines({ problems: [], ...(sandbox ? { sandbox } : {}) }).find(line => line.part === 'Browser sandbox');
  assert.equal(said(), undefined);
  assert.equal(said({})?.word, 'fallback');
  assert.equal(said({ fix: 'cmd' })?.word, 'needs you');
  assert.match(said({ fix: 'cmd' })!.reason, /Settings › General/);
  const read = statusFacts({ host: { app: { sandboxOff: {} } } } as never, { boot: () => undefined });
  assert.deepEqual(read.sandbox, {});
});

test('the diagnostics say it, without the command (its redaction would break it)', () => {
  const base = { dataDir: path.join(os.tmpdir(), 'none'), version: '1.0.0', now: 0, state: { active: false, appSchema: 1, backups: [] } as never };
  assert.doesNotMatch(diagnosticsText(base), /Browser sandbox/);
  assert.match(diagnosticsText({ ...base, sandboxOff: {} }), /^Browser sandbox: OFF/m);
  const text = diagnosticsText({ ...base, sandboxOff: { fix: sandboxFixCommand(APP, 1000)! } });
  assert.match(text, /^Browser sandbox: OFF/m);
  assert.doesNotMatch(text, /apparmor_parser|maria/);
});
