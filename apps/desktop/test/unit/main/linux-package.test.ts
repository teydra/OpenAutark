// A .deb installed over the terminal install: the installer's menu entry stops hiding the package's, only a file that is
// exactly the installer's is moved (and can come back), and the sign-in start follows the package.
// Owns: these assertions. Never: Electron, network, the host package database or a real install.

import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { applyLauncher, autostartFile, followPackage, linuxAutostartEntry, type LauncherDeps } from '../../../src/main/launcher-tasks.ts';
import { ASIDE_SUFFIX, installerEntry, settleMenuEntry, signInProgram, type LinuxPackageDeps } from '../../../src/main/linux-package.ts';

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

  await applyLauncher('login', { ...deps, executable: APPIMAGE });
  calls.length = 0;
  await followPackage({ ...deps, executable: APPIMAGE }, APPIMAGE);
  assert.equal(calls.length, 0, 'no package: nothing to follow');
  await followPackage(deps, APPIMAGE);
  assert.match(readFileSync(file, 'utf8'), /^Exec="\/opt\/Autark\/autark" --background --sign-in$/m);
  assert.match(readFileSync(path.join(configHome, 'systemd', 'user', 'autark-launcher.service'), 'utf8'), /^ExecStart=\/bin\/sh -c .* sh "\/opt\/Autark\/autark" --background --launcher$/m);
  assert.ok(calls.includes('systemctl --user daemon-reload'));
  calls.length = 0;
  await followPackage(deps, APPIMAGE);
  assert.equal(calls.length, 0, 'a second time: already the package');

  await applyLauncher('wake', { ...deps, executable: APPIMAGE }); // 12.1.3: "Wake while closed" alone – units, no entry
  await followPackage(deps, APPIMAGE);
  assert.match(readFileSync(path.join(configHome, 'systemd', 'user', 'autark-launcher.service'), 'utf8'), /sh "\/opt\/Autark\/autark" --background --launcher$/m);
  assert.ok(!existsSync(file), 'and still no autostart entry');

  const unit = path.join(configHome, 'systemd', 'user', 'autark-launcher.service');
  const follows = async (edit: (text: string) => string) => {
    await applyLauncher('wake', { ...deps, executable: APPIMAGE });
    const text = edit(readFileSync(unit, 'utf8'));
    writeFileSync(unit, text);
    await followPackage(deps, APPIMAGE);
    return readFileSync(unit, 'utf8') !== text;
  };
  assert.equal(await follows((text) => text.replace(/-c '.*'/, () => '-c \'exec "$$@"\'')), true, 'written by an earlier version: only the sh text before the app is another one');
  assert.equal(await follows((text) => text.replace('--launcher', '--launcher --force-device-scale-factor=1.5')), false, 'an edited one stays');
});

const script = readFileSync(new URL('../../../../../scripts/install-linux.sh', import.meta.url), 'utf8').replace(/\r\n/g, '\n');

test('scripts/install-linux.sh loads each file through the website link that leads to it, and its checksum from the same site', async () => {
  const { fileRoutes }: { fileRoutes(): { from: string; to: string }[] } = await import(new URL('../../../../website/src/file-links.mjs', import.meta.url).href);
  const to = new Map(fileRoutes().map((route) => [`https://openautark.com${route.from}`, route.to]));
  for (const name of ['install_deb', 'install_appimage']) {
    const body = new RegExp(`^${name}\\(\\) \\{\\n[\\s\\S]*?\\n\\}\\n`, 'm').exec(script)?.[0] ?? assert.fail(`the installer has no ${name}()`);
    const base = /^ {2}local base=(\S+)$/m.exec(body)?.[1], asset = /^ {2}local asset=(\S+)$/m.exec(body)?.[1];
    const [file, sums, ...more] = [...body.matchAll(/^ {2}fetch "\$base\/([a-z-]+)"/gm)].map((found) => to.get(`${base}/${found[1]}`));
    assert.match(file ?? '', new RegExp(`^https://github\\.com/teydra/OpenAutark/releases/download/v[\\d.]+/${asset}$`), name);
    assert.match(sums ?? '', /SHA256SUMS\.txt$/, name);
    assert.deepEqual(more, [], name);
    assert.doesNotMatch(body, /releases\/latest/, name);
  }
});

test('scripts/install-linux.sh keeps a newer installed package, and installs over any other', { skip: !existsSync('/usr/bin/dpkg') && 'needs dpkg' }, () => {
  const functions = script.replace(/\nmain "\$@"\n$/, '\n');
  assert.notEqual(functions, script, 'the last line starts the install; without it only the functions are there');
  const dir = path.join(tmp, 'script');
  const built = path.join(dir, 'built'), offered = path.join(dir, 'offered.deb'), admin = path.join(dir, 'dpkg');
  const control = (version: string) => `Package: autark\nVersion: ${version}\nArchitecture: amd64\nMaintainer: Test <test@example.com>\nDescription: test\n`;
  write(path.join(built, 'DEBIAN', 'control'), control('0.3.75'));
  execFileSync('dpkg-deb', ['--root-owner-group', '--build', built, offered], { stdio: 'pipe' });
  mkdirSync(path.join(admin, 'info'), { recursive: true });
  mkdirSync(path.join(admin, 'updates'));
  // The package, its record and the comparison are dpkg's own; only the download and sudo are stand-ins.
  const standIns = 'fetch() { case $1 in */checksums) printf \'%s  autark-linux-x64.deb\\n\' "$(sha256sum <"$OFFERED" | cut -d" " -f1)" >"$2" ;; *) cp "$OFFERED" "$2" ;; esac; }\nsudo() { echo "SUDO $*"; }\n';
  const run = (version: string | null, status = 'install ok installed') => {
    writeFileSync(path.join(admin, 'status'), version ? control(version).replace('\n', `\nStatus: ${status}\n`) : '');
    return execFileSync('bash', ['-c', `${functions}${standIns}install_deb`], { encoding: 'utf8', env: { ...process.env, HOME: dir, AUTARK_NO_START: '1', OFFERED: offered, DPKG_ADMINDIR: admin } });
  };
  for (const [version, name] of [['0.3.76~beta.8', '0.3.76-beta.8'], ['0.3.76', '0.3.76'], ['0.3.100', '0.3.100']] as const) {
    const out = run(version);
    assert.ok(out.includes(`Autark ${name} is already installed.`), out);
    assert.doesNotMatch(out, /^SUDO/m, `${version}: asks for no password and changes nothing`);
  }
  for (const [version, status] of [[null], ['0.3.75'], ['0.3.74'], ['0.3.75~beta.2'], ['0.3.76~beta.8', 'deinstall ok config-files']] as const) {
    const out = run(version, status);
    assert.match(out, /^SUDO apt-get install -y \S+\/autark-linux-x64\.deb$/m, `${version} ${status ?? ''}`);
    assert.doesNotMatch(out, /already installed/, `${version} ${status ?? ''}`);
  }
});
test('installerEntry is what scripts/install-linux.sh writes', () => {
  const heredoc = /cat >"\$entry" <<EOF\n([\s\S]*?\n)EOF\n/.exec(script)?.[1];
  assert.ok(heredoc, 'the installer writes its entry from a here-document');
  const written = heredoc.replace('$(exec_quote "$app")', `"${APPIMAGE}"`).replace('$icon', `${HOME}/.local/share/icons/autark.png`);
  assert.equal(installerEntry(HOME, `${HOME}/.local/share`), written);
  assert.match(script, /local app=\$dir\/Autark\.AppImage/);
  assert.match(script, /local dir=\$HOME\/Applications/);
  assert.match(script, /local entry=\$data\/applications\/autark\.desktop/);
});

test('installerEntry quotes an unusual home folder as the script does', { skip: process.platform === 'win32' && 'needs bash' }, () => {
  const quote = /^exec_quote\(\) \{\n[\s\S]*?\n\}\n/m.exec(script)?.[0];
  assert.ok(quote);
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
