// The person's own meeting addresses (owner 18.12.2026: "dass ich die IDs oder die Adressen von allen möglichen Plattformen
// da anfügen kann, dass die KI damit …"): Teams, Zoom, Google Meet and any other by name, in settings.meetings.addresses.
// One meeting's own link is that meeting's setting (owner 19.12.2026: only per meeting; chat.settings.outsideLink).
// Owns: their shape, limits, the one way to change the list, and the join link an ID or a pasted text stands for.
// Never: joins a meeting, or holds a password (those live in Secrets).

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
export const OUTSIDE_LINK_HELP = 'Paste a Google Meet, Microsoft Teams or Zoom link, a Meet code like abc-defg-hij, or a Zoom number.';

/** A host name right after https:// – no login before it. */
const WEB_LINK = /^https:\/\/[a-z0-9-]+(\.[a-z0-9-]+)+(:\d+)?([/?#]\S*)?$/i;

/** The https link of one meeting from what a person pastes – a link with or without https://, a Meet code or a Zoom number; undefined for anything else. */
export function outsideLinkOf(pasted: string): string | undefined {
  const address = pasted.trim();
  const link = meetingLink({ name: 'Google Meet', address }) ?? meetingLink({ name: 'Zoom', address });
  return link && link.length <= OUTSIDE_LINK_MAX && WEB_LINK.test(link) ? link.replace(/^https/i, 'https') : undefined;
}
