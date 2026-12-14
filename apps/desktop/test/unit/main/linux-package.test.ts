// A .deb installed over the terminal install: the installer's menu entry stops hiding the package's, only a file that is
// exactly the installer's is moved (and can come back), and the sign-in start follows the package.
// Owns: these assertions. Never: electron, network, dpkg or a real install.

import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { applyLauncher, autostartFile, followPackage, linuxAutostartEntry, type LauncherDeps } from '../../../src/main/launcher-tasks.ts';
import { ASIDE_SUFFIX, installerEntry, settleMenuEntry, signInProgram, type LinuxPackageDeps } from '../../../src/main/linux-package.ts';
import { downloadName, RELEASE_URL } from '../../../src/shared/model/autark-releases.ts';

const tmp = mkdtempSync(path.join(os.tmpdir(), 'autark-linux-package-'));
after(() => rmSync(tmp, { recursive: true, force: true }));

const HOME = '/home/herbert';
const APPIMAGE = `${HOME}/Applications/Autark.AppImage`;

const write = (file: string, text: string) => { mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, text); };

/** A PC after the terminal install, running its AppImage 0.3.38; `pc.install(version)` adds the .deb. */
function terminalInstall(name: string) {
  const root = path.join(tmp, name, 'root');
  const dataHome = path.join(tmp, name, 'data');
  const entry = path.join(dataHome, 'applications', 'autark.desktop');
  const deps: LinuxPackageDeps = { platform: 'linux', version: '0.3.38', appImage: APPIMAGE, home: HOME, dataHome, root };
  const program = path.join(root, 'opt', 'Autark', 'autark');
  const installed = installerEntry(HOME, dataHome);
  write(entry, installed);
  const install = (version: string, status = 'install ok installed') => {
    write(program, '');
    write(path.join(root, 'opt', 'Autark', 'resources', 'package-type'), 'deb');
    write(path.join(root, 'usr', 'share', 'applications', 'autark.desktop'), '[Desktop Entry]\n');
    write(path.join(root, 'var', 'lib', 'dpkg', 'status'),
      `Package: autarky\nStatus: install ok installed\nVersion: 9.0.0\n\nPackage: autark\nStatus: ${status}\nPriority: optional\nVersion: ${version}\n\nPackage: bash\nStatus: install ok installed\nVersion: 5.2\n`);
  };
  const remove = () => rmSync(path.join(root, 'opt'), { recursive: true, force: true });
  return { deps, entry, aside: entry + ASIDE_SUFFIX, program, installed, install, remove };
}

test('without a .deb the AppImage keeps its menu entry and its own sign-in start', () => {
  const pc = terminalInstall('no-deb');
  assert.equal(settleMenuEntry(pc.deps), null);
  assert.equal(readFileSync(pc.entry, 'utf8'), pc.installed);
  assert.ok(!existsSync(pc.aside));
  assert.equal(signInProgram(APPIMAGE, pc.deps), APPIMAGE);
});

test('a .deb installed over the terminal install: the old entry moves aside unchanged, once, and the sign-in start follows', () => {
  for (const [name, version] of [['same', '0.3.38'], ['newer', '0.3.39'], ['newer-minor', '0.4.0']]) {
    const pc = terminalInstall(`deb-${name}`);
    pc.install(version);
    assert.equal(signInProgram(APPIMAGE, pc.deps), APPIMAGE, 'not while the old entry still stands');
    assert.equal(settleMenuEntry(pc.deps), 'moved', name);
    assert.ok(!existsSync(pc.entry));
    assert.equal(readFileSync(pc.aside, 'utf8'), pc.installed);
    assert.equal(signInProgram(APPIMAGE, pc.deps), pc.program);
    assert.equal(settleMenuEntry(pc.deps), null, 'a second time: nothing left to do');
    assert.equal(settleMenuEntry({ ...pc.deps, appImage: undefined }), null, 'nor from the .deb app itself');
    assert.equal(readFileSync(pc.aside, 'utf8'), pc.installed);
  }
});

test('the .deb app moves the entry too, and the first installer’s spelling of the window class counts', () => {
  const pc = terminalInstall('from-deb');
  const first = installerEntry(HOME, pc.deps.dataHome, 'Autark');
  writeFileSync(pc.entry, first);
  pc.install('0.3.38');
  assert.equal(settleMenuEntry({ ...pc.deps, appImage: undefined }), 'moved');
  assert.equal(readFileSync(pc.aside, 'utf8'), first);
});

test('a running installer after the move: its new entry goes aside again', () => {
  const pc = terminalInstall('again');
  pc.install('0.3.38');
  settleMenuEntry(pc.deps);
  writeFileSync(pc.entry, pc.installed);
  assert.equal(settleMenuEntry(pc.deps), 'moved');
  assert.equal(readFileSync(pc.aside, 'utf8'), pc.installed);
});

test('a .deb older than the AppImage takes nothing over, and gets the menu name back from a newer AppImage', () => {
  const pc = terminalInstall('older');
  pc.install('0.3.37');
  assert.equal(settleMenuEntry(pc.deps), null);
  assert.equal(signInProgram(APPIMAGE, pc.deps), APPIMAGE);
  pc.install('0.3.38');
  assert.equal(settleMenuEntry(pc.deps), 'moved');
  const updated = { ...pc.deps, version: '0.3.39' }; // the still running AppImage updated itself
  assert.equal(signInProgram(APPIMAGE, updated), APPIMAGE);
  assert.equal(settleMenuEntry(updated), 'restored');
  assert.equal(readFileSync(pc.entry, 'utf8'), pc.installed);
  assert.ok(!existsSync(pc.aside));
});

test('after the .deb is removed the AppImage puts its entry back; no other app does', () => {
  const pc = terminalInstall('removed');
  pc.install('0.3.38');
  settleMenuEntry(pc.deps);
  pc.remove();
  assert.equal(settleMenuEntry({ ...pc.deps, appImage: undefined }), null);
  assert.equal(settleMenuEntry({ ...pc.deps, appImage: '/home/herbert/Downloads/autark-linux-x64.AppImage' }), null, 'not the one the entry starts');
  assert.equal(settleMenuEntry(pc.deps), 'restored');
  assert.equal(readFileSync(pc.entry, 'utf8'), pc.installed);
});

test('a package that is only half there takes nothing over', () => {
  const pc = terminalInstall('half');
  pc.install('0.3.38', 'deinstall ok config-files');
  assert.equal(settleMenuEntry(pc.deps), null);
  pc.install('0.3.38', 'install ok half-configured');
  assert.equal(settleMenuEntry(pc.deps), null);
  pc.install('0.3.38');
  rmSync(path.join(pc.deps.root, 'usr'), { recursive: true });
  assert.equal(settleMenuEntry(pc.deps), null, 'no system menu entry: moving ours would leave none');
  assert.ok(existsSync(pc.entry));
});

test('an edited or own entry is never touched, and then the sign-in start stays too', () => {
  const edits: Array<[string, (text: string) => string]> = [
    ['flag', text => text.replace('%U', '--force-device-scale-factor=1.5 %U')],
    ['name', text => text.replace('Name=Autark', 'Name=My Autark')],
    ['added', text => `${text}Name[de]=Autark\n`],
    ['elsewhere', text => text.replace('Applications/Autark.AppImage', 'bin/Autark.AppImage')],
    ['own', () => '[Desktop Entry]\nType=Application\nName=Autark\nExec=/usr/local/bin/mine\n'],
  ];
  for (const [name, edit] of edits) {
    const pc = terminalInstall(`edited-${name}`);
    const text = edit(pc.installed);
    writeFileSync(pc.entry, text);
    pc.install('0.3.38');
    assert.equal(settleMenuEntry(pc.deps), null, name);
    assert.equal(readFileSync(pc.entry, 'utf8'), text, name);
    assert.ok(!existsSync(pc.aside), name);
    assert.equal(signInProgram(APPIMAGE, pc.deps), APPIMAGE, name);
  }
});

test('a file already waiting under the aside name is not overwritten', () => {
  const pc = terminalInstall('aside-taken');
  writeFileSync(pc.aside, 'something of the person’s');
  pc.install('0.3.38');
  assert.equal(settleMenuEntry(pc.deps), null);
  assert.equal(readFileSync(pc.aside, 'utf8'), 'something of the person’s');
  assert.ok(existsSync(pc.entry));
});

test('a linked entry is the person’s arrangement', { skip: process.platform === 'win32' && 'links need rights on Windows' }, () => {
  const pc = terminalInstall('link');
  const target = path.join(pc.deps.dataHome, 'mine.desktop');
  writeFileSync(target, pc.installed);
  rmSync(pc.entry);
  symlinkSync(target, pc.entry);
  pc.install('0.3.38');
  assert.equal(settleMenuEntry(pc.deps), null);
});

test('only Linux', () => {
  const pc = terminalInstall('windows');
  pc.install('0.3.38');
  assert.equal(settleMenuEntry({ ...pc.deps, platform: 'win32' }), null);
  assert.equal(signInProgram(APPIMAGE, { ...pc.deps, platform: 'darwin' }), APPIMAGE);
});

test('a .deb installed while the AppImage runs: its sign-in start moves to the package, an edited one stays', async () => {
  const configHome = path.join(tmp, 'config');
  const calls: string[] = [];
  const deps: LauncherDeps = {
    platform: 'linux', packaged: true, testMode: false, executable: '/opt/Autark/autark', name: 'Autark',
    getLoginItemSettings: () => ({ openAtLogin: false }), setLoginItemSettings: () => {},
    user: 'herbert', uid: 1000, home: HOME, configHome, dataDir: path.join(tmp, 'launcher-data'),
    run: async (command, args) => { calls.push([command, ...args].join(' ')); return { code: 0, stdout: '', stderr: '' }; },
  };
  const file = autostartFile(configHome, 'Autark');

  await followPackage(deps, APPIMAGE);
  assert.ok(!existsSync(file), '"Keep agents running" off: nothing is created');

  const edited = `${linuxAutostartEntry({ name: 'Autark', executable: APPIMAGE })}X-GNOME-Autostart-Delay=30\n`;
  write(file, edited);
  await followPackage(deps, APPIMAGE);
  assert.equal(readFileSync(file, 'utf8'), edited);
  assert.equal(calls.length, 0);

  await applyLauncher(true, { ...deps, executable: APPIMAGE });
  calls.length = 0;
  await followPackage({ ...deps, executable: APPIMAGE }, APPIMAGE);
  assert.equal(calls.length, 0, 'no package: nothing to follow');
  await followPackage(deps, APPIMAGE);
  assert.match(readFileSync(file, 'utf8'), /^Exec="\/opt\/Autark\/autark" --background$/m);
  assert.match(readFileSync(path.join(configHome, 'systemd', 'user', 'autark-launcher.service'), 'utf8'), /^ExecStart="\/opt\/Autark\/autark" --background --launcher$/m);
  assert.ok(calls.includes('systemctl --user daemon-reload'));
  calls.length = 0;
  await followPackage(deps, APPIMAGE);
  assert.equal(calls.length, 0, 'a second time: already the package');
});

const script = readFileSync(new URL('../../../../../scripts/install-linux.sh', import.meta.url), 'utf8').replace(/\r\n/g, '\n');

const unix = { skip: process.platform === 'win32' && 'needs bash' };
const shellFunction = (name: string) => new RegExp(`^${name}\\(\\) \\{.*\\n(?:[\\s\\S]*?\\n)?\\}\\n`, 'm').exec(script)?.[0] ?? assert.fail(`the installer has no ${name}()`);

test('installerEntry is what scripts/install-linux.sh writes', () => {
  const heredoc = /cat >"\$entry" <<EOF\n([\s\S]*?\n)EOF\n/.exec(script)?.[1];
  assert.ok(heredoc, 'the installer writes its entry from a here-document');
  const written = heredoc.replace('$(exec_quote "$app")', `"${APPIMAGE}"`).replace('$icon', `${HOME}/.local/share/icons/autark.png`);
  assert.equal(installerEntry(HOME, `${HOME}/.local/share`), written);
  assert.match(script, /local app=\$dir\/Autark\.AppImage/);
  assert.match(script, /local dir=\$HOME\/Applications/);
  assert.match(script, /local entry=\$data\/applications\/autark\.desktop/);
});

test('installerEntry quotes an unusual home folder as the script does', unix, () => {
  const quote = shellFunction('exec_quote');
  for (const home of ['/home/a b', '/home/50%', '/home/$x', '/home/q"uote', '/home/back`tick', '/home/back\\slash']) {
    const quoted = execFileSync('bash', ['-c', `${quote}exec_quote "$1"`, 'bash', `${home}/Applications/Autark.AppImage`], { encoding: 'utf8' });
    assert.ok(installerEntry(home, '/d').includes(`\nExec=${quoted} %U\n`), `${home}: ${quoted}`);
  }
});

test('the package’s menu entry names the window class the app really has', () => {
  const pkg = JSON.parse(readFileSync(new URL('../../../package.json', import.meta.url), 'utf8')) as { desktopName?: string };
  assert.equal(pkg.desktopName, 'autark.desktop'); // electron-builder writes StartupWMClass from it, and the file keeps this name
  assert.match(script, /^StartupWMClass=autark$/m);
});

test('scripts/install-linux.sh downloads the release files the app names', () => {
  assert.ok(script.includes(`\nrelease_url=${RELEASE_URL}/latest/download\n`));
  for (const deb of [true, false]) assert.ok(script.includes(`local asset=${downloadName('linux', 'x64', deb)}\n`), `deb: ${deb}`);
});

test('the installer takes the .deb on Debian and its relatives, the AppImage everywhere else', unix, () => {
  const release = path.join(tmp, 'os-release');
  const takesDeb = (env: Record<string, string> = {}) => execFileSync('bash', ['-c',
    `set -euo pipefail\nhas_command() { [ "$1" != "\${MISSING:-}" ]; }\n${shellFunction('use_deb')}if use_deb; then echo deb; else echo appimage; fi`,
  ], { encoding: 'utf8', env: { ...process.env, AUTARK_FORMAT: '', AUTARK_OS_RELEASE: release, ...env } }).trim();

  const systems: Array<['deb' | 'appimage', string]> = [
    ['deb', 'ID=debian'],
    ['deb', 'ID=ubuntu\nID_LIKE=debian'],
    ['deb', "ID='ubuntu'"],
    ['deb', 'ID=linuxmint\nID_LIKE="ubuntu debian"'],
    ['deb', 'ID=pop\nID_LIKE="ubuntu debian"'],
    ['deb', 'ID=zorin\nID_LIKE="ubuntu debian"'],
    ['deb', 'ID=elementary\nID_LIKE=ubuntu'],
    ['deb', 'ID=kali\nID_LIKE=debian'],
    ['deb', 'ID=raspbian\nID_LIKE=debian'],
    ['appimage', 'ID=fedora'],
    ['appimage', 'ID=arch'],
    ['appimage', 'ID="rhel"\nID_LIKE="fedora"'],
    ['appimage', 'ID="opensuse-tumbleweed"\nID_LIKE="opensuse suse"'],
    ['appimage', 'ID=other\nID_LIKE="notdebian ubuntuish"'],
  ];
  for (const [format, text] of systems) {
    writeFileSync(release, `${text}\n`);
    assert.equal(takesDeb(), format, text);
  }
  writeFileSync(release, 'ID=ubuntu\n');
  assert.equal(takesDeb({ AUTARK_FORMAT: 'appimage' }), 'appimage', 'asked for');
  assert.equal(takesDeb({ MISSING: 'apt-get' }), 'appimage', 'no apt');
  assert.equal(takesDeb({ MISSING: 'dpkg' }), 'appimage', 'no dpkg');
  assert.equal(takesDeb({ AUTARK_OS_RELEASE: path.join(tmp, 'no-such-file') }), 'appimage', 'no os-release');
});

for (const route of ['deb', 'appimage']) {
  test(`a bad ${route} checksum stops the installer before any package manager call`, unix, () => {
    const dir = mkdtempSync(path.join(tmp, 'checksum-'));
    const result = spawnSync('bash', ['-c', `set -euo pipefail
      ${shellFunction('download_verified')}
      ${shellFunction('install_missing')}
      ${shellFunction('install_' + route)}
      say() { :; }
      die() { echo "$*" >&2; exit 1; }
      has_command() { return 0; }
      missing_parts() { echo nss; }
      id() { echo 1000; }
      sudo() { echo "unexpected sudo $*" >&2; exit 99; }
      apt-get() { echo "unexpected apt-get $*" >&2; exit 99; }
      say_if_dpkg_busy() { :; }
      mkdir() { :; }
      chmod() { :; }
      mktemp() { echo "$HOME"; }
      rm() { :; }
      fetch() { printf '%064d  %s\\n' 0 "$asset" >"$2"; }
      sha256sum() { printf '%064d  %s\\n' 1 "$1"; }
      install_${route}
    `], { encoding: 'utf8', env: { HOME: dir, release_url: 'mock', AUTARK_NO_START: '1' } });
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /does not match its published checksum/);
  });
}

test('the installer waits for a running install instead of failing, and says so', { skip: process.platform !== 'linux' && 'needs /proc/locks' }, () => {
  const installs = script.match(/^ *("\$\{sudo\[@\]\}"|sudo) apt-get .*\binstall\b.*$/gm) ?? [];
  assert.equal(installs.length, 2);
  for (const line of installs) assert.match(line, /-o DPkg::Lock::Timeout=300 /);

  const lock = path.join(tmp, 'lock-frontend');
  writeFileSync(lock, '');
  const check = ['bash', '-c', `set -euo pipefail\nsay() { echo "$*"; }\n${shellFunction('say_if_dpkg_busy')}say_if_dpkg_busy "$1"\necho END`, 'bash', lock];
  const run = ([command, ...args]: string[]) => execFileSync(command!, args, { encoding: 'utf8' });
  assert.equal(run(check), 'END\n', 'free: not a word');
  // flock(1) holds the lock while the check runs: /proc/locks lists only locks whose taker still lives.
  assert.match(run(['flock', lock, ...check]), /Waiting up to 5 minutes for it …\nEND\n$/);
});
