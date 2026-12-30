// The person's own meeting addresses (owner 18.12.2026: "dass ich die IDs oder die Adressen von allen möglichen Plattformen
// da anfügen kann, dass die KI damit …"): Teams, Zoom, Google Meet and any other by name, in settings.meetings.addresses.
// One meeting's own link is that meeting's setting (owner 19.12.2026: only per meeting; chat.settings.outsideLink).
// Also which links open a known meeting service, and where an own calendar entry holds its link – a line of its notes, as
// an agent's calendar.meeting writes it (CEO wish C35).
// Owns: their shape, limits, the one way to change the list, the join link an ID or a pasted text stands for, and those rules.
// Never: joins a meeting, or holds a password (those live in Secrets).

import { MEETING_LIMITS } from './calendar.ts';

export interface MeetingAddress { name: string; address: string }

/** The platforms Settings › Meetings always shows; any other entry has the name the person gave it. */
export const MEETING_PLATFORMS = ['Teams', 'Zoom', 'Google Meet'] as const;
export const MEETING_ADDRESS_LIMITS = { entries: 20, name: 40, address: 500 } as const;

const CONTROL = /[\p{Cc}\p{Zl}\p{Zp}]/u;
const line = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= max && value === value.trim() && !CONTROL.test(value);
const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** What is wrong with a stored list, or undefined. */
export function meetingAddressesProblem(list: unknown): string | undefined {
  const { entries, name, address } = MEETING_ADDRESS_LIMITS;
  if (!Array.isArray(list) || list.length > entries) return `a list of up to ${entries} entries`;
  const seen: string[] = [];
  for (const entry of list as unknown[]) {
    if (typeof entry !== 'object' || entry === null || Object.keys(entry).some((key) => key !== 'name' && key !== 'address')) return 'entries of name and address';
    const one = entry as Partial<MeetingAddress>;
    if (!line(one.name, name)) return `a name of 1..${name} characters on one line`;
    if (!line(one.address, address)) return `an address of 1..${address} characters on one line`;
    if (seen.some((other) => sameName(other, one.name!))) return 'each name once';
    seen.push(one.name);
  }
  return undefined;
}

/** The address saved under `name` ('' = none). */
export const meetingAddress = (list: readonly MeetingAddress[], name: string): string => list.find((entry) => sameName(entry.name, name))?.address ?? '';

/** The list with `name`'s address set; an empty address takes the entry out. */
export function withMeetingAddress(list: readonly MeetingAddress[], name: string, address: string): MeetingAddress[] {
  const entry = { name: name.trim(), address: address.trim() };
  const at = list.findIndex((one) => sameName(one.name, entry.name));
  if (!entry.address) return list.filter((_, index) => index !== at);
  return at < 0 ? [...list, entry] : list.map((one, index) => (index === at ? { ...one, address: entry.address } : one));
}

/** The https link an entry opens: its own link, or the one its Zoom number or Meet code stands for. A Teams ID has none (it needs its passcode). */
export function meetingLink(entry: MeetingAddress): string | undefined {
  const { address } = entry;
  if (/^https:\/\/\S+$/i.test(address)) return address;
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)+\/\S+$/i.test(address)) return `https://${address}`;
  const digits = address.replace(/[\s-]/g, '');
  if (sameName(entry.name, 'Zoom') && /^\d{9,11}$/.test(digits)) return `https://zoom.us/j/${digits}`;
  if (sameName(entry.name, 'Google Meet') && /^[a-z]{3}-[a-z]{4}-[a-z]{3}$/i.test(address)) return `https://meet.google.com/${address.toLowerCase()}`;
  return undefined;
}

export const OUTSIDE_LINK_MAX = 2000;
export const OUTSIDE_LINK_HELP = 'Paste the https link of a Google Meet, Teams, Zoom, Riverside or other web meeting, a Meet code like abc-defg-hij, or a Zoom number.';

/** A host name right after https:// – no login before it. */
const WEB_LINK = /^https:\/\/[a-z0-9-]+(\.[a-z0-9-]+)+(:\d+)?([/?#]\S*)?$/i;

/** The https link of one meeting from what a person pastes – a link with or without https://, a Meet code or a Zoom number; undefined for anything else. */
export function outsideLinkOf(pasted: string): string | undefined {
  const address = pasted.trim();
  const link = meetingLink({ name: 'Google Meet', address }) ?? meetingLink({ name: 'Zoom', address });
  return link && link.length <= OUTSIDE_LINK_MAX && WEB_LINK.test(link) ? link.replace(/^https/i, 'https') : undefined;
}

interface LinkParts { protocol: string; username: string; password: string; hostname: string; pathname: string }
declare const URL: new (input: string) => LinkParts; // the shared layer has no DOM types

/** The meeting service an https link opens, by its name; undefined for any other link. */
export function meetingPlatform(value: string): string | undefined {
  let url: LinkParts;
  try { url = new URL(value); } catch { return undefined; }
  if (url.protocol !== 'https:' || url.username || url.password) return undefined;
  const host = url.hostname.toLowerCase();
  const on = (domain: string) => host === domain || host.endsWith(`.${domain}`);
  if ((host === 'teams.microsoft.com' && /^\/(l\/meetup-join|meet\/)/.test(url.pathname)) || host === 'teams.live.com') return 'Teams';
  if (on('zoom.us') && /^\/(j|my)\//.test(url.pathname)) return 'Zoom';
  if (host === 'meet.google.com') return 'Google Meet';
  if (on('webex.com')) return 'Webex';
  if (host === 'whereby.com') return 'Whereby';
  if ((on('riverside.fm') || on('riverside.com')) && /^\/studio\/./.test(url.pathname)) return 'Riverside';
  return host === 'meet.jit.si' ? 'Jitsi' : undefined;
}

/** Whether `value` is an https link to a meeting service (Teams, Meet, Zoom, Webex, Whereby, Riverside, Jitsi). */
export const isMeetingUrl = (value: string): boolean => meetingPlatform(value) !== undefined;

/** The first meeting link in free text (a place, a description): https links that isMeetingUrl accepts; a closing bracket without an opening one in the link, and trailing punctuation, end it. */
export function firstMeetingUrl(text: string | undefined): string | undefined {
  for (const match of text?.match(/https:\/\/[^\s<>"'\]]+/gi) ?? []) {
    let open = 0, end = 0;
    for (const char of match) { if (char === '(') open++; else if (char === ')' && !open--) break; end += char.length; }
    const link = match.slice(0, end).replace(/[.,;:!?]+$/, '');
    if (isMeetingUrl(link)) return link;
  }
  return undefined;
}

export const LINK_PROBLEM = 'This is not a link to Google Meet, Teams, Zoom, Webex, Whereby, Riverside or Jitsi';

/** The link a calendar entry keeps for what a person typed or pasted: a link with or without https, a whole invitation, a Meet code, a Zoom number; undefined when it opens no meeting service. */
export function joinLink(typed: string): string | undefined {
  const address = typed.trim();
  const found = firstMeetingUrl(typed) ?? MEETING_PLATFORMS.map((name) => meetingLink({ name, address })).find((link) => link !== undefined && isMeetingUrl(link));
  return found !== undefined && found.length <= MEETING_LIMITS.joinUrl ? found : undefined;
}

/** An own calendar entry's link ('' = none) and its notes without that line. */
export function splitNotes(notes: string): { link: string; notes: string } {
  const lines = notes.split('\n');
  const at = lines.findIndex((one) => isMeetingUrl(one.trim()));
  return at < 0 ? { link: '', notes } : { link: lines[at]!.trim(), notes: lines.filter((_, index) => index !== at).join('\n').trim() };
}

/** The notes of an own calendar entry with its link ('' = none). */
export const withNotesLink = (notes: string, link: string): string => [link, notes].filter(Boolean).join('\n');
