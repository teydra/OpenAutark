// Fixed maintenance operations for Android devices over ADB. Owns: arguments and bounded
// results. Never: chooses an arbitrary target or accepts a command line.
import { WorkforceError } from '../../shared/errors.ts';
import { waitUntil } from '../waits/engine.ts';
import { shQuote } from './adb-args.ts';
import type { AdbRun } from './connect.ts';
import type { PhoneDevice } from './uiautomator.ts';

export const APP_ACTIONS = ['list', 'uninstall', 'disable', 'enable', 'clear', 'force-stop'] as const;
export const SETTING_SPACES = ['system', 'secure', 'global'] as const;
export const PRIORITIES = ['V', 'D', 'I', 'W', 'E', 'F'] as const;
export const PACKAGE = /^[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)*$/;
export const LOG_LINES_MAX = 500;
export const LOG_CHARS_MAX = 24_000;
export type Maintenance =
  | { kind: 'status'; waitS?: number }
  | { kind: 'install'; apk: string }
  | { kind: 'setting'; action: 'get' | 'put'; namespace: typeof SETTING_SPACES[number]; key: string; value?: string }
  | { kind: 'apps'; action: typeof APP_ACTIONS[number]; package?: string; filter?: string; thirdParty?: boolean }
  | { kind: 'logcat'; count?: number; tag?: string; package?: string; priority?: typeof PRIORITIES[number]; since?: string };

/** `job`: the run the call belongs to, so the person's ✕ for it stops a read over the Autark link. */
export type MaintainPhone = (serial: string | undefined, op: Maintenance, signal: AbortSignal, job?: string) => Promise<unknown>;
export type CheckPhone = (requested: string | undefined, device?: PhoneDevice) => Promise<void>;
export type ApkInfo = { package: string; versionCode: string; versionName: string };
type Power = 'on' | 'off' | 'doze' | 'unknown';
type Driver = { devices(timeoutMs?: number): Promise<PhoneDevice[]>; run: AdbRun; apkInfo(path: string): Promise<ApkInfo> };
export const decode = (data: Uint8Array) => Buffer.from(data).toString('utf8');
const bad = (line: string): never => { throw new WorkforceError('bad_request', line); };
const unavailable = (line: string): never => { throw new WorkforceError('unavailable', line); };

function packageName(pkg: string | undefined): string {
  if (!pkg || pkg.length > 255 || !PACKAGE.test(pkg)) return bad('Pass a valid Android package, like com.example.app.');
  return pkg;
}
function whole(value: number, min: number, max: number, field: string): number {
  if (!Number.isInteger(value) || value < min || value > max) return bad(field + ' must be a whole number from ' + min + ' to ' + max + '.');
  return value;
}

function displayState(value: string): Power {
  if (value === 'ON' || value === 'ON_SUSPEND') return 'on';
  if (value === 'OFF') return 'off';
  return value === 'DOZE' || value === 'DOZE_SUSPEND' ? 'doze' : 'unknown';
}

/** The lines of `dumpsys display` parseDisplay reads (the rest – brightness and mode logs – stays on the phone). */
const DISPLAY_LINES = 'DisplayDeviceInfo\\{|Display Power: *state=';
/** The lines of `dumpsys diskstats` parseStorage reads. */
const STORAGE_LINES = '^(Data-Free|App Size|App Data Size|App Cache Size|Photos Size|Videos Size|Audio Size|Downloads Size|System Size|Other Size|Package Names|App Sizes|App Data Sizes|Cache Sizes):';

const GB = (bytes: number): number => Math.round(bytes / 1e8) / 10; // decimal GB, as Android's Settings shows them

/**
 * Free space and what takes the most, from `dumpsys diskstats` (Android measures the kinds and app sizes about once a day; the
 * free space is current). Undefined when the dump names no free space. Sizes in GB, the biggest first.
 */
export function parseStorage(dump: string): { freeGB: number; totalGB: number; biggest: { kind: string; GB: number }[]; biggestApps: { package: string; GB: number }[]; measured: string } | undefined {
  const free = /^Data-Free:\s*(\d+)K\s*\/\s*(\d+)K/m.exec(dump);
  if (!free) return undefined;
  const size = (name: string): number => Number(new RegExp(`^${name}:\\s*(\\d+)`, 'm').exec(dump)?.[1] ?? 0);
  const kinds: [string, number][] = [
    ['apps', size('App Size') + size('App Data Size') + size('App Cache Size')], ['photos', size('Photos Size')], ['videos', size('Videos Size')],
    ['audio', size('Audio Size')], ['downloads', size('Downloads Size')], ['system', size('System Size')], ['other', size('Other Size')],
  ];
  const list = (name: string): unknown[] => { try { const value = JSON.parse(new RegExp(`^${name}:\\s*(\\[.*\\])\\s*$`, 'm').exec(dump)?.[1] ?? '[]'); return Array.isArray(value) ? value : []; } catch { return []; } };
  const names = list('Package Names');
  const parts = [list('App Sizes'), list('App Data Sizes'), list('Cache Sizes')];
  const apps = names.flatMap((name, i) => typeof name === 'string' && PACKAGE.test(name) ? [{ package: name, bytes: parts.reduce((sum, part) => sum + (Number(part[i]) || 0), 0) }] : []);
  return {
    freeGB: GB(Number(free[1]) * 1024), totalGB: GB(Number(free[2]) * 1024),
    biggest: kinds.filter(([, bytes]) => bytes > 0).sort((a, b) => b[1] - a[1]).map(([kind, bytes]) => ({ kind, GB: GB(bytes) })),
    biggestApps: apps.sort((a, b) => b.bytes - a.bytes).slice(0, 5).filter((app) => app.bytes > 0).map((app) => ({ package: app.package, GB: GB(app.bytes) })),
    measured: 'free space now; kinds and app sizes as Android last measured them (about once a day)',
  };
}

/** Prefer the physical built-in panel; never infer OFF from an asleep CPU. */
export function parseDisplay(dump: string): { display: Power; displaySource?: string } {
  const builtIn = (dump.match(/DisplayDeviceInfo\{[^}\n]+\}/g) ?? []).filter((line) => /\btype\s+(?:INTERNAL|BUILT_IN)\b/.test(line));
  // Older dumps may not label the physical display. Conflicting readings are not proof.
  const states = builtIn.length
    ? builtIn.map((line) => displayState(/\bcommittedState\s+([A-Z_]+)\b/.exec(line)?.[1] ?? /\bstate\s+([A-Z_]+)\b/.exec(line)?.[1] ?? ''))
    : Array.from(dump.matchAll(/^\s*Display Power:\s*state=([A-Z_]+)\b/gm), (match) => displayState(match[1]));
  const display = states.length && states.every((state) => state === states[0]) ? states[0] : 'unknown';
  return { display, ...(display === 'unknown' ? {} : { displaySource: builtIn.length ? 'built-in display device' : 'Display Power' }) };
}

export function parseApkInfo(badging: string): ApkInfo {
  const entry = /^package:\s+name='([^']+)'\s+versionCode='(\d+)'\s+versionName='([^\r\n]*?)'(?:\s|$)/m.exec(badging);
  if (!entry || !PACKAGE.test(entry[1])) return unavailable('The SDK could not read this APK’s package and version. Nothing was installed.');
  return { package: entry[1], versionCode: entry[2], versionName: entry[3].slice(0, 256) };
}

async function select(driver: Driver, serial: string | undefined, waitS: number, signal: AbortSignal, check: CheckPhone): Promise<PhoneDevice | undefined> {
  let wanted = serial;
  let device: PhoneDevice | undefined;
  const look = async () => {
    signal.throwIfAborted();
    await check(wanted);
    const devices = await driver.devices(waitS ? 5000 : undefined);
    signal.throwIfAborted();
    device = wanted ? devices.find((candidate) => candidate.serial === wanted) : devices.length === 1 ? devices[0] : undefined;
    if (!wanted && devices.length > 1) throw new WorkforceError('conflict', 'Several ADB devices are attached. Pass one as device (phone.status lists them).');
    wanted ??= device?.serial; // never change targets mid-wait
    return device?.state === 'device' ? '' : undefined;
  };
  if (waitS) await waitUntil({ everyMs: 500, check: look }, { timeoutMs: waitS * 1000, signal });
  else await look();
  return device;
}

type LogOp = Extract<Maintenance, { kind: 'logcat' }>;

/** One logcat request checked: lines wanted, priority, plain tag, `since` as epoch ms. The ADB route and the Autark app's own-log route read the same asks. */
export function logAsk(op: LogOp): { count: number; priority: typeof PRIORITIES[number]; since?: number } {
  const count = whole(op.count ?? 100, 1, LOG_LINES_MAX, 'count');
  const priority = op.priority ?? 'V';
  if (!PRIORITIES.includes(priority) || (op.tag !== undefined && !/^[A-Za-z0-9_.][A-Za-z0-9_.-]{0,79}$/.test(op.tag))) return bad('Use priority V, D, I, W, E or F and an optional plain log tag.');
  const since = op.since === undefined ? undefined : Date.parse(op.since);
  if (since !== undefined && (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(op.since!) || !Number.isFinite(since))) return bad('since must be an ISO timestamp with a time zone, like 2026-01-01T12:00:00Z.');
  return { count, priority, ...(since === undefined ? {} : { since }) };
}

/** The newest `count` lines within LOG_CHARS_MAX, oldest first – what either route hands to the agent. */
export function tailLines(lines: string[], count: number): { lines: string[]; truncated: boolean } {
  const tail: string[] = [];
  let chars = 0;
  for (let index = lines.length - 1; index >= 0 && tail.length < count; index--) {
    const left = LOG_CHARS_MAX - chars;
    const line = lines[index];
    // JSON escaping can inflate control-heavy lines. Bound encoded size too.
    if (JSON.stringify(line).length + 1 > left) {
      if (!tail.length) tail.push(line.slice(0, Math.floor((left - 3) / 6)));
      break;
    }
    chars += JSON.stringify(line).length + 1;
    tail.push(line);
  }
  return { lines: tail.reverse(), truncated: tail.length < lines.length || (tail.length === 1 && tail[0] !== lines.at(-1)) };
}

export async function maintain(driver: Driver, check: CheckPhone, serial: string | undefined, op: Maintenance, signal: AbortSignal): Promise<unknown> {
  const waitS = op.kind === 'status' ? whole(op.waitS ?? 0, 0, 60, 'waitS') : 0;
  const device = await select(driver, serial, waitS, signal, check);
  if (!device || device.state !== 'device') {
    if (op.kind === 'status') return { serial: device?.serial ?? serial, online: false, state: device?.state ?? 'disconnected' };
    return unavailable('No ready ADB device matches. See phone.status; accept USB debugging on that device if needed.');
  }
  // An ID pins the connection instead of following a serial to a new transport after a reconnect.
  const target = device.transport && /^\d+$/.test(device.transport) ? ['-t', device.transport] : ['-s', device.serial];
  const admit = async () => { await check(device.serial, device); signal.throwIfAborted(); };
  // `again`: it only reads, so it runs once more when adb's link had to be repaired under it (adb-link.ts).
  const run = async (args: string[], maxBytes = 256 * 1024, timeoutMs = 15_000, allowFailure = false, again = true) => {
    await admit();
    return driver.run([...target, ...args], { timeoutMs, maxBytes, allowFailure, again, before: admit, device });
  };
  const out = async (args: string[], cap?: number) => decode((await run(args, cap)).stdout);
  const shell = (...args: string[]) => out(['shell', ...args]);
  const change = async (...args: string[]) => decode((await run(['shell', ...args], undefined, undefined, undefined, false)).stdout);
  const result = { serial: device.serial };

  switch (op.kind) {
    case 'status': {
      // 10.12.2026 (Sara's scout round 2, S11 on an emulator: "The phone returned too much data.", so the agent clicked through
      // Settings instead): the dumps are filtered on the phone – a whole `dumpsys power` or `display` runs far past its cap there
      // (wake-lock and brightness logs) –, and a field whose read still overflows is left out instead of failing the status.
      const soft = async <T>(read: () => Promise<T>, fallback: T): Promise<T> => {
        try { return await read(); } catch (error) { if (error instanceof WorkforceError && error.code === 'conflict' && !signal.aborted) return fallback; throw error; }
      };
      const grep = (service: string, pattern: string, cap: number, first = false) => out(['shell', `dumpsys ${service} | grep ${first ? '-m 1 ' : ''}-E ${shQuote(pattern)}`], cap);
      const display = await soft(async () => parseDisplay(await grep('display', DISPLAY_LINES, 256 * 1024)), { display: 'unknown' as Power });
      const power = await soft(async () => /\bmWakefulness=(Awake|Asleep|Dreaming|Dozing)\b/.exec(await grep('power', 'mWakefulness=', 8192, true))?.[1], undefined);
      const battery = await soft(() => grep('battery', '^ *(level|scale):', 8192), '');
      const level = /^\s*level:\s*(\d+)\s*$/m.exec(battery)?.[1];
      const scale = /^\s*scale:\s*(\d+)\s*$/m.exec(battery)?.[1];
      const batteryPercent = level && scale && Number(scale) > 0 && Number(level) <= Number(scale) ? Math.round(Number(level) / Number(scale) * 100) : null;
      const storage = await soft(async () => parseStorage(await grep('diskstats', STORAGE_LINES, 512 * 1024)), undefined);
      const androidVersion = (await shell('getprop', 'ro.build.version.release')).trim().slice(0, 80) || null;
      const model = (await shell('getprop', 'ro.product.model')).trim().slice(0, 120) || device.model || null;
      return { ...result, online: true, state: device.state, ...display, power: power === 'Dozing' ? 'doze' : power === 'Asleep' ? 'off' : power ? 'on' : 'unknown', batteryPercent, ...(storage ? { storage } : {}), androidVersion, model };
    }
    case 'install': {
      await check(device.serial, device);
      const apk = await driver.apkInfo(op.apk);
      const answer = decode((await run(['install', op.apk], 64 * 1024, 120_000, false, false)).stdout);
      if (!/^Success\s*$/m.test(answer)) return unavailable('ADB did not confirm the APK install.');
      return { ...result, installed: true, ...apk };
    }
    case 'setting': {
      if (!SETTING_SPACES.includes(op.namespace) || !/^[A-Za-z0-9_.][A-Za-z0-9_.-]{0,127}$/.test(op.key)) return bad('Pass a system, secure or global setting and a valid key.');
      if (op.action === 'get' && op.value === undefined) {
        const value = (await out(['shell', 'settings', 'get', op.namespace, op.key], 8192)).replace(/\r?\n$/, '');
        return { ...result, namespace: op.namespace, key: op.key, value: value === 'null' ? null : value };
      }
      if (op.action !== 'put' || typeof op.value !== 'string' || op.value.length > 2048 || /[\u0000-\u001f\u007f]/.test(op.value)) return bad('Use get without value, or put with a value of at most 2048 characters and no control characters.');
      // ADB joins shell arguments for the device's shell. Quote data there, not on the host.
      await change('settings', 'put', op.namespace, op.key, shQuote(op.value));
      const saved = (await out(['shell', 'settings', 'get', op.namespace, op.key], 8192)).replace(/\r?\n$/, '');
      if (saved !== op.value) return unavailable('Android did not read back the requested setting. It may have rejected or normalized the value.');
      return { ...result, namespace: op.namespace, key: op.key, saved: true };
    }
    case 'apps': {
      if (!APP_ACTIONS.includes(op.action)) return bad('Unknown app action.');
      // 16.12.2026 (S9, Android 10): `pm list packages --user current` prints nothing and fails silently there – pm wants a
      // number. So the user comes from the phone itself, as a number, and 0 stands in where the phone does not say.
      const user = async () => { const said = (await shell('am', 'get-current-user')).trim(); return /^\d{1,6}$/.test(said) ? said : '0'; };
      if (op.action === 'list') {
        if (op.package !== undefined) return bad('Use filter to narrow the app list.');
        const filter = op.filter?.toLowerCase() ?? '';
        if (filter.length > 255) return bad('App filter is too long.');
        const list = await shell('pm', 'list', 'packages', '--user', await user(), ...(op.thirdParty ? ['-3'] : []));
        const packages = list.split(/\r?\n/).flatMap((line) => /^package:([A-Za-z0-9_.]{1,255})$/.exec(line.trim())?.[1] ?? [])
          .filter((name) => name.toLowerCase().includes(filter)).sort();
        return { ...result, packages: packages.slice(0, 500), truncated: packages.length > 500 };
      }
      if (op.filter !== undefined || op.thirdParty !== undefined) return bad('Use filter and thirdParty only with list.');
      const pkg = packageName(op.package);
      const on = await user();
      const args = op.action === 'force-stop' ? ['am', 'force-stop', '--user', on, pkg]
        : ['pm', op.action === 'disable' ? 'disable-user' : op.action, '--user', on, pkg];
      const answer = (await change(...args)).trim();
      const confirmed = op.action === 'clear' || op.action === 'uninstall' ? answer === 'Success'
        : op.action === 'force-stop' ? !answer : /^Package [A-Za-z0-9_.]+ new state:\s+\S+$/m.test(answer);
      if (!confirmed) return unavailable('Android did not confirm the app action. Check the package and try phone.apps list.');
      return { ...result, package: pkg, action: op.action, ...(answer ? { result: answer.slice(0, 512) } : {}) };
    }
    case 'logcat': {
      const { count, priority, since } = logAsk(op);
      const args = ['logcat', '-d', '-t', String(count), '-v', 'threadtime,epoch,usec'];
      if (op.package !== undefined) {
        const pkg = packageName(op.package);
        const pid = await run(['shell', 'pidof', pkg], 4096, 15_000, true);
        const number = decode(pid.stdout).trim();
        if (pid.code === 1 && !number && !pid.stderr.trim()) return { ...result, lines: [], truncated: false, note: 'The app’s main process is not running.' };
        if (pid.code !== 0 || !/^[1-9]\d*$/.test(number)) return unavailable('Could not find one running main process for that package. No unfiltered logs were read.');
        args.push('--pid=' + number);
      }
      args.push(op.tag ? op.tag + ':' + priority : '*:' + priority);
      if (op.tag) args.push('*:S');
      const lines = (await out(args, 2 * 1024 * 1024)).split(/\r?\n/).filter((line) => {
        if (!line || /^--------- (?:beginning of|switch to) /.test(line)) return false;
        if (since === undefined) return true;
        const timestamp = /^\s*(\d+\.\d+)\s/.exec(line)?.[1];
        return timestamp !== undefined && Number(timestamp) * 1000 >= since;
      });
      return { ...result, ...tailLines(lines, count) };
    }
  }
}
