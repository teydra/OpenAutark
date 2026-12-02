// Texts of Settings › Devices (DevicesGroup.tsx, connect-rows.tsx, connect-incoming.tsx – also the first run's card).
// identity-sync P5 (30.11.2026, one pairing flow, two codes): codes in groups of three; what the "Enter a code" field
// holds (typed digits or the QR's link, the ninth digit checked before anything is sent); the Company ID and My ID rows'
// hints with the meeting server's state; what this device's own request shows while it runs and once it ended (the
// 4-digit code both screens show, "Joining Dojo as a device of Anna"); the words of a device asking here ("as Anna's
// device" / "as a device of the company", "waits on Tower"). Texts say "a device", never one device as the main one.
// Also the hint of each device row (B-084 a phone's dot, Sicher-Runde 19.11.2026 a PC that said goodbye, G 22.11.2026 its
// round trip, 24.11.2026 refused sign-ins), the Notifications row of a phone or browser, "Forget this phone", the phone
// connection rows (F29) and the Connection group's lines (meeting server, own server, wake helper).
// Owns: these pure formatters (test/unit/devices/connect-text.test.ts, test/unit/ui/push-hint.test.ts). Never: RPC or rendering.

import { compareAppVersions, LINK_STALE_MS, type Device } from '../../shared/model/devices.ts';
import { validRemoteId, type RemoteIncoming, type RemoteOutgoing } from '../../shared/model/remote.ts';
import { relayLimitEnds, type PhoneLink, type RelayState } from '../../shared/model/relay.ts';
import { fileSize, time } from '../lib/format.ts';
import type { PushStatus } from '../pwa/install.ts';

/** How long after its last request a paired phone still counts as in use (its dot is green). */
export const PHONE_IN_USE_MS = 5 * 60_000;

/** "482 913 076" / "482 913". */
export function groupDigits(value: string): string {
  return value.replace(/\D/g, '').replace(/(\d{3})(?=\d)/g, '$1 ');
}

// ------------------------------------------------------------------ "Enter a code"

/** The 9 digits a field holds: typed in groups (spaces or dashes) or the QR's link (https://openautark.com/pair/#482913076). */
export function codeDigits(value: string): string {
  const link = /\/pair\/?#(\d{9})(?!\d)/.exec(value);
  return link ? link[1] : value.trim().replace(/[\s-]/g, '');
}

/** The field as it shows while typing: digits in groups of three (at most nine); a pasted link stays as it is. */
export function typedCode(value: string): string {
  return /^[\d\s-]*$/.test(value) ? groupDigits(value.replace(/\D/g, '').slice(0, 9)) : value;
}

/** What the field holds: `digits` once it is a whole code; `problem` when it cannot be one (nothing while it is incomplete). */
export function readCode(value: string): { digits?: string; problem?: string } {
  const digits = codeDigits(value);
  if (!/^\d*$/.test(digits)) return { problem: 'A code has 9 digits – or paste the link of its QR' };
  if (digits.length < 9) return {};
  if (digits.length > 9) return { problem: 'A code has 9 digits' };
  return validRemoteId(digits) ? { digits } : { problem: 'A digit is off – check the code' };
}

/** The "Enter a code" row's hint while nothing runs. */
export const ENTER_CODE_HINT = 'A Company ID, or a person’s My ID to join as one of their devices';

/** The Company ID and My ID rows (each with Copy and its QR on demand). */
export const COMPANY_ID_HINT = 'A new device enters it to join the company';
export const MY_ID_HINT = 'Your other devices enter it, or scan its QR, to join as yours';
export const NEW_COMPANY_ID_HINT = 'Only after someone left on bad terms: the whole company gets a new ID, the old one stops working';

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
  /** The 4-digit code both screens show (once the exchange made it). */
  code?: string;
  /** confirm: Yes / Cancel (an agent asked first); cancel: it runs; close: it ended. */
  act: 'confirm' | 'cancel' | 'close';
  /** "Your name" – the name this device proposes for its person (a Company ID join, while it waits). */
  name?: true;
}

/** "Dojo" or "Dojo as a device of Anna" – what the code joins, as the answering device named it. */
function joins(out: Pick<RemoteOutgoing, 'kind' | 'company' | 'person'>): string {
  const company = out.company?.trim() || 'the company';
  return out.kind === 'personal' ? `${company} as a device of ${out.person?.trim() || 'the person whose My ID you entered'}` : company;
}

const because = (reason: string | undefined): string => (reason?.trim() ? `: ${reason.trim()}` : '');

export function joinLine(out: RemoteOutgoing): JoinLine {
  switch (out.status) {
    case 'confirm': return { title: `An agent asks to join ${joins(out)} with this device`, hint: 'Say yes only if this device should join – the code shows after it', act: 'confirm' };
    case 'waiting': return {
      title: out.kind ? `Joining ${joins(out)}` : `Looking for ${groupDigits(out.typed)}…`,
      hint: out.code ? 'Accept on a device of the company when it shows the same code' : 'Asking a device of the company…',
      ...(out.code ? { code: out.code } : {}), act: 'cancel', ...(out.kind === 'company' ? { name: true as const } : {}),
    };
    case 'accepted': return { title: `Joined ${joins(out)}`, hint: 'This device is part of the company now', tone: 'ok', act: 'close' };
    case 'declined': return { title: `Not accepted${because(out.reason)}`, hint: 'A device of the company declined this one', tone: 'error', act: 'close' };
    case 'expired': return { title: out.reason?.trim() || 'Nobody accepted in time', hint: 'Enter the code again and accept within a few minutes', tone: 'error', act: 'close' };
    case 'cancelled': return { title: 'Cancelled', hint: ENTER_CODE_HINT, act: 'close' };
    default: return { title: `Could not join${because(out.reason)}`, hint: 'Check the code, and that a device of the company is on', tone: 'error', act: 'close' };
  }
}

const DEVICE_WORD: Record<RemoteIncoming['deviceKind'], string> = { pc: 'PC', phone: 'Phone', web: 'Browser' };

/** A device asking here: "Pixel 8 asks to join" · "Phone · as Anna's device · waits on Tower". */
export function incomingWords(request: Pick<RemoteIncoming, 'kind' | 'deviceKind' | 'name' | 'via' | 'user'>): { label: string; hint: string } {
  const as = request.kind === 'personal' ? `as ${request.user?.name.trim() || 'a person'}’s device` : 'as a device of the company';
  const hint = [DEVICE_WORD[request.deviceKind] ?? 'Device', as, request.via ? `waits on ${request.via.name}` : '', 'accept only if it shows this code'];
  return { label: `${request.name} asks to join`, hint: hint.filter(Boolean).join(' · ') };
}

// ------------------------------------------------------------------ device rows

/** A paired phone's dot: 'online' while it was used in the last minutes. */
export function phoneDot(device: { lastSeenAt?: number }, now = Date.now()): 'online' | 'offline' {
  return device.lastSeenAt !== undefined && now - device.lastSeenAt < PHONE_IN_USE_MS ? 'online' : 'offline';
}

/** B-084: the Notifications row inside the Android app (the app shows them; Android's own settings turn them off). */
export const ANDROID_APP_NOTIFY = 'The Autark app shows new messages itself · turn them off in Android’s settings for Autark';

/** B-084: the "Forget this phone" row (Settings › Devices › This phone). */
export const FORGET_HINT = 'Signs this phone out of this company · joining again needs a code and Accept on a device of the company';

/**
 * The hint under "Notifications" on a phone or browser: what reaches it once on (a person of the organisation: the new
 * messages of their chats – pwa/person-push.ts; the owner's phone: to-dos and blockers, replies when it may chat), or why it
 * cannot be turned on. Undefined while off or not yet read. `iosTab`: the iPhone app opened in a Safari tab, where iOS
 * gives web pages no notifications – they work in the Home Screen app, which keeps its own pairing. `androidApp`: B-084 –
 * inside the Android app the app itself shows them (its WebView has no web push), whatever the browser status says.
 */
export function pushHint(status: PushStatus | undefined, who: { person: boolean; chat: boolean; iosTab?: boolean; androidApp?: boolean }): string | undefined {
  if (who.androidApp) return ANDROID_APP_NOTIFY;
  if (status === 'on') return who.person ? 'New messages in your chats reach this phone' : who.chat ? 'To-dos, blockers and replies reach this phone' : 'To-dos and blockers reach this phone';
  if (status === 'blocked') return 'Blocked for this site in the browser settings';
  if (status === 'unsupported' && who.iosTab) return 'On iPhone: Share › Add to Home Screen, open Autark there and connect again; notifications work in the Home Screen app';
  if (status === 'unsupported') return 'This browser cannot show notifications';
  if (status === 'insecure') return 'Needs HTTPS – open the app through an HTTPS address';
  return undefined;
}

const STATUS_TEXT: Partial<Record<Device['status'], string>> = { online: 'Online', connecting: 'Connecting…', offline: 'Not reachable' };
/** An update that has not brought its PC back after this long did not land (the installer's own wait is far shorter). */
export const UPDATE_BACK_MS = 20 * 60_000;

/** What a PC that said goodbye is doing now ("App closed · 14:02"); '' while it is online or said nothing. */
export function awayText(device: Pick<Device, 'away' | 'status'>, time: (at: number) => string, now = Date.now()): string {
  const away = device.status === 'online' ? undefined : device.away;
  if (!away) return '';
  if (away.reason === 'update') return now - away.at < UPDATE_BACK_MS ? `Updating… · since ${time(away.at)}` : `Not back after its update · ${time(away.at)}`;
  if (away.reason === 'session-end') return `Signed out or shut down · ${time(away.at)}`;
  return `App closed · ${time(away.at)}`;
}

/** "PC · Employee · Anna · Online", "PC · App closed · 14:02", "Phone · Last used 09:12", "This PC". */
export function deviceHint(device: Device, personName: (id: string) => string | undefined, time: (at: number) => string, now = Date.now()): string {
  if (device.self) return 'This PC';
  if (device.kind !== 'pc') return [device.kind === 'phone' ? 'Phone' : 'Browser', device.lastSeenAt ? `Last used ${time(device.lastSeenAt)}` : ''].filter(Boolean).join(' · ');
  const employee = device.personId ? `Employee · ${personName(device.personId) ?? 'a person'}` : '';
  // identity-sync P2: below the version floor its link carries only its update (runtime/devices/floor.ts)
  if (device.outdated) return ['PC', employee, `Older Autark${device.outdated.version ? ` ${device.outdated.version}` : ''} – update it to link`].filter(Boolean).join(' · ');
  const away = awayText(device, time, now);
  if (away) return ['PC', employee, away].filter(Boolean).join(' · ');
  const status = STATUS_TEXT[device.status] ?? device.status;
  return ['PC', employee, status, device.status !== 'online' && device.lastSeenAt ? `Last seen ${time(device.lastSeenAt)}` : ''].filter(Boolean).join(' · ');
}

/** P5: the word on a device row that is set to communication only (devices.commOnly), and its menu items. */
export const COMM_ONLY = 'Communication only';
export const COMM_ONLY_OFF = 'Allow tools and agents';

/**
 * 24.11.2026 (ORENDA find: a PC that refused this PC's sign-ins was asked every few seconds and nobody was told): the line on
 * a PC's row when it takes none of this PC's plan sign-ins (runtime/devices/logins-refused.ts) – why, in plain words, and what
 * the person can do. '' when it refuses nothing. `list` names the newest Autark among the PCs, to see an older one.
 */
export function loginsHint(device: Pick<Device, 'kind' | 'caps' | 'personId' | 'joinedAs' | 'loginsRefused'>, list: ReadonlyArray<Pick<Device, 'kind' | 'caps' | 'status'>> = []): string {
  if (device.kind !== 'pc' || !device.loginsRefused) return '';
  const lead = 'Your sign-ins aren’t shared with this PC';
  if (device.joinedAs === 'employee') return `${lead} – you’re connected there as an employee. Sign in on that PC itself (Settings › Models).`;
  if (device.personId) return `${lead} – it belongs to an employee, who signs in there themselves.`;
  const own = device.caps.version;
  const newest = list.reduce<string | undefined>((best, other) => {
    const version = other.kind === 'pc' && other.status !== 'revoked' ? other.caps.version : undefined;
    return version && (!best || compareAppVersions(version, best) > 0) ? version : best;
  }, undefined);
  if (own && newest && compareAppVersions(own, newest) < 0) return `${lead} – its Autark is older (${own}). Update it there, or sign in on that PC itself (Settings › Models).`;
  return `${lead} – it doesn’t accept them from here. Sign in on that PC itself (Settings › Models).`;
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

// ------------------------------------------------------------------ the Connection group

/** F29: "Direct · 12.4 MB direct, 310 KB via the meeting server today" – a phone's way here now and its bytes. */
export function phoneLinkHint(link: PhoneLink, now: number, clock: (at: number) => string): string {
  const way = link.via === 'direct' || link.via === 'rtc' ? 'Direct' : link.via === 'relay' ? 'Via the meeting server' : 'Not connected'; // F25: WebRTC is direct too
  const midnight = new Date(now).setHours(0, 0, 0, 0);
  const period = link.since <= midnight ? 'today' : `since ${clock(link.since)}`;
  return `${way} · ${fileSize(link.direct + link.rtc)} direct, ${fileSize(link.relay)} via the meeting server ${period}`;
}

/** The iPhone web app's connection row (18.11.2026, F25 P3: the web app goes direct over WebRTC too, ui/hosted/rtc.ts). */
export const IPHONE_LINK = 'Directly to a device of the company when the network allows, else via the meeting server – encrypted end to end either way';

/**
 * 18.11.2026: the one line on how devices connect, over the Connection rows. 28.11.2026 (Mac test of 0.3.22: it said
 * "directly device to device" while the link ran through the meeting server): it names the way the links run now, from
 * what RelayState already knows – a phone's `via` ('direct'/'rtc' are direct, 'relay' is the server) and the PCs whose
 * link is a tunnel there (`relayed`). Both ways: partly; neither known (not connected, no state yet): either.
 */
export function connectionLine(relay: Pick<RelayState, 'relayed' | 'phones'> | undefined): string {
  const phones = relay?.phones ?? [];
  const direct = phones.some((phone) => phone.via === 'direct' || phone.via === 'rtc');
  const server = (relay?.relayed.length ?? 0) > 0 || phones.some((phone) => phone.via === 'relay');
  if (direct && server) return 'End-to-end encrypted, directly device to device where the network allows – right now partly through the meeting server, which only passes sealed data on';
  if (server) return 'End-to-end encrypted. Right now your devices connect through the meeting server, which only passes sealed data on and cannot read it.';
  if (direct) return 'End-to-end encrypted, directly device to device. The meeting server only helps your devices find each other.';
  return 'End-to-end encrypted, directly device to device or through the meeting server when no direct way works. The meeting server cannot read it.';
}
export const PRIVACY_URL = 'https://openautark.com/privacy/#meeting-server';

/** The meeting server's fallback today: its daily limit is used up, or its operator paused it (RelayState.held). */
export function heldLine(held: RelayState['held'], now = Date.now(), clock: (at: number) => string = time): string {
  // held is today's (UTC) only (relay-client.ts state): it ends at the next 00:00 UTC, or sooner after a server restart
  if (held === 'quota') return ` · fallback at today’s limit, direct only until ${clock(relayLimitEnds(now))} at the latest`;
  if (held === 'off') return ' · fallback paused, direct only';
  return '';
}

/** "Your own meeting server": the line that starts the server shipped with this app (PowerShell on Windows, else sh). */
export function ownServerCommand(meet: { program: string; file: string }): string {
  if (/^[A-Za-z]:\\|\\/.test(meet.program)) return `$env:ELECTRON_RUN_AS_NODE=1; $env:RELAY_PORT=8787; & "${meet.program}" "${meet.file}"`;
  const quote = (text: string) => `'${text.replace(/'/g, `'\\''`)}'`;
  return `ELECTRON_RUN_AS_NODE=1 RELAY_PORT=8787 ${quote(meet.program)} ${quote(meet.file)}`;
}

/** The same server as a container, built straight from the public source. */
export const OWN_SERVER_DOCKER = 'docker build -t autark-meet https://github.com/teydra/OpenAutark.git#main:services/remote-relay && docker run -d --restart unless-stopped -p 127.0.0.1:8787:8787 autark-meet';

/** The meeting server's state in a few words (pure). */
export function relayLine(relay: RelayState | undefined, address: string): string {
  // 'off' with an address: the runtime keeps it unused (as the ID rows say) – never "Connecting…" forever
  if (!address || relay?.status === 'off') return 'Off · devices in other networks find each other there by their codes';
  if (relay?.status === 'connected') return `Connected · ${relay.peersOnline} linked ${relay.peersOnline === 1 ? 'PC' : 'PCs'} online there${heldLine(relay.held)}`;
  if (relay?.status === 'error') return `Not connected${relay.error ? `: ${relay.error}` : ''}`;
  return 'Connecting…';
}

/** 0.3.19: Settings › Devices › Connection › "Wake while closed" (devices.wakeHelper). */
export const WAKE_HELPER_HINT = 'While Autark is closed, a small helper waits so Wake from another device and scheduled work start it again';

/** Settings › Devices › Connection › "Accept join requests" (devices.findable). */
export const FINDABLE_HINT = 'Devices that enter a code may ask here; a person accepts each one';
