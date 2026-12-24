// "Keep agents running" (B-044, preferences.openAtLogin), the OS side – replaces "Open at login", no
// polling and no periodic starts:
//  * Windows: ONE per-user Task Scheduler task – sign-in, a crash or hang of the app, the next due work
//    after a deliberate quit (launcher-windows.ts);
//  * macOS: the login item plus a LaunchAgent (KeepAlive {SuccessfulExit: false}: started at sign-in,
//    restarted when it exits with an error); Linux: an XDG autostart entry plus a systemd --user service
//    (Restart=on-failure) and a timer that starts it once after sign-in. Both start `--background --launcher`;
//    a PC with no screen at all gets Xvfb from the service first (HEADLESS_DISPLAY, gap b5 G2)
//    (launcher.ts decides at once).
// 12.1.3 (23.12.2026): with it off, "Wake while closed" alone (mode 'wake') registers the task, the LaunchAgent, or the units –
// never a login item or autostart entry, which would open the app at every sign-in.
// Only in packaged builds outside test mode (it would register electron.exe); turning both off
// removes all of it; an unchanged registration is not written again. Never throws (logged). B-072: another company
// registers its own task, LaunchAgent, units and autostart entry ("<name> <id>", with --company=<id>); the login
// item stays the first company's. Linux (3.1.102): an AppImage whose .deb has taken over registers the package.
// Owns: applying the two switches, the macOS/Linux unit texts and the login item. Never: decides a launch
// (launcher.ts) or imports electron at runtime (types only).

import { execFile } from '../host/child-process.ts';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { App } from 'electron';
import { companyArgs } from './companies.ts';
import { BACKGROUND_FLAG, SIGN_IN_FLAG, type LaunchMode } from './launcher.ts';
import { linuxPackageDeps, signInProgram } from './linux-package.ts';
import { launcherArgs, windowsTask, type RunCommand, type WindowsTaskDeps } from './launcher-windows.ts';

export const MAC_LABEL = 'com.teydralab.workforce.launcher';
/** The LaunchAgent's label (another company: with its id). */
export const macLabel = (company?: string | null) => (company ? `${MAC_LABEL}.${company}` : MAC_LABEL);

export interface LauncherDeps extends WindowsTaskDeps {
  getLoginItemSettings(): { openAtLogin: boolean };
  setLoginItemSettings(settings: { openAtLogin: boolean }): void;
  executable: string; // the binary to start (an AppImage: APPIMAGE or the .deb that took over; else process.execPath)
  user: string; // Windows: DOMAIN\user; elsewhere the user name
  uid: number; // macOS launchctl domain
  job?: string | undefined; // macOS: the launchd job this process runs as (XPC_SERVICE_NAME)
  home: string;
  configHome: string; // $XDG_CONFIG_HOME or ~/.config
}

const xml = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
const slug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'workforce';

/** The LaunchAgent: started at sign-in (KeepAlive implies RunAtLoad) and restarted after a failed exit. */
export function macLaunchAgent(input: { executable: string; company?: string | null }): string {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    '<dict>',
    `  <key>Label</key><string>${macLabel(input.company)}</string>`,
    '  <key>ProgramArguments</key>',
    `  <array>${[input.executable, ...launcherArgs(input.company)].map(arg => `<string>${xml(arg)}</string>`).join('')}</array>`,
    '  <key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>',
    '  <key>ThrottleInterval</key><integer>30</integer>',
    '  <key>LimitLoadToSessionType</key><string>Aqua</string>',
    '  <key>ProcessType</key><string>Interactive</string>',
    '</dict>',
    '</plist>',
    '',
  ].join('\n');
}

/** systemd `ExecStart` quoting: double quotes, escaped \ " and %. */
function quoteUnit(value: string): string {
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/%/g, '%%')}"`;
}

/**
 * Gap b5 G2 (20.12.2026; owner: computer use on a PC "ohne Bildschirm"): a PC with no screen at all – no DISPLAY,
 * no WAYLAND_DISPLAY, no X server or Wayland socket of anyone (a server, monitors unplugged before boot, a lingering
 * user session) – gets a virtual one: Xvfb (the package recommends xvfb) on the first free display from :99, 1920x1080,
 * no TCP, so the app and computer.* run there. A real screen is never covered; without Xvfb it starts as before.
 * Xvfb lives in the service's cgroup and ends with it. POSIX sh; `$1` is the app (systemd: `$` and `%` doubled).
 */
const NO_SCREEN = '[ -z "$DISPLAY" ] && [ -z "$WAYLAND_DISPLAY" ] && ! ls /tmp/.X11-unix/X* "${XDG_RUNTIME_DIR:-/nonexistent}"/wayland-* >/dev/null 2>&1';
export const HEADLESS_DISPLAY = [
  // A sign-in start (our XDG autostart entry, `$a`, exists) means a graphical login is expected: give it up to 90 s to bring its screen
  // before deciding, so Xvfb is not chosen (and kept for the whole run) just because the service came up ahead of the desktop.
  `i=0; while [ -e "$a" ] && [ $i -lt 90 ] && ${NO_SCREEN}; do sleep 1; i=$((i+1)); done;`,
  `if ${NO_SCREEN} && command -v Xvfb >/dev/null 2>&1; then`,
  'n=99; while [ -e /tmp/.X$n-lock ]; do n=$((n+1)); done;',
  'Xvfb :$n -screen 0 1920x1080x24 -nolisten tcp >/dev/null 2>&1 & export DISPLAY=:$n;',
  'i=0; while [ ! -e /tmp/.X11-unix/X$n ] && [ $i -lt 50 ]; do sleep 0.1; i=$((i+1)); done;',
  'fi; exec "$@"',
].join(' ');

export function linuxUnits(input: { name: string; executable: string; company?: string | null }): { service: string; timer: string; serviceName: string; timerName: string } {
  const base = `${slug(input.name)}-launcher`;
  const name = input.name.replace(/[\r\n]/g, ' ');
  const script = `a="\${XDG_CONFIG_HOME:-$HOME/.config}/autostart/${slug(input.name)}.desktop"; ${HEADLESS_DISPLAY}`.replace(/\$/g, '$$$$').replace(/%/g, '%%');
  return {
    serviceName: `${base}.service`,
    timerName: `${base}.timer`,
    service: ['[Unit]', `Description=${name}: keep agents running`, '', '[Service]', 'Type=simple',
      `ExecStart=/bin/sh -c '${script}' sh ${quoteUnit(input.executable)} ${launcherArgs(input.company).join(' ')}`, 'Restart=on-failure', 'RestartSec=30', ''].join('\n'),
    timer: ['[Unit]', `Description=${name}: start after sign-in`, '', '[Timer]', 'OnStartupSec=2min',
      `Unit=${base}.service`, '', '[Install]', 'WantedBy=timers.target', ''].join('\n'),
  };
}

/** Desktop Entry `Exec` quoting (spec: quote, escape " ` $ \). */
function quoteExec(value: string): string {
  return `"${value.replace(/(["`$\\])/g, '\\$1')}"`;
}

export function linuxAutostartEntry(input: { name: string; executable: string; company?: string | null }): string {
  const name = input.name.replace(/[\r\n]/g, ' ');
  const args = [BACKGROUND_FLAG, SIGN_IN_FLAG, ...companyArgs(input.company)].join(' ');
  return ['[Desktop Entry]', 'Type=Application', `Name=${name}`, `Exec=${quoteExec(input.executable)} ${args}`, 'Terminal=false', 'X-GNOME-Autostart-enabled=true', ''].join('\n');
}

export function autostartFile(configHome: string, name: string): string {
  return path.join(configHome, 'autostart', `${slug(name)}.desktop`);
}

async function readText(file: string): Promise<string | undefined> {
  try { return await readFile(file, 'utf8'); } catch { return undefined; }
}

/** Writes `text` unless the file already holds it; true when it changed. */
async function ensureFile(file: string, text: string): Promise<boolean> {
  if (await readText(file) === text) return false;
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, text, { mode: 0o644 });
  return true;
}

async function macAgent(enabled: boolean, deps: LauncherDeps): Promise<void> {
  const label = macLabel(deps.company);
  const file = path.join(deps.home, 'Library', 'LaunchAgents', `${label}.plist`);
  const domain = `gui/${deps.uid}`;
  const own = deps.job === label; // the agent started this app: ending the job would end the app – launchd reads the change at the next sign-in
  if (!enabled) {
    if (await readText(file) === undefined) return;
    if (!own) await deps.run('launchctl', ['bootout', `${domain}/${label}`]);
    await rm(file, { force: true });
    return;
  }
  if (!await ensureFile(file, macLaunchAgent({ executable: deps.executable, company: deps.company })) || own) return;
  await deps.run('launchctl', ['bootout', `${domain}/${label}`]); // an older definition (fails when none is loaded)
  const result = await deps.run('launchctl', ['bootstrap', domain, file]);
  if (result.code !== 0) deps.log?.(`launch agent not loaded: ${result.stderr.trim()}`);
}

async function linuxTimer(enabled: boolean, deps: LauncherDeps): Promise<void> {
  const units = linuxUnits(deps);
  const dir = path.join(deps.configHome, 'systemd', 'user');
  if (!enabled) {
    if (await readText(path.join(dir, units.timerName)) === undefined) return;
    await deps.run('systemctl', ['--user', 'disable', '--now', units.timerName]);
    await rm(path.join(dir, units.timerName), { force: true });
    await rm(path.join(dir, units.serviceName), { force: true });
    await deps.run('systemctl', ['--user', 'daemon-reload']);
    return;
  }
  const changed = [await ensureFile(path.join(dir, units.serviceName), units.service), await ensureFile(path.join(dir, units.timerName), units.timer)].some(Boolean);
  if (!changed) return;
  const reload = await deps.run('systemctl', ['--user', 'daemon-reload']);
  if (reload.code !== 0) { deps.log?.('no systemd user session: the app starts at sign-in only'); return; }
  const result = await deps.run('systemctl', ['--user', 'enable', '--now', units.timerName]);
  if (result.code !== 0) deps.log?.(`launcher timer not enabled: ${result.stderr.trim()}`);
}

async function loginItem(enabled: boolean, deps: LauncherDeps): Promise<void> {
  if (deps.platform === 'linux') {
    const file = autostartFile(deps.configHome, deps.name);
    if (enabled) await ensureFile(file, linuxAutostartEntry(deps));
    else await rm(file, { force: true });
    return;
  }
  if (deps.company) return; // the login item (no arguments) is the first company's
  // macOS login items cannot carry arguments; a sign-in start there opens the window.
  if (deps.getLoginItemSettings().openAtLogin !== enabled) deps.setLoginItemSettings({ openAtLogin: enabled });
}

/** Applies the two switches (launcher.ts launchMode); idempotent and never throws (each part is logged on its own). */
export async function applyLauncher(mode: LaunchMode, deps: LauncherDeps): Promise<void> {
  if (!deps.packaged || deps.testMode) return;
  const signIn = mode === 'login', launcher = mode !== 'off';
  const parts: Array<[string, () => Promise<void>]> = [];
  if (deps.platform === 'win32') parts.push(['task', () => windowsTask(mode, deps)]); // its sign-in trigger is the login item
  else if (deps.platform === 'darwin') parts.push(['login item', () => loginItem(signIn, deps)], ['launch agent', () => macAgent(launcher, deps)]);
  else if (deps.platform === 'linux') parts.push(['login item', () => loginItem(signIn, deps)], ['timer', () => linuxTimer(launcher, deps)]);
  for (const [part, apply] of parts) {
    try { await apply(); } catch (error) { deps.log?.(`launcher ${part} not updated: ${(error as Error)?.message ?? 'error'}`); }
  }
}

/** A .deb installed while the AppImage runs: the sign-in start moves to the package now, not only at the next start. Only an entry (for "Wake while closed" alone: a service) still exactly as written for the AppImage. */
export async function followPackage(deps: LauncherDeps, appImage: string): Promise<void> {
  if (deps.platform !== 'linux' || deps.executable === appImage) return;
  const old = { name: deps.name, executable: appImage, company: deps.company };
  const entry = await readText(autostartFile(deps.configHome, deps.name)), units = linuxUnits(old);
  if (entry === linuxAutostartEntry(old)) await applyLauncher('login', deps);
  else if (entry === undefined && await readText(path.join(deps.configHome, 'systemd', 'user', units.serviceName)) === units.service) await applyLauncher('wake', deps);
}

/** Runs a command without a window or shell (15 s limit unless given); never rejects. */
export const runCommand: RunCommand = (command, args, timeoutMs = 15_000) => new Promise((resolve) => {
  execFile(command, args, { windowsHide: true, timeout: timeoutMs, encoding: 'utf8' }, (error, stdout, stderr) => {
    const code = error ? (typeof (error as { code?: unknown }).code === 'number' ? (error as { code: number }).code : 1) : 0;
    resolve({ code, stdout: String(stdout ?? ''), stderr: String(stderr ?? '') });
  });
});

/** Deps from Electron's app object and the process. */
export function launcherDeps(app: App, input: { platform: string; testMode: boolean; name: string; company?: string | null; dataDir: string; wake?(): boolean; log?(line: string): void }): LauncherDeps {
  const info = os.userInfo();
  const user = input.platform === 'win32' && process.env.USERNAME ? `${process.env.USERDOMAIN ? `${process.env.USERDOMAIN}\\` : ''}${process.env.USERNAME}` : info.username;
  return {
    platform: input.platform,
    packaged: app.isPackaged,
    testMode: input.testMode,
    getLoginItemSettings: () => app.getLoginItemSettings(),
    setLoginItemSettings: (settings) => app.setLoginItemSettings(settings),
    get executable() { // asked each time: the .deb can be installed while this app runs
      const appImage = process.env.APPIMAGE;
      return appImage ? signInProgram(appImage, linuxPackageDeps(app.getVersion())) : process.execPath;
    },
    name: input.company ? `${input.name} ${input.company}` : input.name, // B-072: a task, unit and entry of its own
    company: input.company ?? null,
    user,
    get wake() { return input.wake?.() === true; }, // asked each time: the setting can change while the app runs
    uid: info.uid,
    job: process.env.XPC_SERVICE_NAME,
    home: os.homedir(),
    configHome: process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'),
    dataDir: input.dataDir,
    run: runCommand,
    log: input.log,
  };
}
