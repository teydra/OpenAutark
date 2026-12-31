// The one entrance to iph (MIT), a separate command-line program that talks to the iPhone's own developer services.
// Owns: its arguments, its private environment and its answers in plain words. Never: another phone as a fallback, `iph connect`
// (its search in Bonjour and VPN addresses), or an error that repeats typed text.
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { WorkforceError } from '../../shared/errors.ts';
import type { NativeHelper } from './install.ts';
import { run } from './process.ts';

/** `name` is Apple's model identifier (iPhone17,1): iph does not tell the name the person gave the phone. */
export interface IphoneCandidate { udid: string; name: string; version: string }
export type Answer = Record<string, unknown>;
export interface CallOptions { signal?: AbortSignal; ms?: number; input?: string; late?: string }
export interface NativeCommands {
  list(signal?: AbortSignal): Promise<IphoneCandidate[]>;
  call(udid: string, args: string[], options?: CallOptions): Promise<Answer>;
  shot(udid: string, signal?: AbortSignal): Promise<Buffer>;
  /** What the person has to do next; undefined: everything needed is there. */
  doctor(udid: string, signal?: AbortSignal): Promise<string | undefined>;
  wifi(udid: string, signal?: AbortSignal): Promise<string>;
  /** Ends iph's background process for this phone. Never throws. */
  stop(udid: string): Promise<void>;
}

export const LOCKED = 'Your iPhone is locked. Unlock it on the phone, then try again.';
export const validUdid = (s: string): boolean => /^[a-fA-F0-9-]{8,64}$/.test(s);
export const object = (v: unknown): Answer => (v && typeof v === 'object' && !Array.isArray(v) ? v as Answer : {});

const UNREACHED = 'The iPhone cannot be reached. Connect it by USB and unlock it. If it stays like this, check the connection in Settings → Devices on this PC.';
/** iph's error codes in words that name the next step. */
const WORDS: Record<string, string> = {
  usbmuxd_unreachable: 'Windows has no connection to iPhones yet. Install "Apple Devices" from the Microsoft Store, open it once, then connect the iPhone by USB.',
  no_device: UNREACHED, tunnel_failed: UNREACHED, daemon_unreachable: UNREACHED, daemon_timeout: UNREACHED, start_timeout: UNREACHED,
  not_paired: 'The iPhone does not trust this PC yet. Connect it by USB, unlock it and tap Trust.',
  service_unavailable: 'The iPhone did not open its developer connection. Check that Developer Mode is on, then check the connection in Settings → Devices on this PC.',
  ax_timeout: 'The iPhone did not give the list of what is on its screen. It may be locked. phone.screenshot can still work.',
  ax_unavailable: 'The iPhone did not give the list of what is on its screen. phone.screenshot can still work.',
  ax_empty: 'The app in front gave no list of its elements. phone.screenshot shows it.',
  no_focused_field: 'No text field is active on the iPhone. Tap the field first. Nothing was typed.',
  clipboard_failed: 'The iPhone did not take the text over its clipboard. Nothing was typed.',
  app_not_found: 'No installed app has this name or bundle ID.',
  ambiguous_app: 'Several installed apps match this name. Give the bundle ID as package.',
  launch_failed: 'The iPhone did not open the app. Unlock it and check the name.',
};
const UNKNOWN_EFFECT = 'The step may have reached the iPhone, but it is not clear what it did. Look at the screen before you repeat it.';

/** Throws for everything that is not a finished answer. Only the code is used of an answer that can hold typed text. */
export function finished(answer: Answer): Answer {
  if (answer.state === 'pending' || answer.outcome === 'pending') {
    throw new WorkforceError('unavailable', 'The iPhone has not sent the list of what is on its screen yet. Unlock it and read once more; if it stays like this, use phone.screenshot.');
  }
  if (answer.ok === true) return answer;
  const reason = object(answer.reason); const error = object(answer.error);
  const code = String(reason.code ?? error.code ?? '');
  if (answer.phone_locked === true) throw new WorkforceError('unavailable', LOCKED);
  if (answer.outcome === 'unknown') throw new WorkforceError('unknown_effect', UNKNOWN_EFFECT);
  throw new WorkforceError('unavailable', WORDS[code] ?? `The iPhone step did not work${/^[a-z_]{3,40}$/.test(code) ? ` (${code})` : ''}. Unlock the phone, check the cable and look at the screen.`);
}

/** The setup steps only the person can do, by the name of iph's check. */
const HAND: Record<string, string> = {
  pairing: 'Connect the iPhone by USB, unlock it and tap Trust. Then try again.',
  connection: UNREACHED,
  developer_mode: 'On the iPhone, open Settings → Privacy & Security → Developer Mode and turn it on. It restarts; unlock it, confirm with Turn On and enter the passcode. Then try again.',
  developer_disk_image: 'Apple’s developer files could not be put on the iPhone. Check the internet connection, keep the phone unlocked and try again.',
  screen_unlocked: 'Unlock the iPhone and keep it unlocked. Then try again.',
  touch_input: 'The iPhone did not react to the test touch. Open Settings → Developer on it, turn on Enable UI Automation and try again.',
};
const NOT_IN_TIME = 'The iPhone was not ready in time. Keep it unlocked and connected, and try again: what was downloaded stays.';
export function handStep(answer: Answer): string | undefined {
  if (answer.outcome === 'unknown') throw new WorkforceError('unavailable', NOT_IN_TIME); // a check that ran out of time, not a step on the phone
  if (!Array.isArray(answer.checks)) { finished(answer); throw new WorkforceError('unavailable', 'The iPhone check gave no result. Reconnect the cable and try again.'); }
  const failed = answer.checks.map(object).find((c) => c.required === true && c.status !== 'ok' && c.status !== 'info');
  if (!failed) return answer.checks.length ? undefined : UNREACHED;
  const said = typeof failed.user_action === 'string' && !failed.user_action.includes('`') ? failed.user_action.slice(0, 300) : '';
  return HAND[String(failed.check)] ?? (said || 'The iPhone is not ready yet. Unlock it, reconnect the cable and try again.');
}

export function candidates(answer: Answer): IphoneCandidate[] {
  const rows = Array.isArray(finished(answer).devices) ? (answer.devices as unknown[]).map(object) : [];
  const seen = new Set<string>();
  return rows.flatMap((row) => {
    const udid = typeof row.udid === 'string' ? row.udid : '';
    const model = typeof row.model === 'string' ? row.model : '';
    if (!validUdid(udid) || seen.has(udid) || (model && !model.startsWith('iPhone'))) return [];
    seen.add(udid);
    return [{ udid, name: model.slice(0, 40) || 'iPhone', version: row.paired === false || typeof row.ios_version !== 'string' ? '' : row.ios_version.slice(0, 20) }];
  }).slice(0, 10);
}

export class IphoneCli implements NativeCommands {
  private helper: NativeHelper;
  constructor(helper: NativeHelper) { this.helper = helper; }

  private async ask(args: string[], options: CallOptions = {}): Promise<Answer> {
    if (!this.helper.installed()) throw new WorkforceError('unavailable', 'The iPhone program is not in this Autark build.');
    await this.helper.prepare();
    // Only what Windows programs need, and none of the person's own IPH_ settings.
    const env: NodeJS.ProcessEnv = { IPH_LANG: 'en', IPH_STATE_DIR: path.join(this.helper.folder, 'state'), IPH_CONFIG_DIR: path.join(this.helper.folder, 'config') };
    for (const name of ['SystemRoot', 'SystemDrive', 'ComSpec', 'PATH', 'TEMP', 'TMP', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'ProgramData']) if (process.env[name]) env[name] = process.env[name];
    const { out } = await run(this.helper.exe, args, { cwd: this.helper.folder, env, ...options });
    try { return object(JSON.parse(out)); } catch { throw new WorkforceError('unavailable', 'The iPhone program gave no readable answer.'); }
  }
  private of(udid: string, args: string[], options?: CallOptions): Promise<Answer> {
    if (!validUdid(udid)) throw new WorkforceError('bad_request', 'The iPhone identifier is not valid.');
    return this.ask(['--udid', udid, ...args], options);
  }

  async list(signal?: AbortSignal) { return candidates(await this.ask(['devices'], { signal })); }
  async call(udid: string, args: string[], options?: CallOptions) { return finished(await this.of(udid, args, options)); }
  async shot(udid: string, signal?: AbortSignal): Promise<Buffer> {
    await this.helper.prepare();
    const folder = await mkdtemp(path.join(this.helper.folder, 'shot-'));
    const file = path.join(folder, 'screen.png');
    try { await this.call(udid, ['screenshot', '-o', file], { signal }); return await readFile(file); }
    finally { await rm(folder, { recursive: true, force: true }); }
  }
  // iph gives up by itself after 120 s; the image it already downloaded stays, so a second try is shorter.
  async doctor(udid: string, signal?: AbortSignal) {
    return handStep(await this.of(udid, ['doctor'], { signal, ms: 240_000, late: NOT_IN_TIME }));
  }
  async wifi(udid: string, signal?: AbortSignal) {
    const answer = await this.of(udid, ['doctor', '--fix-wifi', '--no-touch-test'], { signal, ms: 240_000 });
    const check = (Array.isArray(answer.checks) ? answer.checks : []).map(object).find((c) => c.check === 'wifi');
    return check?.status === 'ok' ? 'Wi-Fi is allowed. Keep both on the same network, unplug the cable and take a screenshot to see whether it holds.'
      : 'Wi-Fi could not be turned on. Keep the cable connected and the phone unlocked, then try again.';
  }
  async stop(udid: string) { await this.of(udid, ['stop'], { ms: 10_000 }).catch(() => undefined); }
}
