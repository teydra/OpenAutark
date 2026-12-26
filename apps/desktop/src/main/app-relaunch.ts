// Starting Autark again after it quit (e.g. after a .deb self-update). Windows and Mac use Electron's app.relaunch.
// Linux does not: Electron starts the new process through a helper that has "no new privileges" (Chromium's default for
// what it launches), and every process after it inherits that. An AppImage then cannot mount itself ("fusermount: mount
// failed: Operation not permitted"), so on 0.3.37 Try again closed Autark for good; an unpacked or .deb Autark came back
// unable to use sudo or any other setuid program. Instead a /bin/sh of our own waits for this process to end and becomes
// the new one – as the update's helper does (updates/install-helper.ts); in an app that runs as a systemd service it is a service
// of its own, or it would end with this one (linux-service.ts). Owns: that choice and the sh script. Never: decides the
// arguments or quits the app (its callers, e.g. updates/deb-self-update.ts).

import path from 'node:path';
import { spawn as spawnProcess } from '../host/child-process.ts';
import { appStart } from '../host/linux-screen.ts';
import { inServiceOfItsOwn, type ServiceRun } from './linux-service.ts';

/** `sh -c … autark-relaunch <pid> <program> <args…>`: positional values, so no path needs quoting. After 60 s of a
 *  process that does not end it gives up – a second Autark beside it would only hit the single-instance lock. */
export const RELAUNCH_SCRIPT = `pid=$1; shift
tries=0
while kill -0 "$pid" 2>/dev/null; do
  tries=$((tries + 1))
  [ "$tries" -gt 300 ] && exit 3
  sleep 0.2
done
exec "$@"`;

export interface Successor {
  platform: NodeJS.Platform;
  /** The process that is about to quit. */
  pid: number;
  execPath: string;
  args: string[];
  /** process.env.APPIMAGE: the helper then waits in the AppImage's folder, never inside the mount that ends. */
  appImage?: string;
}

/** Call it, then quit. Throws when the successor could not be prepared, so the caller keeps this app open. */
export function startAfterQuit(next: Successor, electronRelaunch: (options: { execPath: string; args: string[] }) => void, spawn: typeof spawnProcess = spawnProcess, service: ServiceRun = inServiceOfItsOwn): void {
  if (next.platform !== 'linux') {
    electronRelaunch({ execPath: next.execPath, args: next.args });
    return;
  }
  const args = ['-c', RELAUNCH_SCRIPT, 'autark-relaunch', String(next.pid), ...appStart(next.execPath, next.args, 'linux').flat()];
  if (service('/bin/sh', args)) return;
  const child = spawn('/bin/sh', args, {
    detached: true,
    stdio: 'ignore',
    ...(next.appImage ? { cwd: path.posix.dirname(next.appImage) } : {}),
  });
  child.on('error', () => undefined); // no pid says it below; the event must not end the app
  if (child.pid === undefined) throw new Error('The restart helper did not start.');
  child.unref();
}
