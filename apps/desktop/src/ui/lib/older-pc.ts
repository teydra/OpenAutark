// The PC this device talks to is older than this screen. A phone links through whichever PC of the company answers
// (the app has no PC picker), not always the one just updated – so a screen of a newer app can meet a PC that lacks a
// method or a setting. A phone bug report (Android 0.3.35, Settings › Calls): the phone's page was on office-pc, still on an older Autark;
// Settings › Calls showed "Auto" for the voice that PC did not know (home-pc had ChatGPT chosen), and the pick
// failed with "Invalid setting voice.engine: expected a known key." Here are the one line that names that PC with its
// version (moved from calls/call-live-store.ts, 1.4.7679) and the two ways to see it: an answer that says so, and a
// settings key the PC leaves out of a section it always fills with its defaults (runtime/settings/read.ts).
// Owns: those checks and the line. Never: asks the PC anything, or guesses a value it did not send.

import type { Settings, SystemInfo } from '../../shared/model/system.ts';
import { RpcError } from './rpc-error.ts';

/** The runtime answered 'Unknown method': it is older than this screen (a linked PC that was not updated yet). */
export function oldRuntime(error: unknown): boolean {
  return error instanceof RpcError && error.code === 'not_found' && /unknown method/i.test(error.message);
}

/** The setting an older PC refused because it does not know it ('voice.engine', 'calls'), else undefined. */
export function unknownSetting(error: unknown): string | undefined {
  if (!(error instanceof RpcError) || error.code !== 'bad_request') return undefined;
  return /^Invalid setting (\S+): expected a known (?:key|settings section)\.?$/.exec(error.message)?.[1];
}

type PcInfo = Pick<SystemInfo, 'deviceName' | 'version'> | null | undefined;

/**
 * "office-pc runs Autark 0.3.34, which can't do this yet. …" – the PC this device talks to, by name and version;
 * `thing`: what it lacks is a thing, not an action ("…, which doesn't have call settings yet. …").
 */
export function olderPcLine(info: PcInfo, what: string, thing = false): string {
  const pc = info?.deviceName?.trim().slice(0, 40) || 'The PC this device talks to';
  return `${pc} runs Autark ${info?.version ?? 'in an older version'}, which ${thing ? "doesn't have" : "can't do"} ${what} yet. It works once Autark there is updated.`;
}

/** A settings save's error as the person reads it: a setting the PC does not know names that PC; any other stays as it is. */
export function settingError(error: unknown, info: PcInfo): unknown {
  const key = unknownSetting(error);
  return key ? new RpcError({ code: 'bad_request', message: olderPcLine(info, 'this setting', true), details: { path: key, olderPc: true } }) : error;
}

/**
 * True when the PC's settings leave out `path` ('voice.engine') although its section is there: that PC is older than the
 * key. Only for keys with a default in a section every PC fills (not an optional section such as `calls`, which is
 * absent while unset) – a PC that knows the key always sends it. False while nothing is loaded.
 */
export function pcLacks(settings: Settings | null | undefined, path: string): boolean {
  const [section, key] = path.split('.');
  const part = (settings as unknown as Record<string, unknown> | null | undefined)?.[section];
  return Boolean(part) && typeof part === 'object' && !Object.prototype.hasOwnProperty.call(part, key);
}
