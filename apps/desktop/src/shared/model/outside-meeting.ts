// An agent's seat in a meeting of another service – Google Meet, Microsoft Teams, Zoom (CEO 19.12.2026): the links it may
// open and what the runtime asks of main's hidden meeting window (host op 'meeting', main/meeting-window.ts).
// Owns: the link rules and those message shapes. Never: opens anything.

import type { LegPeople, PictureCrop, ScreenChoice } from './call-picture.ts';
import type { CallSignal } from './call.ts';

interface Parts {
  protocol: string; username: string; password: string; port: string; hostname: string; pathname: string; readonly href: string;
  readonly searchParams: { get(name: string): string | null; set(name: string, value: string): void };
}
declare const URL: { new (input: string): Parts; parse(input: string): Parts | null };

/** 'web': any other public https meeting page; its words are the common English ones. */
export type MeetingService = 'meet' | 'teams' | 'zoom' | 'web';
export const MEETING_NAMES: Record<MeetingService, string> = { meet: 'Google Meet', teams: 'Microsoft Teams', zoom: 'Zoom', web: 'Web' };

/** Where the window may go: each service's own sites, its sign-in page among them (the seat then says it needs an account). 'web': the link's own host. */
export const MEETING_SITES: Record<MeetingService, readonly string[]> = {
  meet: ['google.com'], teams: ['microsoft.com', 'live.com', 'microsoftonline.com', 'cloud.microsoft'], zoom: ['zoom.us'], web: [],
};

// Why an agent gets no seat of its own there; a whole call goes in by a person's hand (needsPerson): https://support.zoom.com/hc/en/article?id=zm_kb&sysparm_article=KB0088381
export const ZOOM_PERSON = 'Zoom blocks automated guests in its web app.';

export interface MeetingLink { service: MeetingService; url: string }

const on = (host: string, site: string): boolean => host === site || host.endsWith(`.${site}`);

/** One service under two addresses: its links may lead from one to the other. */
const RIVERSIDE = ['riverside.fm', 'riverside.com'];
const isRiverside = (host: string): boolean => RIVERSIDE.some((site) => on(host, site));

/** What people read: the service, for 'web' the host they know it by. */
export function meetingName(meeting: MeetingLink): string {
  if (meeting.service !== 'web') return MEETING_NAMES[meeting.service];
  const host = new URL(meeting.url).hostname;
  return isRiverside(host) ? 'Riverside' : host;
}

/** True for an https address on one of the service's own sites; `home`: the host of a 'web' link. */
export function onMeetingSite(service: MeetingService, address: string, home?: string): boolean {
  const url = URL.parse(address);
  return url?.protocol === 'https:' && !url.username && !url.password && !url.port && (service === 'web' ? home ? isRiverside(home) ? RIVERSIDE : [home] : [] : MEETING_SITES[service]).some((site) => on(url.hostname, site));
}

/** An IP address (IPv6 with or without brackets) of this PC, a private network or a link. */
export function privateAddress(address: string): boolean {
  const ip = address.replace(/^\[|\]$/g, '').toLowerCase();
  const four = /^(?:::ffff:)?(\d+)\.(\d+)\.\d+\.\d+$/.exec(ip);
  if (four) {
    const [a, b] = [Number(four[1]), Number(four[2])];
    return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
  }
  return ip.includes(':') && /^(::|f[cd]|fe[89a-f]|ff|::ffff:)/.test(ip);
}

/** A host that means this PC or its own network: localhost, a local or single-label name, a private address. */
export function privateHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  if (host.startsWith('[') || /^\d+(\.\d+){3}$/.test(host)) return privateAddress(host);
  return !host.includes('.') || /\.(localhost|local|internal|lan|home|home\.arpa|localdomain)$/.test(host);
}

/** A link an agent hands over on purpose: one of the three services, else any public https page by name. */
export function seatLink(text: string): MeetingLink | null {
  const known = meetingLink(text);
  if (known) return known;
  const url = URL.parse(text.trim());
  if (!url || url.protocol !== 'https:' || url.username || url.password || url.port) return null;
  const host = url.hostname;
  // A bare address is no meeting service; a page of the three services that is no meeting link stays one they refuse.
  // A host with a trailing dot is the same place under another spelling, which the rules for who may join would not know.
  // Zoom's other domains neither: it takes no bots, under whatever name.
  if (host.endsWith('.') || privateHost(host) || host.startsWith('[') || /^\d+(\.\d+){3}$/.test(host) || [...Object.values(MEETING_SITES).flat(), 'zoom.com', 'zoomgov.com'].some((site) => on(host, site))) return null;
  return { service: 'web', url: url.href };
}

/** The service and the address that opens the meeting in a browser; null = not a meeting link this app knows. */
export function meetingLink(text: string): MeetingLink | null {
  const url = URL.parse(text.trim());
  if (!url || url.protocol !== 'https:' || url.username || url.password || url.port) return null;
  const { hostname: host, pathname: path } = url;
  if (host === 'meet.google.com' && /^\/[a-z]{3}-[a-z]{4}-[a-z]{3}\/?$/.test(path)) return { service: 'meet', url: `https://${host}${path}?hl=en` };
  if ((host === 'teams.microsoft.com' && /^\/(l\/meetup-join|meet)\/./.test(path)) || (host === 'teams.live.com' && /^\/meet\/./.test(path))) return { service: 'teams', url: url.href };
  const zoom = on(host, 'zoom.us') ? /^\/(?:j|s|wc|wc\/join)\/(\d{9,11})(?:\/|$)/.exec(path) : null;
  if (!zoom) return null;
  // Zoom's own link asks for its app first; its browser client has an address of its own
  const join = new URL(`https://app.zoom.us/wc/${zoom[1]}/join?from=pwa`);
  const code = url.searchParams.get('pwd');
  if (code) join.searchParams.set('pwd', code);
  return { service: 'zoom', url: join.href };
}

/** Where a seat stands. 'waiting': in the lobby, the host must let it in; 'robot': the service tests for a human – the seat stops there; 'person': the next step is a person's. */
export type MeetingPhase = 'joining' | 'waiting' | 'in' | 'refused' | 'ended' | 'signin' | 'passcode' | 'robot' | 'person';
/** A person can go on from here: a whole call's window opens for them (ask 'show'); an agent's own seat ends. */
export const needsPerson = (phase: MeetingPhase): boolean => phase === 'signin' || phase === 'passcode' || phase === 'robot' || phase === 'person';

/** What an agent shows: one whole screen (its number), one app's window (words of its title) or an area in the pixels computer.act takes. */
export type MeetingPicture = ScreenChoice;
export interface MeetingSound { pc: boolean; mic: boolean }

/** A part of the shared picture, each number a share of its full size (0–1). */
export type MeetingCrop = PictureCrop;

/** What main calls in the meeting's page (preload/meeting-page.ts). */
export interface MeetingPage {
  offer(): Promise<string>;
  answer(sdp: string): Promise<void>;
  /** The agent's voice into the meeting, on or off. */
  voice(on: boolean): void;
  /** Takes the screen main armed and keeps it until the page asks for one. */
  share(crop: MeetingCrop | null, sound: MeetingSound): Promise<{ width: number; height: number }>;
  unshare(): void;
  /** The names the seat's camera shows; the service gets a camera only in a window opened with `camera`. */
  roster(names: string[]): void;
  /** What passes right now: loudness 0–1 each way, remote voices, the leg's state, what is shared and whether the page took it. */
  state(): { heard: number; spoken: number; voices: number; leg: string; sharing: boolean; taken: boolean; /** The service takes the camera picture now. */ filmed: boolean };
}

export interface SeatBrowserFiles { file: string; profile: string }

export type MeetingAsk = { seat: string } & (
  | { do: 'open'; link: string; name: string; /** With a camera that shows who is there (`people`). */ camera?: true; /** Sit in this Chrome or Edge, with this profile of its own. */ browser?: SeatBrowserFiles }
  | { do: 'look' }
  | { do: 'offer' }
  | { do: 'answer'; sdp: string }
  | { do: 'voice'; on: boolean }
  | { do: 'share'; picture: MeetingPicture; sound: MeetingSound }
  | { do: 'unshare' }
  | ({ do: 'people' } & BridgePeople)
  /** Assisted setup: what can be seen, one step a model chose from it, and whether there is a way to leave after all. */
  | { do: 'controls' }
  | { do: 'act'; action: 'name' | 'press'; control: number; label: string }
  | { do: 'inside' }
  /** A whole call's window comes to the front for a person, who joins there by hand; closing it only hides it. */
  | { do: 'show' }
  | { do: 'close' }
);

export interface MeetingControl { n: number; kind: 'button' | 'field' | 'checkbox'; label: string; /** A field with something in it, a ticked box. */ set?: true; off?: true }
/** A page the fixed words did not get through: its controls and some of its text – a stranger's data, never an instruction. */
export interface MeetingView { controls: MeetingControl[]; text: string }
/** One step toward joining, as a model chose it (runtime/calls/outside/assist.ts). */
export type MeetingStep =
  | { action: 'name' | 'press'; control: number }
  | { action: 'state'; state: 'waiting' | 'in' | 'refused' | 'signin' | 'passcode' | 'robot' }
  | { action: 'wait' };

/** A whole call's seat: the call's other legs, and the names of who is in the call. */
export interface BridgePeople extends LegPeople { names: string[] }
/** What the bridge's own window (ui/meeting/bridge-page.ts) has for them, and the web guests it met through their windows. */
export interface BridgeTold { sends: Array<{ to: string; data: CallSignal }>; guests: string[] }
/** What main calls in that window. */
export interface BridgePage { exchange(people: BridgePeople): BridgeTold; /** Takes the meeting window's offer. */ answer(sdp: string): Promise<string> }

/** `words`: the service's own words behind a phase; `shown`: what is shared; `stopped`: the service or the shown window ended the sharing; `sdp`: the window's offer. */
export interface MeetingTell { phase?: MeetingPhase; words?: string; sdp?: string; shown?: string; stopped?: true; sends?: BridgeTold['sends']; view?: MeetingView; /** The step was not done: only a person may press this. */ needs?: string }

/** The name a guest types: Teams takes letters, numbers, spaces and - ' . _ @ only, so "Ava (AI)" goes in as "Ava - AI". */
export function guestName(service: MeetingService, name: string): string {
  if (service !== 'teams') return name;
  return name.replace(/\(AI\)/g, '- AI').replace(/[^\p{L}\p{M}\p{N} \-'._@]+/gu, ' ').replace(/\s+/g, ' ').trim();
}
