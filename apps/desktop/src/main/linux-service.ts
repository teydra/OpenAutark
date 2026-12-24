// Linux: this app as a systemd service (launcher-tasks.ts linuxUnits starts it as one). When a service's main process ends,
// systemd ends everything else in it – also a detached child. So whatever has to outlive this app, the wake helper
// (sleeper.ts) and the start after a quit (app-relaunch.ts), runs as a service of its own. 24.12.2026: the virtual screen of a
// PC without one (launcher-tasks.ts HEADLESS_DISPLAY) belongs to that service too and is gone with the app. That is read from
// the screen's own server: Electron asks systemd at its start to move the app's process, and only that, into a scope of its own.
// Owns: whether this process is in a service, the start outside it, and whose the screen is. Never: decides what is started.

import { readFileSync } from 'node:fs';
import { spawnSync } from '../host/child-process.ts';

/** Runs a program outside the systemd service this app runs as; false: there is none, or it could not. */
export type ServiceRun = (exe: string, args: readonly string[], set?: Readonly<Record<string, string>>) => boolean;
/** What the app needs from its environment when such a service starts it (named one by one: a command line is readable by others). */
const SERVICE_ENV = ['PATH', 'LANG', 'DISPLAY', 'WAYLAND_DISPLAY', 'XAUTHORITY', 'DBUS_SESSION_BUS_ADDRESS', 'XDG_RUNTIME_DIR', 'XDG_CURRENT_DESKTOP', 'XDG_SESSION_TYPE', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'APPIMAGE'];

/** systemd-run's arguments: a service whose end leaves what it started alone (KillMode=process); `set`: further variables.
 *  systemd reads `$` in a service's arguments (not in its program) as a variable, `$$` is the sign itself. */
export function serviceArgs(exe: string, args: readonly string[], env: NodeJS.ProcessEnv, set: Readonly<Record<string, string>> = {}): string[] {
  const passed = [...Object.entries(set), ...SERVICE_ENV.map((name) => [name, env[name]] as const)].filter(([, value]) => value);
  return ['--user', '--quiet', '--collect', '--property=KillMode=process', ...passed.map(([name, value]) => `--setenv=${name}=${value}`), '--', exe, ...args.map((arg) => arg.replace(/\$/g, '$$$$'))];
}

/** Whether a process's cgroup (Linux: /proc/self/cgroup, v2) is a systemd service of its own. */
export const isServiceCgroup = (cgroup: string): boolean => /^0::.*\/(?!user@)[^/]+\.service$/m.test(cgroup);

const readText = (file: string) => readFileSync(file, 'utf8');

export const inServiceOfItsOwn: ServiceRun = (exe, args, set) => {
  if (process.platform !== 'linux') return false;
  try { if (!isServiceCgroup(readText('/proc/self/cgroup'))) return false; } catch { return false; }
  return spawnSync('systemd-run', serviceArgs(exe, args, process.env, set), { stdio: 'ignore', timeout: 5000 }).status === 0;
};

/** Whether the X screen this app shows itself on is the virtual one of a launcher service (any company's) and so ends with it. */
export function screenEndsWithApp(platform: string = process.platform, display: string | undefined = process.env.DISPLAY, read: (file: string) => string = readText): boolean {
  const screen = platform === 'linux' ? /^:(\d+)/.exec(display ?? '')?.[1] : undefined;
  if (!screen) return false;
  try {
    return /-launcher\.service$/m.test(read(`/proc/${read(`/tmp/.X${screen}-lock`).trim()}/cgroup`));
  } catch { return false; } // no lock file, or its server is gone or another person's
}
