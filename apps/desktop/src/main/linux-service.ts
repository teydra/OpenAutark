// Linux: this app as a systemd service (launcher-tasks.ts linuxUnits starts it as one). When a service's main process ends,
// systemd ends everything else in it – also a detached child. So whatever has to outlive this app, the wake helper
// (sleeper.ts) and the start after a quit (app-relaunch.ts), runs as a service of its own. 24.12.2026: a virtual screen (Xvfb, e.g. of a
// person's own xvfb-run) may end with the app. The service it is in is no sure sign: Electron moves its own process into a scope at its
// start, newer ones the processes below it as well. 25.12.2026: one of ours (host/linux-screen.ts) ends too, but each start gets a new one.
// The unit file on the PC is an older version's until the new one has run once: its Xvfb has no mark yet (adoptScreen).
// 27.12.2026: that scope is a unit of systemd's too. When the system killed one program in it for memory, systemd ended the whole scope, so
// Autark with every agent's work, and the SIGTERM it sends reads like the person's quit. What systemd does with it: launcher-tasks.ts linuxScope.
// Owns: whether this process is in a service, its scope's name, whether systemd ends it, the start outside a service, whether its screen is ours or may go, and the move to a person's.
// Never: decides what is started.

import { readdirSync, readFileSync } from 'node:fs';
import { spawnSync } from '../host/child-process.ts';

/** Runs a program outside the systemd service this app runs as; false: there is none, or it could not. */
export type ServiceRun = (exe: string, args: readonly string[], set?: Readonly<Record<string, string>>) => boolean;
/** What the app needs from its environment when such a service starts it (named one by one: a command line is readable by others). */
const SERVICE_ENV = ['PATH', 'LANG', 'DISPLAY', 'AUTARK_SCREEN', 'WAYLAND_DISPLAY', 'XAUTHORITY', 'DBUS_SESSION_BUS_ADDRESS', 'XDG_RUNTIME_DIR', 'XDG_CURRENT_DESKTOP', 'XDG_SESSION_TYPE', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'APPIMAGE'];

/** systemd-run's arguments: a service whose end leaves what it started alone (KillMode=process); `set`: further variables.
 *  systemd reads `$` in a service's arguments (not in its program) as a variable, `$$` is the sign itself. */
export function serviceArgs(exe: string, args: readonly string[], env: NodeJS.ProcessEnv, set: Readonly<Record<string, string>> = {}): string[] {
  const passed = [...Object.entries(set), ...SERVICE_ENV.map((name) => [name, env[name]] as const)].filter(([, value]) => value);
  return ['--user', '--quiet', '--collect', '--property=KillMode=process', ...passed.map(([name, value]) => `--setenv=${name}=${value}`), '--', exe, ...args.map((arg) => arg.replace(/\$/g, '$$$$'))];
}

/** Whether a process's cgroup (Linux: /proc/self/cgroup, v2) is a systemd service of its own. */
export const isServiceCgroup = (cgroup: string): boolean => /^0::.*\/(?!user@)[^/]+\.service$/m.test(cgroup);

const readText = (file: string) => readFileSync(file, 'utf8');

/** The unit of the user's own systemd this app is in (its scope or a service); undefined: none. */
function ownUnit(read: (file: string) => string): string | undefined {
  try { return /^0::\/(?:.*\/)?user@\d+\.service\/(?:.*\/)?([^/\n]+\.(?:scope|service))$/m.exec(read('/proc/self/cgroup'))?.[1]; } catch { return undefined; }
}

/** What the scopes this app gets at each start have in common: `app-<name>-` of `app-<name>-<pid>.scope`; undefined: it is in none of its own. */
export function ownScope(read: (file: string) => string = readText, pid: number = process.pid): string | undefined {
  const [, name, of] = /^(app-.+-)(\d+)\.scope$/.exec(ownUnit(read) ?? '') ?? [];
  return Number(of) === pid ? name : undefined;
}

const showUnit = (unit: string): string => spawnSync('systemctl', ['--user', 'show', '--property=ActiveState', '--property=Result', '--', unit], { encoding: 'utf8', timeout: 3000 }).stdout ?? '';

/** The unit this app is in and why, while systemd ends it (a sign-out, a stop, its answer to a memory kill); undefined: it does not. */
export function systemdEnds(platform: string = process.platform, read: (file: string) => string = readText, show: (unit: string) => string = showUnit): string | undefined {
  const unit = platform === 'linux' ? ownUnit(read) : undefined;
  if (!unit) return undefined;
  const state = show(unit);
  return /^ActiveState=deactivating$/m.test(state) ? `${unit} (${/^Result=(\S+)$/m.exec(state)?.[1] ?? 'no result'})` : undefined;
}

export const inServiceOfItsOwn: ServiceRun = (exe, args, set) => {
  if (process.platform !== 'linux') return false;
  try { if (!isServiceCgroup(readText('/proc/self/cgroup'))) return false; } catch { return false; }
  return spawnSync('systemd-run', serviceArgs(exe, args, process.env, set), { stdio: 'ignore', timeout: 5000 }).status === 0;
};

/** Marks the screen an older version's launcher service made (until 0.3.76-beta.9 it set only DISPLAY) as ours, so that whatever this app
 *  starts gets a new one. That service's Xvfb is a child of the shell whose place this app took; a person's xvfb-run starts both, the
 *  Xvfb and the app, and stays unmarked. Before anything else starts (index.ts). */
export function adoptScreen(env: NodeJS.ProcessEnv = process.env, pid: number = process.pid, read: (file: string) => string = readText, platform: string = process.platform): void {
  const screen = platform === 'linux' && !env.AUTARK_SCREEN && /^:(\d+)$/.exec(env.DISPLAY ?? '')?.[1];
  if (!screen) return;
  try {
    const [, name, parent] = /^\d+ \((.*)\) \S (\d+) /s.exec(read(`/proc/${read(`/tmp/.X${screen}-lock`).trim()}/stat`)) ?? [];
    if (name === 'Xvfb' && Number(parent) === pid) env.AUTARK_SCREEN = env.DISPLAY;
  } catch { /* no lock file, or its server has ended: nothing to mark */ }
}

/** Whether this app shows itself on a virtual screen of ours (host/linux-screen.ts), where no person sees it. */
export const onOwnScreen = (env: NodeJS.ProcessEnv = process.env): boolean => !!env.AUTARK_SCREEN && env.DISPLAY === env.AUTARK_SCREEN;

/** What names a desktop to a program. */
const DESKTOP_ENV = ['DISPLAY', 'WAYLAND_DISPLAY', 'XAUTHORITY', 'DBUS_SESSION_BUS_ADDRESS', 'XDG_CURRENT_DESKTOP', 'XDG_SESSION_TYPE'];

/** The desktop this start was made on, for the app it may find already running (index.ts); none: no screen, or one of ours. */
export function screenOfStart(env: NodeJS.ProcessEnv = process.env, platform: string = process.platform): Record<string, string> | null {
  if (platform !== 'linux' || !(env.DISPLAY || env.WAYLAND_DISPLAY) || onOwnScreen(env)) return null;
  return Object.fromEntries(DESKTOP_ENV.flatMap((name) => (env[name] ? [[name, env[name]]] : [])));
}

/** N of an X screen of this PC (`:N`, `:N.0`). */
const screenNumber = (display: string): string | undefined => /^:(\d+)/.exec(display)?.[1];

/** The program behind an X screen of this PC (`:N`), '' when no lock file names it (a server that chose its number itself, -displayfd,
 *  writes none); null: a screen outside this PC, such as that of an `ssh -X` session. */
function screenServer(display: string, read: (file: string) => string): string | null {
  const screen = screenNumber(display);
  if (!screen) return null;
  try { return read(`/proc/${read(`/tmp/.X${screen}-lock`).trim()}/comm`).trim(); } catch { return ''; }
}

/** A company came up on a virtual screen of ours before its person signed in (e.g. after an ssh login): there they would never see its
 *  window. True: the start that found it came from a desktop (`screen`: its screenOfStart), and what this app starts from now on, its
 *  own successor first of all, goes there. A screen that ends with that start's terminal or its xvfb-run is no desktop: the company
 *  would end with it and stay closed. xvfb-run is known by the key file it makes (Debian /tmp/xvfb-run.x/Xauthority, Red Hat
 *  …/Xauthority.x): Red Hat's `-d` leaves no lock file, and in a Wayland desktop's terminal WAYLAND_DISPLAY is set as well. */
export function takeScreen(screen: unknown, env: NodeJS.ProcessEnv = process.env, read: (file: string) => string = readText): boolean {
  if (!onOwnScreen(env) || !screen || typeof screen !== 'object') return false;
  const named = screen as Record<string, unknown>;
  const [display, wayland, key] = [named.DISPLAY, named.WAYLAND_DISPLAY, named.XAUTHORITY].map((value) => (typeof value === 'string' ? value : ''));
  if (/\/xvfb-run\.[^/]+\/Xauthority/.test(key)) return false;
  if (!wayland && (!display || screenNumber(display) === screenNumber(env.DISPLAY ?? '') || [null, 'Xvfb'].includes(screenServer(display, read)))) return false;
  for (const name of DESKTOP_ENV) {
    const value = named[name];
    if (value && typeof value === 'string') env[name] = value; else if (name !== 'DBUS_SESSION_BUS_ADDRESS') delete env[name];
  }
  delete env.AUTARK_SCREEN;
  return true;
}

/** Whether the X screen this app shows itself on may be gone after the app, with none in its place: a virtual one (Xvfb) that is not
 *  `ours` (AUTARK_SCREEN), or one outside this PC, such as that of an `ssh -X` session. In doubt yes: a wrong yes only costs the rest, a wrong no a company that cannot come back. */
export function onPassingScreen(platform: string = process.platform, display: string | undefined = process.env.DISPLAY, read: (file: string) => string = readText, list: (dir: string) => string[] = readdirSync, ours: string | undefined = process.env.AUTARK_SCREEN): boolean {
  if (platform !== 'linux' || !display || display === ours) return false;
  const own = screenServer(display, read);
  if (own !== '') return own === null || own === 'Xvfb';
  const server = (pid: string) => { try { return read(`/proc/${pid}/comm`).trim(); } catch { return ''; } };
  try { return list('/proc').some((name) => /^\d+$/.test(name) && server(name) === 'Xvfb'); } catch { return false; }
}
