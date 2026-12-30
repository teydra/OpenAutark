// Every sentence of the My ID screens that depends on something (workspace design, 1.4, 1.5, 1.7, 2 and 3). Pure, so that a
// test reads them all. Two rules hold for all of them: of a device that has not proved itself they say "PC" or "phone" and
// nothing it sent; and only a phone is told to scan, because a PC has no camera of ours: it takes the link as text. For a scan
// here, `qr` means this device can show its code right now. Joining another device is different: we don't know whether its code is ready.
// Owns: the words. Never: a state, a call, a date's format (lib/format.ts).

import type { JoinStop, MyDevice, MyDeviceKind, MyId, MyIdAsking, MyIdEntered, MyIdFalls, MyIdNews } from '../../../shared/model/my-id.ts';
import { groupDigits } from '../../settings/connect-text.ts';

export const FIRST_QUESTION = 'Is this your first device?';
export const FIRST_HELP = 'Choose Yes on just one device. The devices linked with it follow by themselves; on any other, use My ID from its profile menu.';
/** Its My ID comes from another own device by itself (runtime/person/linked.ts). `there`: that one has it and other people are in the
 *  company they share, so the number is typed. Without a name the other devices are being asked right now. `asks`: that one
 *  has none yet and begins none by itself, so what it needs stands on its own screen. */
export function comesLine(from: NonNullable<MyId['from']>): string {
  if (!from.name) return 'Your My ID appears here by itself in a moment.';
  if (from.asks) return `Your My ID comes from ${from.name}. Open the profile menu there to see what it still needs.`;
  return from.there ? `${from.name} has your My ID. Type its number here.`
    : `Waiting for your My ID from ${from.name}. Update Autark there and leave it on.`;
}
/** The way out when that device never comes back, or is not the person's own: an older version gave every PC without a named person to user 1. */
export const goneLabel = (name: string): string => `Don’t wait for ${name}`;
/** Two My IDs of one person never become one by themselves: it would open the companies of both everywhere. */
export const twinLine = (name: string): string => `${name} is yours too and has another My ID.`;
export const TWIN_BUTTON = 'Use one My ID for both';
/** After a scan or a pasted link: a copied link needs a yes on the device it came from, a scan none, and which one it was this device can't tell. */
export const WAITS_THERE = 'Waiting for your other device. If it asks, say yes there.';
export const TYPE_THEM = 'Type them on your other device yourself. Don’t give them to other people.';
/** Under four digits: an older version there asks for two. `holds`: one of them has the request, so it is no question any more. */
export const olderLine = (holds: boolean): string => (holds ? 'Your other device has an older version. Type the first two.' : 'Older version? Type the first two.');
export const nothingArrives = (qr: boolean): string => `Nothing arrives? Open ${qr ? 'the QR code' : 'the profile menu'} on your other device.`;
/** Over My ID in its large view. */
export const largeLine = (qr: boolean): string => `On the new device, ${qr ? 'scan this or type' : 'type'} My ID.`;
/** Another profile on this PC has a My ID (whose.tsx): the question, one answer per profile, and what "Yes" does. */
export const whoseQuestion = (profiles: number): string =>
  (profiles === 1 ? 'There is a My ID on this PC already. Is it yours?' : 'There are My IDs on this PC already. Is one of them yours?');
export const whoseLabel = (name: string | undefined, companies: string): string =>
  `${name?.trim() ? `Yes, I am ${name.trim()}` : 'Yes, it is mine'}${companies ? ` (${companies})` : ''}`;
export const WHAT_JOINS = 'With Yes, this company goes to that profile and shares its name, calendar, phones and plan sign-ins. Every device of that My ID can then open it.';
/** Under My devices, on a PC that offers users of its own (runtime/root/local-users.ts). */
export const EACH_USER = 'Each user of this PC has a My ID of their own.';
export const JOINED_PROFILE = 'Done. Your My ID appears here in a moment.';
/** The way to the open company's own code, which an iPhone and an older app still ask for (company-code.tsx). */
export const OLD_ROW = 'iPhone or older Autark app';
/** What that code is called on the screens: My ID is only ever the person's one number. */
export const DEVICE_CODE = 'Device code';
export const oldLine = (company?: string): string => `On an iPhone or in an older Autark app, scan or type this${company ? ` to open ${company} there` : ''}.`;
export const NO_OLD_CODE = 'This code is not here right now. Go back and try again.';
export const NO_CODE = 'The code is not here yet. Type My ID instead.';
/** Under the code: what a new PC takes instead of a scan. Who comes with a copied link needs a yes here (own.tsx). */
export const COPY_LINK = 'Copy the link as text';
export const LINK_COPIED = 'Copied. Paste it on the new device, then say yes here.';
export const NO_LINK = 'The link is not here yet. Try again.';
export const OWN_FROM = 'It came with the link you copied here. Say yes only if you opened that link on your own device.';
export const OWN_GONE = 'That device is not waiting any more. Copy the link again.';
export const NOT_YOURS = 'Only if you are adding a device right now. Not yours? Tap Decline.';
/** After requests nobody answered. Opening the code makes them ring again; without one they stand in the menu, still silent. */
export const quietLine = (qr: boolean): string => `Requests no longer ring here. ${qr ? 'Open the QR code to see them.' : 'They still show in this menu.'}`;
const NONE_NOW = 'This device left its old My ID and has no My ID now.';
export const LEFT_BETWEEN = `Joining did not finish. ${NONE_NOW} Tap New numbers to try again.`;
export const SEALED = 'This device can’t open your My ID right now.';
export const SET_UP_AGAIN = 'Your other devices keep listing this device until you remove it there.';
export const LIST_CHANGED = 'The list has changed. Please look again.';
export const NOT_REMOVED = 'Nothing was removed. Remove it on another of your devices, or start a new My ID.';

const KIND: Record<MyDeviceKind, string> = { pc: 'PC', phone: 'Phone' };
export const deviceName = (device: { name?: string; kind?: MyDeviceKind }): string => device.name || (device.kind ? KIND[device.kind] : 'Device');

// ------------------------------------------------------------------------ the bar

/** The number, or when it comes; nothing on a device that has no My ID yet. */
export function numberLine(state: MyId | null): string {
  if (state?.is !== 'in') return '';
  if (state.number) return `My ID ${groupDigits(state.number)}`;
  return state.waits === 'offline' ? 'My ID appears when you are online' : 'My ID appears soon';
}

/** Where My ID would stand: what is the case, before the question or the button. Empty: only the question. */
export function noticeLine(state: MyId): string {
  switch (state.is) {
    case 'left': return 'This device left your My ID.';
    case 'out': return `${state.outBy || 'Another device'} removed this device from your My ID.`;
    case 'finished': return 'This My ID has reached its limit. Your companies stay.';
    case 'lost': return `This device can’t open its My ID any more. ${SET_UP_AGAIN}`;
    case 'copied': return 'This device is a copy of another one. It is not in your My ID yet.';
    case 'sealed': return SEALED;
    case 'newer': return 'Update Autark on this device to see your My ID.';
    default: return '';
  }
}

/** Whether the two choices stand there: never while the key only does not open, or belongs to a newer Autark. */
export const asksFirst = (state: MyId): boolean => ['ask', 'left', 'out', 'finished', 'lost', 'copied'].includes(state.is);
/** Whether this device gives up a My ID when it makes a new one or joins another. */
export const givesUp = (state: MyId): boolean => state.is === 'in' || state.is === 'sealed';

// ------------------------------------------------------------- the device that joins

export function companiesLine(companies: number, incomplete = false): string {
  if (incomplete) return 'Autark can’t count all your companies right now. Every device of that My ID can then open your companies on this device.';
  if (!companies) return '';
  return `Every device of that My ID can then open the ${companies === 1 ? 'company' : `${companies} companies`} on this device.`;
}

export interface Stop { line: string; /** What goes on from here: new digits for the same number, or typing a number. */ next: 'again' | 'type'; button?: string }

/** Why the own request stands still, and what helps. `scans`: this device can scan (door.ts canScan). `when`: the time of day it may go on.
 *  `left`: this device has left its My ID and is in none (MyId.is). It leaves the old one before the new one lets it in, so a
 *  request can end in between. The four ends that can come then say it, or they would hide what happened to this device. */
export function stopOf(stop: JoinStop, scans: boolean, when?: string, left = false): Stop {
  const scan = (line: string, typed: string) => (scans ? line : typed);
  const now = left ? ` ${NONE_NOW}` : '';
  switch (stop) {
    case 'no-match': return { line: `That did not match. If you had not typed yet, somebody else answered.${scan(' Scan the QR code instead.', '')}`, next: 'again', button: 'New numbers' };
    case 'two-ids': return { line: `Two different My IDs answer to this number. ${scan('Scan the QR code on your other device.', 'On your other device choose “Use another My ID”, then type the new number here.')}`, next: 'type' };
    case 'late': return { line: left ? LEFT_BETWEEN : 'Nobody typed the numbers in time, or the connection broke off.', next: 'again', button: 'New numbers' };
    case 'declined': return { line: 'Your other device declined.', next: 'again', button: 'New numbers' };
    case 'nobody': return { line: `No device answers under this number.${now} Open Autark on your other device.`, next: 'again', button: 'Try again' };
    case 'full': return { line: scan('Other devices are asking right now. Scan the QR code, or try again in 5 minutes.', 'Other devices are asking right now. Put both devices on the same Wi-Fi, or try again in 5 minutes.'), next: 'again', button: 'Try again' };
    case 'rest': return { line: scan('Scan the QR code on your other device.', 'Another device keeps answering for this My ID. On your other device choose “Use another My ID”, then type the new number here.'), next: 'type' };
    case 'scan': return { line: scan('Your other device did not answer. Scan its code again.', 'Your other device did not answer. Type its My ID again.'), next: 'type' };
    case 'offline': return { line: scan('Connect to the internet first, or scan the QR code on your other device.', 'Connect to the internet first.'), next: 'again', button: 'Try again' };
    case 'busy': return { line: when ? `Could not connect. Try again at ${when}.` : 'Could not connect. You can try again now.', next: 'again', button: 'Try again' };
    case 'old-app': return { line: 'Update Autark on both devices, then try again. Keep your existing companies and pairings.', next: 'again', button: 'Try again' };
    case 'removed': return { line: `The device that answered has removed this one.${now} Try with another of your devices.`, next: 'type' };
    case 'finished': return { line: `That My ID has reached its limit.${now} Take another one.`, next: 'type' };
  }
}

// ------------------------------------------------------------ the device that is asked

type Kind = MyIdAsking['kind'];
const kindName = (kind: Kind): string => (kind === 'pc' ? 'PC' : kind === 'phone' ? 'phone' : 'device');

/** The title of a request: how many, with several their kind, and nothing the new device sent. */
export function askTitle(asking: Pick<MyIdAsking, 'count' | 'kind'>): string {
  return asking.count > 1 ? `${asking.count} new ${kindName(asking.kind)}s want to join` : 'A new device of yours';
}
/** The same in a window that cannot answer it. */
export const askElsewhere = (asking: Pick<MyIdAsking, 'count' | 'kind'>): string => (asking.count > 1 ? askTitle(asking).replace('want to', 'ask to') : `A new ${kindName(asking.kind)} asks to join`);
export function enterLine(asking: Pick<MyIdAsking, 'count' | 'digits'>): string {
  const many = asking.digits === 4 ? 'four' : 'two';
  return asking.count > 1 ? `Enter the ${many} numbers of your new device.` : `Enter its ${many} numbers.`;
}
/** Who came with a copied link: one yes or no, nothing to type. */
export const ownLine = (kind: Kind): string => `Add this ${kindName(kind)} as your own?`;

/** Whether the code here helps this new device: a PC that shows four digits takes its link as text, an older one can't. */
export const codeHelps = (kind: Kind, digits?: 4): boolean => kind !== 'pc' || digits === 4;

/** A mixed queue can include the person's new PC. Keep its way forward beside the one for a new phone. */
function scanHere(kind: Kind, qr: boolean, otherwise: string, digits?: 4): string {
  if (!qr || !codeHelps(kind, digits)) return otherwise;
  if (kind === 'pc') return 'Open the QR code here, copy its link and paste it on the new PC.';
  if (kind === 'both' && digits === 4) return 'Open the QR code here. Scan it with a new phone, or copy its link and paste it on a new PC.';
  if (kind === 'both') return `${otherwise} For a new phone, you can also open the QR code here and scan it with the phone.`;
  return 'Open the QR code here and scan it with the new device.';
}

/** What the typed digits came to when they let nobody in. A new PC is never told to scan. */
export function enteredLine(came: Extract<MyIdEntered, { no: string }>, kind: Kind, qr: boolean, digits?: 4): string {
  switch (came.no) {
    case 'no-match': return came.left
      ? `That did not match. Look at the numbers on the new device again. ${came.left === 1 ? 'One try' : `${came.left} tries`} left.`
      : 'That did not match. Tap New numbers on the new device.';
    case 'two': return 'Tap New numbers on the new device.';
    case 'none': return 'Nothing was checked. Look at the numbers on the new device again.';
    case 'full': return tooMany(kind, qr, digits);
    case 'scan': return `${digits === 4 ? 'That did not match. ' : ''}${scanHere(kind, qr, `${digits === 4 ? '' : 'That did not work. '}Tap New numbers on the new device. If it fails again, wait 5 minutes.`, digits)}`;
  }
}
export const tooMany = (kind: Kind, qr: boolean, digits?: 4): string =>
  `Too many devices are asking. ${scanHere(kind, qr, 'Put both devices on the same Wi-Fi, or try again in 5 minutes.', digits)}`;

// ---------------------------------------------------------------------- my devices

/** The state under a device's name. `time`: lib/format.ts seenTime, `day`: dayMonth. */
export function deviceLine(device: MyDevice, time: (at: number) => string, day: (at: number) => string): string {
  if (device.here) return 'This device';
  if (device.left) return `Left on ${day(device.left)}`;
  if (device.online) return 'Connected now';
  if (device.link === 'network') return 'On, but the two networks block each other';
  if (device.lastSeen) return `Last seen ${time(device.lastSeen)}`;
  return device.link ? NEVER_YET[device.link] : 'Not seen yet';
}

/** A device that was added and had no line with this one so far. */
const NEVER_YET: Record<Exclude<MyDevice['link'], 'network' | undefined>, string> = {
  connecting: 'Added. Connecting…', silent: 'Added, but off or offline', relays: 'Added. Check the internet on this device',
};

/** After "Office PC was added.": how its connection stands, as far as this device knows. */
export const addedThen = (device?: MyDevice): string => device?.online ? 'It is connected.' : device?.link ? ADDED_THEN[device.link] : '';
const ADDED_THEN: Record<NonNullable<MyDevice['link']>, string> = {
  connecting: 'Connecting…', network: 'It is on, but the two networks block each other.', silent: 'It is off or offline now.', relays: 'Check the internet on this device.',
};

/** On a new device whose name has not come yet: what it waits for. Its name and companies come from the other devices. */
export function arrivingLine(state: MyId | null): string {
  if (state?.is !== 'in' || !state.home || state.home.name) return '';
  const others = state.devices.filter((device) => !device.here && !device.left);
  if (!others.length) return '';
  if (others.some(({ online }) => online)) return 'Connected. Your name and companies are on their way.';
  const how = (link: MyDevice['link']) => others.find((device) => device.link === link);
  const blocked = how('network'), silent = how('silent');
  if (how('connecting') || how(undefined)) return `Added. Connecting to ${others.length === 1 ? deviceName(others[0]!) : 'your other devices'}…`;
  if (blocked) return `Can’t reach ${deviceName(blocked)}. It is on, but the two networks block each other.`;
  if (silent) return others.length === 1 ? `Added, but ${deviceName(silent)} is off or offline.` : 'Added, but your other devices are off or offline.';
  return 'Added, but not connected yet. Check the internet on this device.';
}

/** "Office PC was added by Alex's PC, by the agent Sarah". `here`: this device's own name. */
export function newsLine(news: MyIdNews, day: (at: number) => string, here?: string): string {
  if (news.what === 'left') return `${news.device} left on ${day(news.at)}`;
  const by = !news.by ? '' : news.by === here ? ' on this device' : ` by ${news.by}`;
  return `${news.device} was ${news.what}${by}${news.agent ? `, by the agent ${news.agent}` : ''}`;
}

/** The devices that have not heard of a removal yet; under the removal itself it needs no more words. */
export function behindLine(devices: readonly MyDevice[], underRemoval: boolean): string {
  const names = devices.filter((device) => device.behind && !device.here).map(deviceName);
  if (!names.length) return '';
  const all = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
  return `${all} ${names.length === 1 ? 'does' : 'do'} not know ${underRemoval ? 'yet' : 'of a removal yet'}`;
}

export const removeLabel = (count: number): string => (count > 1 ? `Remove ${count} devices` : 'Remove');
export const fallsLine = (name: string, count: number): string => (count === 1
  ? `${name} let this device in. Tick it if it is yours. Then it stays.`
  : `${name} let these devices in. Tick the ones that are yours. They stay.`);
/** Under each of them: since when it is known here, and who let it in when that was not the one being removed. */
export function fallLine(fall: MyIdFalls, day: (at: number) => string, removed: string): string {
  const seen = fall.seen === undefined ? 'Here before this device joined' : `First seen here ${day(fall.seen)}`;
  return fall.by && fall.by !== removed ? `${seen}, let in by ${fall.by}` : seen;
}
