// adb for a runtime that lives inside the phone (2.1.101, stage 8). With Full access on, an agent there works on a second screen like one
// on a PC (app-shell.ts), and the only piece its Linux lacks is `adb`. It is Alpine's own package, fetched at the first need: about 20 MB
// to load and 53 MB kept, most of it the Python it asks for. It is no part of the image (LinuxImage.PACKAGES in the Android app), because
// a changed image makes every phone build its Linux anew, also those that never switch Full access on. A rebuilt Linux has lost it, and the
// next need fetches it again.
// A step waits a minute for it at most. Then the agent hears that it is on its way and works on as before, and the fetch goes on.
// adb looks for phones by itself: on USB, in the network and as emulators. A phone's Linux refuses the first two, and here there is one
// phone, whose address Autark names, so the server starts without them.
// Every app on a phone reaches 127.0.0.1. adb's server asks nobody who they are, and neither does the helper behind app-shell.ts's door, so
// on their usual ports any app could work with the phone's shell. Here both are files in a folder only this app may enter; adb takes a file
// for either (client/commandline.cpp: ADB_SERVER_SOCKET, client/transport_emulator.cpp: connect localfilesystem:<path>). A file left over
// from a server that was killed is no obstacle: the next one replaces it.
// Owns: that fetch, the room it needs, the words when it fails, that folder. Never: runs on a PC, or asks the phone anything.

import { randomBytes } from 'node:crypto';
import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { WorkforceError } from '../../shared/errors.ts';
import { realTimers, type Timers } from '../flow/timers.ts';
import type { Logger } from '../contracts.ts';
import { runCli, type CliResult } from '../accounts/cli.ts';
import type { Supervisor } from '../system/supervisor.ts';
import type { AdbPhone } from './adb.ts';
import { SOCKET_FILE } from './adb-exec.ts';

/** Short: a socket's whole path on the phone, where the Linux itself lies in the app's folder, has room for 107 letters. */
const FOLDER = '/tmp/.adb';

async function ownFolder(folder: string): Promise<string> {
  await fsp.mkdir(folder, { recursive: true, mode: 0o700 });
  await fsp.chmod(folder, 0o700); // one that was there keeps its rights otherwise
  return folder;
}

/** For everything this runtime starts, before it starts anything: where adb's server listens, and what it leaves out (client/main.cpp,
 *  client/mdns_utils.cpp in Android's adb 37). A folder that cannot be made keeps no agent from working: the address stays the file, so adb
 *  finds no place to listen instead of an open port, and `door` says why there is no second screen. */
export async function adbAlone(folder = FOLDER): Promise<Record<string, string>> {
  await ownFolder(folder).catch(() => undefined);
  return { ADB_SERVER_SOCKET: `${SOCKET_FILE}${path.join(folder, 'server')}`, ADB_USB: '0', ADB_MDNS: '0', ADB_EMU: '0' };
}

/** Instead of "install it on this PC". */
export const NO_ADB_HERE = 'adb is not on this phone yet. Autark fetches it by itself for the first app an agent opens while Full access is on.';
const COMING = 'Autark is fetching adb for this phone, about 20 MB, once. A second screen works as soon as it is there, usually within a few minutes.';

/** What it takes on the phone while it installs, and what stays free beside it. */
const NEED_BYTES = 60e6;
const SPARE_BYTES = 200e6;
const STEP_MS = 60_000;
const FETCH_MS = 15 * 60_000;
/** apk lets one of its kind work at a time: an agent's own `apk add` is waited for. */
const ARGS = ['--no-cache', '--no-progress', '--wait', '120', 'add', 'android-tools-adb'];

export interface AdbHere {
  /** Makes sure adb is on this phone: nothing to say once it is, else the sentence for the agent. */
  fetch(): Promise<string | undefined>;
  /** A file for one connection of adb. */
  door(): Promise<string>;
}

export interface AdbHereDeps {
  adb: Pick<AdbPhone, 'available'>;
  supervisor: Supervisor;
  log: Logger;
  /** Holds the phone awake until its answer is called: a fetch would stand still once the screen is off. */
  awake?: () => () => void;
  // for tests
  timers?: Timers;
  apk?: () => Promise<CliResult>;
  free?: () => Promise<number | undefined>;
  folder?: string;
}

const mb = (bytes: number): number => Math.round(bytes / 1e6);
const freeBytes = (): Promise<number | undefined> => fsp.statfs('/').then((disk) => Number(disk.bavail) * Number(disk.bsize), () => undefined);

export function adbHere(deps: AdbHereDeps): AdbHere {
  const timers = deps.timers ?? realTimers;
  const apk = deps.apk ?? (() => runCli(deps.supervisor, { command: '/sbin/apk', prefixArgs: [], path: '/sbin/apk' }, ARGS, { timeoutMs: FETCH_MS, owner: 'install:adb' }));
  let coming: Promise<string | undefined> | undefined;
  let failed = ''; // why the last fetch ended: who was told "on its way" has not heard it

  async function fetch(): Promise<string | undefined> {
    const free = await (deps.free ?? freeBytes)();
    if (free !== undefined && free < NEED_BYTES + SPARE_BYTES) {
      return `A second screen needs adb on this phone, and there is too little room for it: about ${mb(NEED_BYTES + SPARE_BYTES)} MB must be free, this phone has ${mb(free)} MB.`;
    }
    const sleep = deps.awake?.();
    try {
      deps.log.info('adb for this phone is fetched');
      const done = await apk();
      if (done.code === 0 && await deps.adb.available(true)) { deps.log.info('adb is on this phone'); failed = ''; return undefined; }
      // Its last line names the reason; the package server's address in it is no secret.
      const said = `${done.stdout}\n${done.stderr}`.trim().split('\n').filter((line) => /error/i.test(line)).at(-1)?.replace(/^error:\s*/i, '').trim().slice(0, 200);
      const why = done.timedOut ? 'it took longer than 15 minutes' : said || `the package tool ended with ${done.code ?? 'no answer'}`;
      deps.log.warn('adb for this phone could not be fetched', { why });
      failed = ` The try before this one failed: ${why}.`;
      return `A second screen needs adb on this phone, and Autark could not fetch it: ${why}. The next phone.open tries again.`;
    } finally { sleep?.(); }
  }

  async function ready(): Promise<string | undefined> {
    if (await deps.adb.available().catch(() => false)) return undefined;
    // One fetch at a time, and one minute of waiting for it: a step that comes later finds that minute over and is told at once.
    coming ??= (() => {
      const fetched = fetch()
        .catch((error: unknown) => { throw new WorkforceError('unavailable', 'The package tool of this phone did not start.', { cause: error }); })
        .finally(() => { coming = undefined; });
      return new Promise<string | undefined>((resolve, reject) => {
        const wait = timers.set(() => resolve(COMING + failed), STEP_MS);
        fetched.then(resolve, reject).finally(() => timers.clear(wait));
      });
    })();
    return coming;
  }

  return { fetch: ready, door: async () => path.join(await ownFolder(deps.folder ?? FOLDER), randomBytes(4).toString('hex')) };
}
