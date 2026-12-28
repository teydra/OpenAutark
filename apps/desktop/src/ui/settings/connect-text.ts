// Texts of Settings › Devices (DevicesGroup.tsx, connect-rows.tsx, connect-incoming.tsx – also the first run's card).
// identity-sync P5 (30.11.2026, one pairing flow, two codes): codes in groups of three; what the "Enter a code" field
// holds (typed digits or the QR's link, the ninth digit checked before anything is sent); the Company ID and My ID rows'
// hints with the meeting server's state; what this device's own request shows while it runs and once it ended (the code to
// type on the device that answered: "Type this code on Tower", "Joining Dojo as a device of Anna" with four digits; beside
// eight stands no word of that device, only "Type this code on your other device"; an older device there shows the code
// itself, and this one asks for it); the words of a device asking here ("Adds Pixel 8 as Anna's device", "waits on Tower")
// and what its code field holds. Texts say "a device", never one device as the main one.
// Also the two lines of each device row (2.1.163): `deviceState`, whether it is connected and else when it was seen (B-084 a
// phone's dot, Sicher-Runde 19.11.2026 a PC that said goodbye, 23.12.2026 a PC that is on with Autark closed), and the quiet `deviceFacts`; whose it is stands above the row
// (device-people.ts); G 22.11.2026 its round trip; the Notifications row of a phone or browser,
// "Delete from this phone". 2.1.87: the "Join code" rows (a code for a cloud PC, each made code's state).
// Owns: these pure formatters (test/unit/devices/connect-text.test.ts, test/unit/ui/push-hint.test.ts). Never: RPC or rendering.

import type { FolderMember, FolderVersion, FolderView } from '../../shared/model/folders.ts';
import type { DeviceGift } from '../../shared/api/methods-devices.ts';
import { LINK_STALE_MS, type Device, type DeviceElsewhere } from '../../shared/model/devices.ts';
import { codeDigits, validRemoteId, type InviteView, type RemoteIncoming, type RemoteOutgoing } from '../../shared/model/remote.ts';
import { PHONE_IN_USE_MS } from '../../shared/model/device-stale.ts';
import { SCAN_START } from '../../shared/person/scan-code.ts';
import type { RelayState } from '../../shared/model/relay.ts';
import { pairText, readPairCode } from '../../shared/company/codes.ts';
import { fileSize } from '../lib/format.ts';
import type { PushStatus } from '../pwa/install.ts';
import { pcTitle } from './place.ts';

/** How long after its last request a paired phone still counts as in use (its dot is green). */
export { PHONE_IN_USE_MS };
export { heldHint, keepBody } from './held-text.ts';

/** "482 913 076" / "482 913". */
export function groupDigits(value: string): string {
  return value.replace(/\D/g, '').replace(/(\d{3})(?=\d)/g, '$1 ');
}

// ------------------------------------------------------------------ "Enter a code"

/** The field as it shows while typing: digits in groups of three (at most nine); a pasted link stays as it is. */
export function typedCode(value: string): string {
  return /^[\d\s-]*$/.test(value) ? groupDigits(value.replace(/\D/g, '').slice(0, 9)) : value;
}

/** The code a person's own device shows for a new device of theirs (My ID): it is scanned there and joins no company. */
const MY_ID_CODE = 'This code belongs to a My ID.';

/**
 * What the field holds: `code` once it is whole, as it is sent – the 9 digits, typed in groups (spaces or dashes), or the
 * QR's link when it names the company; `problem` when it cannot be one (nothing while it is incomplete).
 */
export function readCode(value: string): { code?: string; problem?: string } {
  if (value.trim().startsWith(SCAN_START)) return { problem: MY_ID_CODE };
  if (/\/pair\b/.test(value)) {
    try { return { code: pairText(readPairCode(value)) }; } catch (error) { return { problem: (error as Error).message }; }
  }
  const digits = value.trim().replace(/[\s-]/g, '');
  if (!/^\d*$/.test(digits)) return { problem: 'A code has 9 digits – or paste the link of its QR' };
  if (digits.length < 9) return {};
  if (digits.length > 9) return { problem: 'A code has 9 digits' };
  return validRemoteId(digits) ? { code: digits } : { problem: 'A digit is off – check the code' };
}

/** "+" › Connect to an existing company (shell/LocalProfile.tsx): where the code to type stands. */
export const FIND_CODE_HINT = 'It stands in Settings › Devices on a device of that company. The link of its QR works too.';
/** The "Enter a code" row's hint while nothing runs. */
export const ENTER_CODE_HINT = 'A Company ID, or a person’s My ID to join as one of their devices';

/** The Company ID and My ID rows (each with its QR on show and Copy). */
export const COMPANY_ID_HINT = 'For new people – they scan it or type the number on their device';
export const MY_ID_HINT = 'For more devices of the same person – your own phone or PC';
/** Settings › Devices: these codes are for others; entering one is elsewhere. */
export const OWN_CODES_HINT = 'These are the codes of this company, for others to enter. To connect to another company, click + in the profile menu.';
/** What the two IDs are, in one line each place that shows them: Devices, Team's "+" and a person's "Add a device". */
export const IDS_HELP = 'Company ID is for new people. My ID is for more devices of the same person.';
export const ADD_PERSON_HELP = 'A new person scans this QR or types the Company ID on their device. Their request shows up here – accept it with the code their device shows.';
export const ADD_DEVICE_HELP = 'Another phone or PC of the same person scans this QR or types My ID. Its request shows up here – accept it with the code it shows.';
export const ADD_DEVICE_ROW = 'Another phone or PC of yours – it uses My ID';
export const TEAM_ADD_HELP = 'New people join with the Company ID (+). More devices of the same person join with that person’s My ID – open your own entry.';
export const PRIVACY_URL = 'https://openautark.com/privacy/#meeting-server';

// ------------------------------------------------------------------ join codes (2.1.87, InviteRows.tsx)

/** The "Join code" row: what a CEO's code makes (a member "Cloud PC"), and what a member's makes (one more own device). */
export const joinCodeHint = (ceo: boolean): string => `For a PC with nobody at it, such as a cloud VM: it joins with the code, nobody accepts. Works once, for 30 minutes. ${ceo
  ? 'It joins as the member “Cloud PC”: agents work there, it gets no secrets and no CEO chats.'
  : 'It joins as one more device of yours.'}`;
/** Under the command once a code is made: it shows only now. */
export const JOIN_MADE_HINT = 'Shown only now. Run it on the cloud PC (Linux x64, Node.js 22.16 or newer); with Autark there already: AUTARK_JOIN=<code> autark-runtime. This device must stay on until it joined.';

const INVITE_STATE: Record<InviteView['status'], string> = { open: 'Open', used: 'Used', expired: 'Expired', revoked: 'Revoked' };

/** A join code's row hint: "Open until 14:32 · 2 wrong tries", "Used 14:05", "Expired 14:32", "Revoked 14:10". */
export function inviteHint(invite: InviteView, time: (at: number) => string, now = Date.now()): string {
  const status = invite.status === 'open' && invite.expiresAt <= now ? 'expired' : invite.status;
  const at = status === 'open' ? `until ${time(invite.expiresAt)}` : time(status === 'used' ? invite.usedAt ?? invite.expiresAt : status === 'revoked' ? invite.revokedAt ?? invite.expiresAt : invite.expiresAt);
  const tries = invite.wrongTries ? `${invite.wrongTries} wrong ${invite.wrongTries === 1 ? 'try' : 'tries'}` : '';
  return [`${INVITE_STATE[status]} ${at}`, invite.role === 'own' ? 'own device' : 'member', tries].filter(Boolean).join(' · ');
}

/** An ID row's hint with how other devices find this one: through the meeting server, or only on this network. */
export function idHint(relay: RelayState | undefined, findable: boolean | undefined, base: string): string {
  if (findable === false) return 'This device takes no join requests (settings.json devices.findable)';
  if (!relay) return base;
  if (relay.status === 'connected') return `${base} · meeting server connected`;
  if (relay.status === 'off') return `${base} · only this network (meeting server off)`;
  // 'error' retries: its own reason ("The meeting server refused this PC" …), lower-cased inside the brackets.
  const why = relay.status === 'connecting' ? 'meeting server connecting…' : relay.error ? relay.error.charAt(0).toLowerCase() + relay.error.slice(1) : 'meeting server not reachable';
  return `${base} · only this network for now (${why})`;
}

/** What this device's own request shows in the place of "Enter a code" – while it runs, and once it ended until Close. */
export interface JoinLine {
  title: string;
  hint: string;
  tone?: 'ok' | 'error';
  /** The code to type on the device that answered: 4 digits, or 8 after a typed ID. An older one shows the same 4 instead. */
  code?: string;
  /** That device is an older one: the person types the 4 digits it shows. */
  check?: true;
  /** confirm: Yes / Cancel (an agent asked first); cancel: it runs; close: it ended. */
  act: 'confirm' | 'cancel' | 'close';
}

/** "Dojo" or "Dojo as a device of Anna" – what the code joins, as the answering device named it. */
function joins(out: Pick<RemoteOutgoing, 'kind' | 'company' | 'person'>): string {
  const company = out.company?.trim() || 'the company';
  return out.kind === 'personal' ? `${company} as a device of ${out.person?.trim() || 'the person whose My ID you entered'}` : company;
}

const because = (reason: string | undefined): string => (reason?.trim() ? `: ${reason.trim()}` : '');
/** A reason's first sentence says what happened, the rest what to do. */
const twoParts = (reason: string | undefined): string[] => /^(.+?)\. ([A-Z].*)$/s.exec(reason?.trim() ?? '')?.slice(1) ?? [];

export function joinLine(out: RemoteOutgoing): JoinLine {
  switch (out.status) {
    case 'confirm': return { title: `An agent asks to join ${joins(out)} with this device`, hint: 'Say yes only if this device should join – the code shows after it', act: 'confirm' };
    case 'waiting': return out.check ? {
      title: 'Which code does your other device show?',
      hint: 'Type the 4 digits you see there. Does it ask for a code instead, or show none? Then cancel and scan the QR code.',
      check: true, act: 'cancel',
    } : out.types && codeDigits(out.code).length === 8 ? {
      title: 'Type this code on your other device', hint: 'There, open Settings › Devices and type it beside this device', code: out.code, act: 'cancel',
    } : {
      title: out.code && out.types ? `Type this code on ${out.name}` : out.kind ? `Joining ${joins(out)}` : `Looking for ${groupDigits(out.typed)}…`,
      hint: out.invite ? 'Joining with a join code – nobody needs to accept' : out.code ? out.types ? `Joining ${joins(out)}` : `Now press Accept on ${out.name} where it shows this code` : 'Asking a device of the company…',
      ...(out.code ? { code: out.code } : {}), act: 'cancel',
    };
    case 'accepted': return { title: `Joined ${joins(out)}`, hint: 'This device is part of the company now', tone: 'ok', act: 'close' };
    case 'declined': {
      const [what = '', then] = twoParts(out.reason);
      if (what.startsWith('The other device did not accept')) return { title: what, hint: then ?? '', tone: 'error', act: 'close' }; // this device's own words
      return { title: `Not accepted${because(out.reason)}`, hint: 'A device of the company declined this one', tone: 'error', act: 'close' };
    }
    case 'expired': return { title: out.reason?.trim() || 'Nobody accepted in time', hint: 'Enter the code again and accept within a few minutes', tone: 'error', act: 'close' };
    case 'cancelled': return { title: 'Cancelled', hint: ENTER_CODE_HINT, act: 'close' };
    default: {
      const [what, then] = twoParts(out.reason);
      return { title: `Could not join${because(what ?? out.reason)}`, hint: then ?? 'Check the code, and that a device of the company is on', tone: 'error', act: 'close' };
    }
  }
}

/** Under "Join as": whom this device joins as. Only with the company's list here (not while eight digits show) does it say that a name is new. */
export function joinAsHint({ myName, people }: Pick<RemoteOutgoing, 'myName' | 'people'>): string {
  if (!myName) return people ? 'Pick yourself, or type a new name' : 'Type your name';
  return !people || people.some((name) => name.toLowerCase() === myName.toLowerCase()) ? myName : `${myName} (new person)`;
}

const DEVICE_WORD: Record<RemoteIncoming['deviceKind'], string> = { pc: 'PC', phone: 'Phone', web: 'Browser' };

/** A device asking here: "Pixel 8 asks to join" · "Adds Pixel 8 as Anna’s device · Phone · waits on Tower" (`adds`: acceptDeviceLine). */
export function incomingWords(request: Pick<RemoteIncoming, 'deviceKind' | 'name' | 'via'>, adds: string): { label: string; hint: string } {
  const hint = [adds, DEVICE_WORD[request.deviceKind] ?? 'Device', request.via ? `waits on ${request.via.name}` : ''];
  return { label: `${request.name} asks to join`, hint: hint.filter(Boolean).join(' · ') };
}

/** In the row after a wrong code, also when the new device found the last four wrong and the row came back (`left`: tries). */
export const wrongCodeLine = (left: number): string => `That was not the right code. Type all of it again. ${left === 1 ? '1 try' : `${left} tries`} left.`;
/** The code field while typing or after a paste: the digits alone, at most eight, in groups of four. */
export const typedDigits = (value: string): string => codeDigits(value).slice(0, 8).replace(/(\d{4})(?=\d)/, '$1 ');
/** The field holds a whole code: eight digits, or four from a device that did not say it shows eight. */
export const wholeCode = (request: Pick<RemoteIncoming, 'digits'>, typed: string): boolean =>
  codeDigits(typed).length === 8 || (codeDigits(typed).length === 4 && request.digits !== 8);

/** Accept says what it does: "Adds Pixel 8 as Anna’s device", or for a new person the joining device named (`fresh`): "Adds Pixel 8 for a new person, Anna". */
export function acceptDeviceLine(request: { name: string; user?: { name: string } | undefined }, fresh?: string): string {
  const device = request.name.trim() || 'this device';
  if (!request.user && fresh) return `Adds ${device} for a new person, ${fresh}`;
  return `Adds ${device} as ${request.user?.name.trim() || 'this person'}’s device`;
}

/** In Accept's place while a Company ID join names nobody (2.1.83): the joining device picks its person first. */
export const waitsForNameLine = (device: string): string => `${device.trim() || 'That device'} has not said who joins yet. On it, pick a person under Join as or type a new name – then accept here.`;

/** Under Accept when a phone came with the Company ID: it makes a new person, the own phone takes the other code. */
export const OWN_PHONE_HINT = 'Your own phone? Decline and scan My ID on it instead – it then uses your account.';

/** Under Accept when a Company ID join named someone who is in the company already: the name is only that device's word. */
export const existingPersonHint = (name: string): string => `It then opens everything ${name.trim()} can open here. Accept only if it is ${name.trim()}’s device.`;

// ------------------------------------------------------------------ device rows

/** The older rows of a pairing phone that Accept would end for the person picked ('' = me): same name, that person's. */
export function replaceable(replaces: RemoteIncoming['replaces'], picked: string): NonNullable<RemoteIncoming['replaces']> {
  return (replaces ?? []).filter((row) => (row.personId ?? '') === picked);
}

/** "Replace the old samsung SM-G960U (last used 09:16)" – with several: "Replace the 3 old …" and the latest time. */
export function replaceText(older: NonNullable<RemoteIncoming['replaces']>, time: (at: number) => string): string {
  const last = Math.max(0, ...older.map((row) => row.lastSeenAt ?? 0));
  const when = last ? ` (last used ${time(last)})` : '';
  return older.length === 1 ? `Replace the old ${older[0]!.name}${when}` : `Replace the ${older.length} old ${older[0]!.name}${when}`;
}

/** A paired phone's dot: 'online' while it was used in the last minutes. */
export function phoneDot(device: { lastSeenAt?: number }, now = Date.now()): 'online' | 'offline' {
  return device.lastSeenAt !== undefined && now - device.lastSeenAt < PHONE_IN_USE_MS ? 'online' : 'offline';
}

/** B-084: the Notifications row inside the Android app (the app shows them; Android's own settings turn them off). */
export const ANDROID_APP_NOTIFY = 'The Autark app shows new messages itself · turn them off in Android’s settings for Autark';

export const FULL_VERSION_HINT = 'With your permission, your AI can read the screen, tap and type on this phone';

/** The iPhone app's "AI data use" row: the app shows what goes to AI providers, and the consent can be given or withdrawn there. */
export const AI_CONSENT_HINT = 'What this iPhone may send to the AI providers connected in your Autark';

/** The "Delete from this phone" row (Settings › Devices › This phone). `pc`: this phone is a PC of the company too, and that goes with it (PhonePc.forget); `again`: the app can offer it again; `own`: the company lives on this phone, so this deletes it. */
export const forgetHint = (pc: boolean, again: boolean, own = false): string => (own ? 'This company lives on this phone: deleting it here deletes the company, with its agents, chats and files. The app asks first.' : [
  'This phone leaves this company; your other devices keep it.', pc ? 'Its Linux goes too, with every file agents kept in it.' : '',
  again ? 'You can add it again with one tap.' : 'Joining again needs a code and Accept on a device of the company.',
].filter(Boolean).join(' '));

/**
 * The hint under "Notifications" on a phone or browser: what reaches it once on (a person of the organisation: the new
 * messages of their chats – pwa/person-push.ts; the owner's phone: to-dos and blockers, replies when it may chat), or why it
 * cannot be turned on. Undefined while off or not yet read. `iosTab`: the iPhone app opened in a Safari tab, where iOS
 * gives web pages no notifications – they work in the Home Screen app, which keeps its own pairing. `androidApp`: B-084 –
 * inside the Android app the app itself shows them (its WebView has no web push), whatever the browser status says.
 * Inside either native app browser install/permission instructions never apply.
 */
export function pushHint(status: PushStatus | undefined, who: { person: boolean; chat: boolean; iosTab?: boolean; androidApp?: boolean; nativeApp?: boolean }): string | undefined {
  if (who.androidApp) return ANDROID_APP_NOTIFY;
  if (who.nativeApp) return 'Manage notification permission in iPhone Settings for Autark';
  if (status === 'on') return who.person ? 'New messages in your chats reach this phone' : who.chat ? 'To-dos, blockers and replies reach this phone' : 'To-dos and blockers reach this phone';
  if (status === 'blocked') return 'Blocked for this site in the browser settings';
  if (status === 'unsupported' && who.iosTab) return 'On iPhone: Share › Add to Home Screen, open Autark there and connect again; notifications work in the Home Screen app';
  if (status === 'unsupported') return 'This browser cannot show notifications';
  if (status === 'insecure') return 'Needs HTTPS – open the app through an HTTPS address';
  return undefined;
}

/** An update that has not brought its PC back after this long did not land (the installer's own wait is far shorter). */
export const UPDATE_BACK_MS = 20 * 60_000;

/** What a PC that said goodbye is doing now ("App closed · 14:02"); '' while it is online or said nothing. */
export function awayText(device: Pick<Device, 'away' | 'status'>, time: (at: number) => string, now = Date.now()): string {
  const away = device.status === 'online' ? undefined : device.away;
  if (!away) return '';
  if (away.reason === 'update') return now - away.at < UPDATE_BACK_MS ? `Updating… · since ${time(away.at)}` : `Not back after its update · ${time(away.at)}`;
  if (away.reason === 'session-end') return `Signed out or shut down · ${time(away.at)}`;
  return `${away.rests ? 'Resting' : 'App closed'} · ${time(away.at)}`;
}

/** When a phone or browser was last in contact: its last sign-in to the PC that answers, or the newest answer over the connection it still holds (`link`). */
const contactAt = (device: Pick<Device, 'lastSeenAt' | 'link'>): number => Math.max(device.lastSeenAt ?? 0, device.link?.at ?? 0);

/** A device row's first line: its dot (settings.css .dot) and its words. */
export interface DeviceState { dot: 'online' | 'connecting' | 'offline'; text: string }

/**
 * "Connected now", "Last seen 14:02", "App closed · 14:02". `here`: this page runs on it, so it is connected exactly while the
 * page is (`open`). `waiting`: this PC was heard just now, only Autark is closed there (device-start.ts).
 */
export function deviceState(device: Device, time: (at: number) => string, page: { here?: boolean; open?: boolean; now?: number; waiting?: boolean } = {}): DeviceState {
  const now = page.now ?? Date.now();
  // Round 16: a link that looks fine while its data lags (devices/sync/health.ts behindSince) says so
  const behind = device.behindSince ? ` · Not up to date since ${time(device.behindSince)}` : '';
  const connected: DeviceState = { dot: 'online', text: `Connected now${behind}` };
  if (device.self) return { dot: 'online', text: 'Connected now' };
  if (device.held) return { dot: 'offline', text: `On hold since ${device.held.of ?? 'another device'} was removed` };
  if (page.here) return page.open === false ? { dot: 'offline', text: 'Not connected' } : connected;
  if (device.kind !== 'pc') {
    const seen = contactAt(device);
    // its live link says it (via), never the stored status: a phone that was paired and never linked keeps 'online' there; a kept list knows nothing of now
    if (page.open !== false && (device.via || (seen && phoneDot({ lastSeenAt: seen }, now) === 'online'))) return connected;
    return { dot: 'offline', text: `${seen ? `Last seen ${time(seen)}` : 'Not seen yet'}${behind}` };
  }
  // identity-sync P2: below the version floor its link carries only its update (runtime/devices/floor.ts)
  if (device.outdated) return { dot: 'offline', text: `Older Autark${device.outdated.version ? ` ${device.outdated.version}` : ''} – update it to link` };
  const away = awayText(device, time, now);
  if (page.waiting && !device.away?.rests && device.status === 'offline' && device.away?.reason !== 'update') return { dot: 'offline', text: `On, Autark closed${device.away && device.away.reason !== 'session-end' ? ` · ${time(device.away.at)}` : ''}` };
  if (away) return { dot: 'offline', text: away };
  if (device.status === 'online') return connected;
  if (device.status === 'connecting') return { dot: 'connecting', text: 'Connecting…' };
  return { dot: 'offline', text: device.lastSeenAt ? `Last seen ${time(device.lastSeenAt)}` : 'Not reachable' };
}

/**
 * A device row's second, quiet line: what it is and how its live link runs (7-2.4: straight between the PCs or through the
 * meeting server, devices/mesh.ts via). `added`: the day it was added, said when another device has the same name.
 * Files still to come over the meeting server (16.1.4) are told here, in the quiet line: they come by themselves.
 */
export function deviceFacts(device: Device, page: { here?: boolean; added?: string } = {}): string[] {
  const what = device.kind === 'phone' ? 'Phone' : device.kind === 'browser' ? 'Browser' : device.self && !page.here ? pcTitle() : 'PC';
  const via = device.kind !== 'pc' || device.self || device.status !== 'online' || !device.via ? '' : device.via === 'tunnel' ? 'Through the meeting server' : 'Direct link';
  const files = device.waiting, waits = files ? `${files.files} ${files.files === 1 ? 'file' : 'files'} still to come (${fileSize(files.bytes)}), bit by bit or at once over a direct link` : '';
  return [what, page.added ? `Added ${page.added}` : '', via, waits].filter(Boolean);
}

/** The mark on the device this page runs on. */
export const hereMark = (kind: Device['kind']): string => (kind === 'phone' ? 'This phone' : kind === 'browser' ? 'This browser' : 'This PC');
/** Above the devices nobody is known for, once a person stands above others. */
export const NOBODYS_DEVICES = 'Other devices';
/** The closed list of the company's other users with their devices (23.12.2026). */
export const OTHER_USERS = 'Other users';
/** What the PC inside the phone it stands under is. */
export const INSIDE_THIS = 'Linux inside this phone’s Autark app, no screen or browser';

type Named = Pick<Device, 'id' | 'name' | 'kind' | 'caps' | 'status' | 'user'>;
/** 22.12.2026: a PC inside a phone's Autark app (caps.onPhone) says which phone: the list shows the two as two devices. */
export function insideHint(device: Pick<Device, 'caps'>, all: readonly Named[]): string {
  if (!device.caps.onPhone) return '';
  const phone = all.find((entry) => entry.id === device.caps.onPhone);
  return `Linux inside the Autark app${phone ? ` on ${phone.name}` : ' of a phone'}, no screen or browser`;
}
/** What Remove says of the PC inside this phone: it goes with it (rpc/handlers/devices.ts). */
export function insideGoes(device: Pick<Device, 'id' | 'kind' | 'user'>, all: readonly Named[]): string {
  const inside = device.kind === 'phone' ? all.find((entry) => entry.kind === 'pc' && entry.status !== 'revoked' && entry.caps.onPhone === device.id && entry.user === device.user) : undefined;
  return inside ? `${inside.name}, the Linux inside its Autark app, leaves with it. ` : '';
}

/** What Remove says will happen, also for the PC this page is connected to (5.1.20); comesBack goes on. app: a phone's app, which finds the next PC by itself. */
export function removeBody(device: Pick<Device, 'id' | 'kind' | 'user' | 'self'>, all: readonly Named[], app: boolean): string {
  const stops = device.self ? `Its agents stop. Nothing on it is deleted. ${app ? 'This phone goes on with another PC. ' : ''}` : '';
  return `${insideGoes(device, all)}It leaves the company on every device at once. ${stops}`.trim();
}

/** The box in Remove's question for a device of the person's own; the names of the companies stand under it, and only those are meant (24.12.2026). */
export const ALSO_REMOVE = 'Also remove it from these companies';
/**
 * What Remove says of the way back (runtime/remote/standing.ts). `where`: the person's other companies that have the device or
 * may have it – undefined while they are asked, 'unknown' when that failed, null for a device that is not the person's own. `also`: the box is ticked.
 */
export function comesBack(device: Pick<Device, 'kind' | 'self'>, where: DeviceElsewhere | 'unknown' | null | undefined, also: boolean): string {
  if (device.self || where === 'unknown') return 'To come back, it may have to be let in again on a device of the company.'; // self: another PC removes this one
  if (where === null) return 'To come back, it has to be let in again on a device of the company.';
  if (!where) return 'Checking your other companies';
  const { companies, maybe } = where;
  const still = companies.length && !also ? `This ${device.kind === 'phone' ? 'phone' : 'PC'} is still in ${listed(companies.map(({ name }) => name))}. From there it can come back with one tap.` : '';
  const look = maybe.length ? `It may be in ${listed(maybe)} too. Look there: from there it could come back with one tap.` : '';
  if (also) return [look, 'A company you have only on another PC keeps it until you remove it there.'].filter(Boolean).join(' '); // the box reaches the companies of one PC
  return [still, look].filter(Boolean).join(' ') || 'It comes back with one tap only from another company of yours that still has it. Otherwise it has to be let in again.';
}
/** Companies that were to remove it too and did not. */
export const stillIn = (device: string, companies: string[]) => ({ title: `${device} is still in ${listed(companies)}`, body: 'It could not be removed there. Open that company and remove it there.' });

/** The word on a device row whose switch "Agents may work on this device" is off (devices.commOnly), and its menu items. */
export const COMM_ONLY = 'Agents off';
export const COMM_ONLY_OFF = 'Let agents work here';

/** A device row's menu item that gives the device to another person of the company (BelongsTo.tsx), and what its form says happens. */
export const BELONGS_TO = 'Belongs to…';
const listed = (names: string[]) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);

/** "Tower and Galaxy will belong to Anna, who becomes a CEO. The person who is left will be called Kim." An invited person joins with it. */
export function giveText(gift: { devices: string[]; to: string; ceo: boolean; joins?: boolean; name?: string }): string {
  const becomes = [gift.joins ? 'joins the company' : '', gift.ceo ? 'becomes a CEO' : ''].filter(Boolean).join(' and ');
  return `${listed(gift.devices)} will belong to ${gift.to}${becomes && `, who ${becomes}`}.${gift.name ? ` The person who is left will be called ${gift.name}.` : ''}`;
}

/** "Given 14:02. Tower and Galaxy go back to Kim; Anna is a member again." */
export function giveBackText(back: NonNullable<DeviceGift['back']>, holder: string, time: (at: number) => string): string {
  const again = back.member ? `a member again${back.invited ? ' and no longer joined' : ''}` : back.invited ? 'only invited again' : '';
  return `Given ${time(back.at)}. ${listed(back.devices)} ${back.devices.length === 1 ? 'goes' : 'go'} back to ${back.to}${again && `; ${holder} is ${again}`}.`;
}

/**
 * G (22.11.2026): a device row's connection now – "45 ms", "1.2 s", "Slow connection · 450 ms" (runtime/devices/
 * link-quality.ts decides `slow`); '' while unmeasured, for a PC that is not online and for a figure older than
 * LINK_STALE_MS (a phone's kept list, device-wake.ts) – an old figure says nothing about now.
 */
export function linkHint(device: Pick<Device, 'kind' | 'status' | 'link'>, now = Date.now()): string {
  const link = device.link;
  if (!link || now - link.at > LINK_STALE_MS || (device.kind === 'pc' && device.status !== 'online')) return '';
  const time = link.rttMs < 1000 ? `${link.rttMs} ms` : `${(link.rttMs / 1000).toFixed(1)} s`;
  return link.slow ? `Slow connection · ${time}` : time;
}

// ---------------------------------------------------------------- synced folders (SyncedFolders.tsx)

const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** A state in a word or two, with the dot that goes with it (settings.css .dot). */
export interface FolderState { dot: 'online' | 'connecting' | 'pairing' | 'offline'; text: string }

/** How one device's copy stands. Only what is known is said: of a device that is away nobody knows what changed on it. */
export function memberState({ online, hold, reading, waiting, stuck }: FolderMember): FolderState {
  if (!online) return { dot: 'offline', text: 'Offline' };
  if (hold) return { dot: 'pairing', text: 'Paused' };
  if (reading !== undefined) return { dot: 'connecting', text: reading ? `Reading ${count(reading, 'file', 'files')}` : 'Getting ready' };
  if (waiting && stuck && stuck.files >= waiting) return { dot: 'pairing', text: count(waiting, 'file waits', 'files wait') };
  return waiting ? { dot: 'connecting', text: `${count(waiting, 'file', 'files')} to come` } : { dot: 'online', text: 'Up to date' };
}

/** What a device's row says under its path: why it is paused, why something does not come (unless a file's own row says it: `named`), what cannot travel from it. */
export function memberNote({ online, hold, waiting, stuck, problems }: FolderMember, named: FolderView['problems'] = []): string {
  return [
    online && hold ? hold : '',
    online && !hold && stuck && !named.some(({ why }) => why === stuck.why) ? stuck.why : '',
    (!online || hold) && waiting ? `${count(waiting, 'file', 'files')} still to come.` : '',
    problems ? `${count(problems, 'file cannot', 'files cannot')} be synced from here.` : '',
  ].filter(Boolean).join(' ');
}

/** The folder as a whole, the thing that needs the person first; "Up to date" only when every device is there and has everything. */
export function folderState({ members, conflictCount }: FolderView): FolderState {
  const names = (some: readonly FolderMember[]) => some.map(({ name }) => name).join(', ');
  const away = members.filter(({ online }) => !online);
  const paused = members.filter(({ online, hold }) => online && hold);
  const busy = members.some((one) => memberState(one).dot === 'connecting');
  const stuck = Math.max(0, ...members.filter(({ online, hold }) => online && !hold).map(({ waiting }) => waiting));
  if (conflictCount) return { dot: 'pairing', text: `${count(conflictCount, 'file', 'files')} to decide` };
  if (paused.length) return { dot: 'pairing', text: `Paused on ${names(paused)}` };
  if (busy) return { dot: 'connecting', text: 'Syncing' };
  if (stuck) return { dot: 'pairing', text: count(stuck, 'file waits', 'files wait') };
  if (away.length) return { dot: 'offline', text: `${names(away)} offline, catches up later` };
  return { dot: 'online', text: members.length === 2 ? 'Up to date on both devices' : `Up to date on all ${members.length} devices` };
}

/** The line under a folder's name: its state and how many files it holds. */
export const folderHint = (view: FolderView): string =>
  `${folderState(view).text} · ${count(Math.max(0, ...view.members.map(({ files }) => files)), 'file', 'files')}`;

/** What a conflict asks, and its versions: where each is, how big, from when. */
export function versionsHint(versions: readonly FolderVersion[], when: (ms: number) => string, size: (bytes: number) => string): string {
  return `${versions.length === 2 ? 'Two' : versions.length} versions, which one stays? · ${versions.map(({ devices, size: bytes, at, deleted }) => `${devices.join(', ')}: ${deleted ? 'deleted' : size(bytes)}, ${when(at)}`).join(' · ')}`;
}

/** The choices of a conflict: each version, and both (all) when more than one still has a file. */
export function keepWords(versions: readonly FolderVersion[]): Array<{ keep: string; label: string }> {
  const living = versions.filter(({ deleted }) => !deleted).length;
  return [
    ...versions.map(({ keep, devices, deleted }) => ({ keep, label: deleted ? 'Delete it' : `Keep ${devices.join(', ')}` })),
    ...(living > 1 ? [{ keep: 'both', label: living > 2 ? 'Keep all' : 'Keep both' }] : []),
  ];
}

export const moreConflicts = (n: number): string => `${n} more to decide after these`;
