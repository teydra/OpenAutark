// ADB through the Autark app (2.1.145): a helper on the phone, started once by the person ("Full access" in the app) and kept by the app,
// speaks the phone's side of the ADB protocol; the app carries its bytes over the link it already has, wherever the phone is. Here the
// PC's own adb gets that stream as a device, so all that is written for ADB – the second screen, maintenance, an agent's own
// `adb -s <serial>` – runs unchanged.
// The door is open for a moment only: a port on 127.0.0.1 listens during the one `adb connect` it was made for, takes one connection and
// closes. When the stream ends, for whatever reason, adb is told to forget exactly that serial. In the runtime on a phone the door is a
// file that no other app reaches, and adb is fetched first (adb-here.ts).
// A serial made here belongs to the phone's device id from before adb hears of it (deviceOf): drivers.ts leaves it out of every list, so
// the phone never shows twice, and no model is compared.
// It opens when a step needs it and closes after ten idle minutes, when the app detaches, when the person switches phone use or agents off
// for that phone, and with the runtime – with all that runs on it.
// The meeting server's allowance is a day's for everything the phone does (devices/rendezvous/phone-traffic.ts), so what goes that way has
// a limit of its own here; the link itself prefers its direct channel for these calls (devices/phones/link.ts).
// Owns: those devices, their ports and their end. Never: picks the phone (drivers.ts), or falls back to another way by itself.

import { randomBytes } from 'node:crypto';
import { createServer, type Server, type Socket } from 'node:net';
import { WorkforceError } from '../../shared/errors.ts';
import { idleStop, type IdleStop } from '../../shared/flow/lazy.ts';
import { pendingCalls } from '../../shared/flow/pending.ts';
import type { PhoneUseReply } from '../../shared/api/methods-phone.ts';
import type { AppCallMissing } from '../../shared/model/app-calls.ts';
import type { Bus } from '../bus.ts';
import type { Logger } from '../contracts.ts';
import { takeSerial } from '../files/shell-phone.ts';
import { realTimers, type Timers } from '../flow/timers.ts';
import type { AdbPhone } from './adb.ts';
import { SOCKET_FILE } from './adb-exec.ts';
import type { AdbHere } from './adb-here.ts';
import type { AdbDoors } from './adb-link.ts';
import { pipeShell, SHELL_CHUNK } from './app-shell-stream.ts';

const IDLE_MS = 10 * 60_000;
const ASK_MS = 20_000;
/** The first question may bring the helper back: the app gives that 17 seconds (FullAccess.COMES_MS), and the way there and back comes on top. */
const STATE_MS = 25_000;
/** adb lists the phone as ready within this many looks, a quarter second apart. */
const LOOKS = 20;
const LOOK_MS = 250;
/** What one phone's ADB may move through the meeting server in a day: half of that phone's share there. */
export const SHELL_RELAY_BYTES = 32 * 1024 * 1024;
const DAY_MS = 86_400_000;
/** Android 13: the first where the call helper runs (AppCallLine.java). */
const CALL_SDK = 33;
/** Serials remembered after their end: adb or an agent may still name one. */
const KEPT = 50;

export const RELAY_SPENT = 'ADB through the Autark app has used up what it may move over the meeting server today, so it was closed. It works again as soon as the phone has a direct link to this PC (the same network does it), else tomorrow; a big file belongs on that link.';

// "Switch it on" would send the person looking for a switch that is not there.
const OWN_ADB = 'ADB works with it over USB or wireless debugging only (knowledge.open devices/adb).';
export const CANNOT = `This phone cannot have Full access through its Autark app: that takes Android 12 or later, the phone's first user and the Autark app from the website (not the one from Google Play). ${OWN_ADB}`;
export const APP_TOO_OLD = `The Autark app on this phone is older than Full access. After its next update the person can switch it on there, once (Settings, Meetings, Full access). Until then ${OWN_ADB}`;

export interface AppShellDeps {
  bus: Pick<Bus, 'on' | 'emit'>;
  adb: Pick<AdbPhone, 'available' | 'connect' | 'disconnect' | 'devices'>;
  /** The phone's own switch (AppPhones.useOf). */
  useOf(deviceId: string): 'on' | 'off' | undefined;
  /** The person's switch "Agents may work on this device" is off for this phone. */
  agentsOff(deviceId: string): boolean;
  /** The phone's calls go over a direct channel now, not through the meeting server. */
  direct(deviceId: string): boolean;
  /** In the runtime on a phone (adb-here.ts): brings adb, asked only once Full access is on, and names the file adb comes to. */
  here?: AdbHere;
  log: Logger;
  timers?: Timers;
  now?: () => number;
}

/** `serial`: adb (`program`, the one this PC's server runs) has the phone under it now. Else `why`, when there is more to say than that this way is not set up. */
export interface ShellOpened { serial?: string; program?: string; why?: string }

export interface AppShell {
  /** Opens ADB to this phone, or gives the one that is open. */
  open(deviceId: string): Promise<ShellOpened>;
  /** What a call's sound (calls/app/line.ts) still needs on this phone, asked of the phone itself; undefined: nothing. */
  missing(deviceId: string): Promise<AppCallMissing | undefined>;
  /** The serial of the one that is open. */
  serialOf(deviceId: string): string | undefined;
  /** The phone behind a serial made here, also after its end. */
  deviceOf(serial: string | undefined): string | undefined;
  /** Its bytes go through the meeting server: pictures stay small. */
  relayed(deviceId: string): boolean;
  /** Why it was closed from here and stays closed for now. */
  spent(deviceId: string): string | undefined;
  close(deviceId: string): Promise<boolean>;
  stop(): Promise<void>;
}

interface Door {
  deviceId: string;
  opening: Promise<ShellOpened>;
  serial?: string;
  ready?: boolean;
  server?: Server;
  socket?: Socket;
  hangUp?: () => void;
  idle: IdleStop;
  over?: Promise<void>;
}

/** Whose link a serial is, and that link anew: what a repair of adb needs from here (adb-link.ts). */
export function shellDoors(shell: () => Pick<AppShell, 'deviceOf' | 'serialOf' | 'open' | 'close'>): AdbDoors {
  return {
    of: (serial) => { const id = shell().deviceOf(serial); return id !== undefined && shell().serialOf(id) === serial ? id : undefined; },
    reopen: async (id) => { await shell().close(id); return (await shell().open(id)).serial; },
  };
}

export function appShell(deps: AppShellDeps): AppShell {
  const { bus, adb, log } = deps;
  const timers = deps.timers ?? realTimers;
  const now = deps.now ?? Date.now;
  const doors = new Map<string, Door>();
  const made = new Map<string, string>();
  const relay = new Map<string, { day: number; bytes: number }>();
  let stopped = false;

  const calls = pendingCalls<{ deviceId: string }>({ timers, timeout: () => new WorkforceError('timeout', 'The phone did not answer in time.') });
  const call = (deviceId: string, args: Record<string, unknown>, waitMs: number): Promise<unknown> => calls.call((id) => {
    bus.emit('phoneUse.request', { deviceId, id: String(id), op: 'shell', args, deadlineMs: waitMs });
  }, { id: `ps_${randomBytes(8).toString('hex')}`, meta: { deviceId }, deadline: waitMs });
  const answered = (reply: PhoneUseReply & { deviceId: string }): void => {
    if (calls.metaOf(reply?.id)?.deviceId !== reply?.deviceId) return; // another step's, or not the phone that was asked
    if (reply.error) calls.refuse(reply.id, Object.assign(new Error(reply.error.message), { code: reply.error.code }));
    else calls.answer(reply.id, reply.result);
  };

  const may = (deviceId: string): boolean => !stopped && deps.useOf(deviceId) === 'on' && !deps.agentsOff(deviceId);
  const today = (deviceId: string) => {
    const day = Math.floor(now() / DAY_MS);
    let item = relay.get(deviceId);
    if (item?.day !== day) relay.set(deviceId, item = { day, bytes: 0 });
    return item;
  };
  const spent = (deviceId: string): string | undefined => (today(deviceId).bytes >= SHELL_RELAY_BYTES && !deps.direct(deviceId) ? RELAY_SPENT : undefined);

  function shut(door: Door, why: string): Promise<void> {
    if (door.over) return door.over;
    let done = () => {};
    door.over = new Promise<void>((resolve) => { done = resolve; }); // set first: hanging up says that it ended, too
    void (async () => {
      if (doors.get(door.deviceId) === door) doors.delete(door.deviceId);
      door.idle.clear();
      door.server?.close();
      door.hangUp?.();
      door.socket?.destroy();
      if (door.serial === undefined) return;
      takeSerial(door.serial);
      log.info('adb through the app closed', { phone: door.deviceId, why });
      // Else adb tries that port again for minutes.
      await adb.disconnect(door.serial, true).catch((error) => log.warn('adb kept a closed phone', { error: String((error as Error)?.message ?? error) }));
    })().finally(done);
    return door.over;
  }

  /** The port adb is told to come to, or the file; the first who comes is taken, and with that it is closed. */
  function listen(door: Door, file: string | undefined, taken: (socket: Socket) => void): Promise<string> {
    return new Promise((resolve, reject) => {
      const server = door.server = createServer({ noDelay: true }, (socket) => {
        if (door.socket || door.over) { socket.destroy(); return; }
        door.socket = socket;
        server.close();
        taken(socket);
      });
      server.once('error', reject);
      if (file) server.listen({ path: file, exclusive: true }, () => resolve(`${SOCKET_FILE}${file}`));
      else server.listen({ host: '127.0.0.1', port: 0, exclusive: true }, () => resolve(`127.0.0.1:${(server.address() as { port: number }).port}`));
    });
  }

  const stateOf = async (deviceId: string) => await call(deviceId, { do: 'state' }, STATE_MS) as { state?: string; why?: string; sdk?: number } | undefined;

  async function missing(deviceId: string): Promise<AppCallMissing | undefined> {
    const use = deps.useOf(deviceId);
    if (use === undefined) return 'away';
    if (deps.agentsOff(deviceId)) return 'agents';
    if (use === 'off') return 'screen';
    if (!deps.here && !await adb.available().catch(() => false)) return 'adb';
    try {
      const told = await stateOf(deviceId);
      if (told?.state === 'on') return typeof told.sdk === 'number' && told.sdk < CALL_SDK ? 'android' : undefined;
      return told?.state === 'none' || told?.state === 'waiting' ? told.state : 'off';
    } catch (error) {
      const { code } = error as { code?: string };
      return code === 'bad_request' ? 'old' : code === 'off' ? 'agents' : 'away'; // a state is refused only where agents are off on the phone
    }
  }

  async function start(door: Door): Promise<ShellOpened> {
    const { deviceId } = door;
    const ask = (args: Record<string, unknown>, waitMs = ASK_MS) => call(deviceId, args, waitMs);
    const told = await stateOf(deviceId);
    if (told?.state === 'none') return { why: CANNOT };
    if (told?.state !== 'on') return told?.state === 'waiting' && told.why ? { why: String(told.why).slice(0, 300) } : {};
    const full = spent(deviceId);
    if (full) return { why: full };
    const missing = await deps.here?.fetch();
    if (missing) return { why: missing };
    if (door.over) return {}; // switched off while it came
    const stream = randomBytes(12).toString('hex');
    const { maxData } = (await ask({ do: 'open', stream }) ?? {}) as { maxData?: number };
    door.hangUp = () => { call(deviceId, { do: 'close', stream }, ASK_MS).catch(() => undefined); };
    if (door.over) { door.hangUp(); return {}; }
    const most = typeof maxData === 'number' && maxData >= 1024 ? Math.min(Math.floor(maxData), SHELL_CHUNK) : SHELL_CHUNK;
    const address = await listen(door, await deps.here?.door(), (socket) => {
      door.hangUp = pipeShell({
        call: ask, stream, socket, maxData: most,
        moved: (bytes) => {
          door.idle.touch();
          if (deps.direct(deviceId)) return;
          today(deviceId).bytes += bytes * 4 / 3; // as base64
          if (spent(deviceId)) void shut(door, 'the day\'s share of the meeting server is used up');
        },
        ended: (error) => {
          if ((error as { code?: string } | undefined)?.code === 'rate_limited') today(deviceId).bytes = Infinity;
          void shut(door, error instanceof Error ? error.message : 'the stream ended');
        },
      });
    });
    door.serial = address;
    made.set(address, deviceId);
    for (const old of made.keys()) { if (made.size <= KEPT) break; made.delete(old); }
    await adb.connect(address, true);
    for (let look = 0; look < LOOKS && !door.over; look++) {
      if ((await adb.devices(undefined, true)).some((device) => device.serial === address && device.state === 'device')) {
        door.ready = true;
        log.info('adb through the app open', { phone: deviceId, serial: address });
        return { serial: address };
      }
      await new Promise<void>((resolve) => { timers.set(resolve, LOOK_MS); });
    }
    throw new WorkforceError('unavailable', `adb on this ${deps.here ? 'phone' : 'PC'} did not take it.`);
  }

  async function open(deviceId: string): Promise<ShellOpened> {
    if (!may(deviceId)) return {};
    // Its list says what to install where there is no adb.
    if (!deps.here && !await adb.available().catch(() => false)) return { why: await adb.devices().then(() => undefined, (error: Error) => error.message) };
    if (!may(deviceId)) return {};
    const known = doors.get(deviceId);
    if (known) { known.idle.touch(); return known.opening; }
    const door: Door = { deviceId, opening: Promise.resolve({}), idle: idleStop({ ms: IDLE_MS, timers, stop: () => { void shut(door, 'idle'); } }) };
    doors.set(deviceId, door);
    door.idle.touch();
    door.opening = start(door).catch((error: Error & { code?: string }): ShellOpened => {
      // An app from before this way, and one whose person has not switched it on, are no failure.
      if (error.code === 'off' && error.message.startsWith('The person ')) return { why: error.message.slice(0, 300) }; // agents off on the phone itself (2.1.101), in its words
      if (error.code === 'bad_request') return { why: APP_TOO_OLD };
      if (error.code === 'off') return {};
      log.warn('adb through the app did not open', { phone: deviceId, error: error.message });
      return { why: spent(deviceId) ?? `ADB through its Autark app did not start: ${error.message}` };
    }).then(async (opened) => {
      if (opened.serial !== undefined && !door.over) return opened;
      await shut(door, 'not opened');
      return opened.serial === undefined ? opened : {};
    });
    return door.opening;
  }

  // What the person switches off ends at once, and so does what lost its phone.
  const check = (): void => { for (const door of [...doors.values()]) if (!may(door.deviceId)) void shut(door, 'the phone is not to be used now'); };
  const offs = [
    bus.on('phoneUse.reply', answered),
    bus.on('phoneUse.attached', check),
    bus.on('numbers.changed', (change) => { if (change?.list === 'devices') check(); }),
  ];

  return {
    open,
    missing,
    serialOf: (deviceId) => { const door = doors.get(deviceId); return door?.ready ? door.serial : undefined; },
    deviceOf: (serial) => (serial === undefined ? undefined : made.get(serial)),
    relayed: (deviceId) => !deps.direct(deviceId),
    spent,
    async close(deviceId) {
      const door = doors.get(deviceId);
      if (door) await shut(door, 'asked for');
      return door !== undefined;
    },
    async stop() {
      const ends = [...doors.values()].map((door) => shut(door, 'the app stops'));
      stopped = true;
      for (const off of offs) off();
      await Promise.all(ends);
      calls.close(new WorkforceError('unavailable', 'Autark stops.'));
    },
  };
}
