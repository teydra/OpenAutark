// An agent's seat in a meeting of another service – Google Meet, Microsoft Teams, Zoom (CEO 19.12.2026): the links it may
// open and what the runtime asks of main's hidden meeting window (host op 'meeting', main/meeting-window.ts).
// Owns: the link rules and those message shapes. Never: opens anything.

import type { ScreenRect } from '../api/host-bridge.ts';
import type { CallSignal } from './call.ts';

interface Parts {
  protocol: string; username: string; password: string; port: string; hostname: string; pathname: string; readonly href: string;
  readonly searchParams: { get(name: string): string | null; set(name: string, value: string): void };
}
declare const URL: { new (input: string): Parts; parse(input: string): Parts | null };

export type MeetingService = 'meet' | 'teams' | 'zoom';
export const MEETING_NAMES: Record<MeetingService, string> = { meet: 'Google Meet', teams: 'Microsoft Teams', zoom: 'Zoom' };

/** Where the window may go: each service's own sites, its sign-in page among them (the seat then says it needs an account). */
export const MEETING_SITES: Record<MeetingService, readonly string[]> = {
  meet: ['google.com'], teams: ['microsoft.com', 'live.com', 'microsoftonline.com', 'cloud.microsoft'], zoom: ['zoom.us'],
};

export interface MeetingLink { service: MeetingService; url: string }

const on = (host: string, site: string): boolean => host === site || host.endsWith(`.${site}`);

/** True for an https address on one of the service's own sites. */
export function onMeetingSite(service: MeetingService, address: string): boolean {
  const url = URL.parse(address);
  return url?.protocol === 'https:' && !url.username && !url.password && !url.port && MEETING_SITES[service].some((site) => on(url.hostname, site));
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

/** Where a seat stands. 'waiting': in the lobby, the host must let it in; 'robot': the service tests for a human – the seat stops there. */
export type MeetingPhase = 'joining' | 'waiting' | 'in' | 'refused' | 'ended' | 'signin' | 'passcode' | 'robot';

/** What an agent shows: one whole screen (its number), one app's window (words of its title) or an area in the pixels computer.act takes. */
export interface MeetingPicture { screen?: number; window?: string; area?: ScreenRect }
export interface MeetingSound { pc: boolean; mic: boolean }

/** A part of the shared picture, each number a share of its full size (0–1). */
export interface MeetingCrop { x: number; y: number; width: number; height: number }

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
  /** An agent's own seat: its portrait (a data: URL) and name as the camera picture instead of the names card. */
  face(image: string, name: string): Promise<void>;
  /** What passes right now: loudness 0–1 each way, remote voices, the leg's state, what is shared and whether the page took it. */
  state(): { heard: number; spoken: number; voices: number; leg: string; sharing: boolean; taken: boolean; /** The service takes the camera picture now. */ filmed: boolean; /** The portrait is drawn. */ faced: boolean };
}

export type MeetingAsk = { seat: string } & (
  | { do: 'open'; link: string; name: string; /** With a camera that shows who is there (`people`). */ camera?: true; /** An agent's seat: its portrait (a data: URL) is its camera picture. */ face?: string }
  | { do: 'look' }
  | { do: 'offer' }
  | { do: 'answer'; sdp: string }
  | { do: 'voice'; on: boolean }
  | { do: 'share'; picture: MeetingPicture; sound: MeetingSound }
  | { do: 'unshare' }
  | ({ do: 'people'; names: string[] } & BridgePeople)
  | { do: 'close' }
);

/** A whole call's seat: the call's other legs (calls.peers), what they signalled since, and the STUN servers as a window of the call uses them. */
export interface BridgePeople { me: string; peers: Array<{ id: string; name: string }>; ice: readonly string[]; signals: Array<{ from: string; data: CallSignal }> }
/** What the bridge's own window (ui/meeting/bridge-page.ts) has for them, and the web guests it met through their windows. */
export interface BridgeTold { sends: Array<{ to: string; data: CallSignal }>; guests: string[] }
/** What main calls in that window. */
export interface BridgePage { exchange(people: BridgePeople): BridgeTold; /** Takes the meeting window's offer. */ answer(sdp: string): Promise<string> }

/** `words`: the service's own words behind a phase; `shown`: what is shared; `stopped`: the service or the shown window ended the sharing; `sdp`: the window's offer. */
export interface MeetingTell { phase?: MeetingPhase; words?: string; sdp?: string; shown?: string; stopped?: true; sends?: BridgeTold['sends'] }
