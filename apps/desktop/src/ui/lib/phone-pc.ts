// 22.12.2026 "Use this phone as a PC" (docs/PHONE_RUNTIME.md, stage 1; the website's full Android app only): the app sets up a small Linux
// inside itself, runs Autark's runtime there and lets it join this company as one more PC of the person. The app owns the switch
// and says how it stands in codes and numbers (apps/android phonepc/PhonePc.state); here they become words, and Settings ›
// Devices shows the row (settings/PhonePcRow.tsx). page → app {t:'phonePc'} (ask), {on:true, code?}, {on:false}, {remove:true},
// {licences:true}, {get:'claude'} (or another of PHONE_CLIS); app → page {t:'phonePc', …PhonePcState} (replayed). The join code goes over the app's port and nowhere else.
// Owns: the signal, reading the app's message, the words for every state. Never: makes a join code or removes a device (the row does).

import { signal } from '@preact/signals';
import type { Device } from '../../shared/model/devices.ts';
import { PHONE_CLIS, type PhoneCli } from '../../shared/model/providers.ts';
import { isAndroidApp } from '../pwa/native.ts';
import { onNative, sendNative } from '../pwa/native-port.ts';

const STATES = ['off', 'setup', 'starting', 'joining', 'on', 'again', 'failed', 'removing'] as const;
type Phase = typeof STATES[number];

const PROGRAM_STATES = ['missing', 'downloading', 'unpacking', 'there', 'failed'] as const;
/** `fetchMb`, `keepMb`: what getting it takes; `done` of `total` bytes (0: not known yet); `error`: why it failed, in the runtime's words. */
export interface PhoneProgram { state: typeof PROGRAM_STATES[number]; done: number; total: number; fetchMb: number; keepMb: number; error?: string }

export interface PhonePcState {
  /** This phone's processor can run it. */
  available: boolean;
  /** The person's switch; `phase` is what became of it. */
  on: boolean;
  phase: Phase;
  /** It joined once: switching on needs no code. */
  joined: boolean;
  /** False: this phone is a PC of another of its companies, and it is one of one company only. */
  here: boolean;
  /** Its Linux is on the phone already: nothing is fetched. */
  installed: boolean;
  fetchMb: number; keepMb: number;
  /** What the PC is called in the devices list, "Galaxy S23 (Linux)". */
  name: string;
  /** This phone's own device id when it was switched on – its PC names it (DeviceCaps.onPhone). */
  phone?: string;
  /** The company that lives on this phone itself (started without a PC), by the app's id; '': one that is here and in no list any more. */
  own?: string;
  /** Why it failed or waits: offline, download, space, processor, packages, code, join, key, hangs, killed, ended, other. */
  why?: string;
  detail?: string;
  step?: string;
  percent?: number;
  neededMb?: number; freeMb?: number;
  /** Milliseconds until it tries again. */
  pause?: number;
  /** What the plans need in its Linux, while it runs: fetched there only when the person asks (stage 3). An older app or runtime names fewer or none. */
  programs: Readonly<Partial<Record<PhoneCli, PhoneProgram>>>;
}

/** Null before the app said it (or without the app, an older one, or the one from Google Play). */
export const phonePc = signal<PhonePcState | null>(null);
let listening = false;

const number = (value: unknown): number | undefined => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined);
const text = (value: unknown, length: number): string | undefined => (typeof value === 'string' && value.trim() ? value.trim().slice(0, length) : undefined);
const mb = (bytes: number | undefined): number | undefined => (bytes === undefined ? undefined : Math.floor(bytes / 1024 / 1024));

function readPrograms(all: unknown): PhonePcState['programs'] {
  const read = (id: PhoneCli): PhoneProgram | undefined => {
    const one = (all as Partial<Record<string, Record<string, unknown>>> | null | undefined)?.[id];
    if (!one || !PROGRAM_STATES.includes(one.state as PhoneProgram['state'])) return undefined;
    const error = text(one.error, 300);
    return { state: one.state as PhoneProgram['state'], done: number(one.done) ?? 0, total: number(one.total) ?? 0, fetchMb: number(one.fetchMb) ?? 0, keepMb: number(one.keepMb) ?? 0, ...(error ? { error } : {}) };
  };
  return Object.fromEntries(PHONE_CLIS.flatMap((id) => { const one = read(id); return one ? [[id, one]] : []; }));
}

/** The app's message as the row's state; null for anything else. */
export function readPhonePc(msg: Record<string, unknown>): PhonePcState | null {
  if (typeof msg.on !== 'boolean' || typeof msg.available !== 'boolean' || !STATES.includes(msg.state as Phase)) return null;
  const total = number(msg.total), done = number(msg.done);
  return {
    available: msg.available, on: msg.on, phase: msg.state as Phase,
    joined: msg.joined === true, here: msg.here !== false, installed: msg.installed === true,
    fetchMb: number(msg.fetchMb) ?? 0, keepMb: number(msg.keepMb) ?? 0, name: text(msg.name, 60) ?? 'Phone (Linux)',
    phone: text(msg.phone, 80), why: text(msg.why, 20), detail: text(msg.detail, 200), step: text(msg.step, 20),
    percent: total && done !== undefined ? Math.min(100, Math.floor(100 * done / total)) : undefined,
    neededMb: mb(number(msg.needed)), freeMb: mb(number(msg.free)), pause: number(msg.pause),
    programs: readPrograms(msg.programs), ...(typeof msg.own === 'string' ? { own: msg.own.slice(0, 80) } : {}),
  };
}

/** The phone's switch for Settings, or null where this page is not in an app that has it. */
export function usePhonePc(): PhonePcState | null {
  if (!isAndroidApp()) return null;
  if (!listening) {
    listening = true;
    onNative('phonePc', (msg) => { const state = readPhonePc(msg); if (state) phonePc.value = state; });
    sendNative({ t: 'phonePc' });
  }
  return phonePc.value;
}

/** Turns it on, with a fresh join code unless it is in the company already. False without a port. */
export const startPhonePc = (code?: string): boolean => sendNative({ t: 'phonePc', on: true, ...(code ? { code } : {}) });
/** It stops; its Linux, the agents' files and its place in the company stay. */
export const stopPhonePc = (): boolean => sendNative({ t: 'phonePc', on: false });
/** Out of the company, and all of it off this phone. */
export const removePhonePc = (): boolean => sendNative({ t: 'phonePc', remove: true });
/** Fetches a plan's program into its Linux. */
export const getPhoneProgram = (id: PhoneCli): boolean => sendNative({ t: 'phonePc', get: id });
export const showPhonePcLicences = (): boolean => sendNative({ t: 'phonePc', licences: true });

type Listed = Pick<Device, 'id' | 'kind' | 'status' | 'caps' | 'user'>;

/** Its entry in the devices list. A PC says itself on which phone it is, so it counts only as the same person's (rpc/handlers/devices.ts asks the same). */
export function phonePcDevice<T extends Listed>(state: PhonePcState, devices: readonly T[]): T | undefined {
  const phone = devices.find((device) => device.id === state.phone);
  return state.phone ? devices.find((device) => device.kind === 'pc' && device.status !== 'revoked' && device.caps.onPhone === state.phone && (!phone || device.user === phone.user)) : undefined;
}

/** It had joined, and the company's list (`devices`; undefined while it is not here) no longer has it: someone removed it on another device. */
export function removedElsewhere(state: PhonePcState, devices: readonly Listed[] | undefined): boolean {
  return state.here && state.joined && Boolean(state.phone) && devices !== undefined && (state.phase === 'on' || state.phase === 'off') && !phonePcDevice(state, devices);
}

const STEPS: Record<string, string> = { download: 'Downloading its Linux', unpack: 'Unpacking its Linux', packages: 'Installing its programs', runtime: 'Unpacking Autark' };

/** The company on the screen lives on this phone itself: it runs here whatever the phone's switch for agents says. */
export const livesHere = (state: PhonePcState | null): boolean => Boolean(state?.own) && state?.here === true;

/** Why it stopped for good, and what helps. */
function failure(state: PhonePcState): string {
  switch (state.why) {
    case 'offline': return 'No internet connection. Connect this phone, then try again.';
    case 'download': return 'The download did not arrive complete. Try again.';
    case 'space': return `Not enough free space${state.neededMb && state.freeMb !== undefined ? `: it needs ${state.neededMb} MB, ${state.freeMb} MB are free` : ''}. Free some, then try again.`;
    case 'processor': return 'This phone’s processor cannot run it.';
    case 'packages': return 'Its programs could not be installed. Try again in a few minutes.';
    case 'code': return 'Joining was interrupted. Try again.';
    case 'join': return `It could not join this company${state.detail ? `: ${state.detail.replace(/[.\s]+$/, '')}` : ''}. Try again.`;
    case 'key': return livesHere(state) ? 'This phone cannot open the key to this company’s data. Nothing was deleted. Restart the phone, then open Autark again.'
      : 'This phone cannot open the key to its stored sign-ins. Restart the phone. If that does not help, remove it here, then turn it on again.';
    case 'hangs': return 'It started and then did nothing more. Restart the phone, then try again.';
    case 'killed': return 'Android keeps ending it. Close other apps, and on Android 14 or newer also turn on “Disable child process restrictions” in Developer options. Then try again.';
    case 'ended': return 'It stopped again and again. Try again.';
    default: return `It stopped${state.detail ? `: ${state.detail.replace(/[.\s]+$/, '')}` : ''}. Try again.`;
  }
}

function waiting(state: PhonePcState): string {
  if (state.why === 'offline') return 'Waiting for a connection, then it goes on by itself';
  const minutes = Math.round((state.pause ?? 0) / 60_000);
  const what = state.why === 'ended' || state.why === 'killed' ? 'It stopped' : state.why === 'hangs' ? 'It did not answer' : 'That did not work';
  return `${what} and it tries again ${minutes < 1 ? 'in a moment' : `in ${minutes} min`}`;
}

/** The line under the switch. */
export function phonePcHint(state: PhonePcState, gone: boolean): string {
  if (!state.here) {
    if (state.own === undefined) return 'Agents of another of your companies run here. Open that company to turn it off.';
    return state.own ? 'Another of your companies lives on this phone, and a phone has room for one.' : 'A company that lives on this phone is closed. Open it with “Add a company”.';
  }
  if (!state.available) return 'This phone’s processor cannot run it (it needs a 64-bit one).';
  if (gone) return 'It was removed from this company on another device. Remove it here too, then you can turn it on again.';
  switch (state.phase) {
    case 'setup': return `${STEPS[state.step ?? ''] ?? 'Setting up its Linux'}${state.percent === undefined ? '' : ` · ${state.percent} %`}`;
    case 'starting': return 'Starting';
    case 'joining': return 'Joining this company';
    case 'on': return livesHere(state) ? 'This company lives on this phone and works here, also while the app is in the background. After a restart of the phone it is back once you unlock it.'
      : `On as “${state.name}”, also while the app is in the background or your PC is off. After a restart of the phone it is back once you unlock it.`;
    case 'again': return waiting(state);
    case 'failed': return failure(state);
    case 'removing': return 'Removing it';
    default: return state.joined ? 'Off. Its files stay on this phone.' : 'It joins your company as one more PC. Agents work in it, also while your other PCs are off';
  }
}

/** The question before the first switching on: what is fetched, what it takes and what the person gets. */
export function phonePcQuestion(state: PhonePcState): { title: string; body: string } {
  const cost = state.installed ? 'Its Linux is on this phone already.' : `The app downloads about ${state.fetchMb} MB and keeps ${state.keepMb} MB on this phone.`;
  return {
    title: 'Use this phone as a PC?',
    body: `${cost} It joins this company as one more PC, “${state.name}”, and agents can run commands and keep files in its Linux. Their commands run with the app’s own rights: they can reach what Autark keeps on this phone, also for your other companies. While they work it uses more battery.`,
  };
}

/** It is on this phone and may be the PC of that company: `open` is the company on the screen, the only one the app names it for. */
export function phonePcMayGo(open: boolean): boolean {
  const state = usePhonePc();
  return Boolean(state && (state.installed || state.joined) && state.here === open);
}

/** `company` lives on this phone: before it is deleted the app itself asks, and says whether there is another copy. */
export const phonePcOwns = (company: string): boolean => phonePc.value?.own === company;

/** The question before it goes. `stays`: its entry in the devices list will still be there – nobody here may remove it ('ceo'), or no PC answers to be told (28.12.2026: it stood there and nothing said why). */
export function phonePcGoodbye(stays?: 'ceo' | 'away'): { title: string; body: string } {
  return {
    title: 'Remove it from this phone?',
    body: `Its Linux and every file agents kept in it are deleted.${stays === 'ceo' ? ' Its entry under Devices stays until a CEO removes it there.' : stays === 'away' ? ' No PC answers now, so its entry under Devices stays until you remove it there.' : ' It leaves this company.'}`,
  };
}
