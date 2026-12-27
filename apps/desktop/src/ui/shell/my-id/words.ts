// Every sentence of the My ID screens that depends on something (workspace design, 1.4, 1.5, 1.7, 2 and 3). Pure, so that a
// test reads them all. Two rules hold for all of them: of a device that has not proved itself they say "PC" or "phone" and
// nothing it sent; and only a phone is told to scan, because a PC has no camera of ours.
// Owns: the words. Never: a state, a call, a date's format (lib/format.ts).

import type { JoinStop, MyDevice, MyDeviceKind, MyId, MyIdAsking, MyIdEntered, MyIdFalls, MyIdNews } from '../../../shared/model/my-id.ts';
import { groupDigits } from '../../settings/connect-text.ts';

export const FIRST_QUESTION = 'Is this your first device?';
export const TYPE_THEM = 'Type them on your other device yourself. Don’t give them to other people.';
export const NOTHING_ARRIVES = 'Nothing arrives? Open the QR code on your other device.';
export const NO_CODE = 'The code is not here yet. Type My ID instead.';
export const NOT_YOURS = 'Only if you are adding a device right now. Not yours? Tap Decline.';
export const QUIET = 'Requests no longer ring here. Open the QR code to see them.';
const NONE_NOW = 'This device left its old My ID and has no My ID now.';
export const LEFT_BETWEEN = `Joining did not finish. ${NONE_NOW} Tap New numbers to try again.`;
export const SEALED = 'This device can’t open your My ID right now.';
export const SET_UP_AGAIN = 'Your other devices keep listing this device until you remove it there.';
export const LIST_CHANGED = 'The list has changed. Please look again.';
export const NOT_REMOVED = 'Nothing was removed. Remove it on another of your devices, or start a new My ID.';

const KIND: Record<MyDeviceKind, string> = { pc: 'PC', phone: 'Phone' };
export const deviceName = (device: { name?: string; kind?: MyDeviceKind }): string => device.name || (device.kind ? KIND[device.kind] : 'Device');

// ------------------------------------------------------------------------ the bar

/** Under the name: the number, or when it comes; nothing on a device that has no My ID yet. */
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

export function companiesLine(companies: number): string {
  if (!companies) return '';
  return `Every device of that My ID can then open the ${companies === 1 ? 'company' : `${companies} companies`} on this device.`;
}

export interface Stop { line: string; /** What goes on from here: new digits for the same number, or typing a number. */ next: 'again' | 'type'; button?: string }

/** Why the own request stands still, and what helps. `phone`: this device can scan. `when`: the time of day it may go on.
 *  `left`: this device has left its My ID and is in none (MyId.is). It leaves the old one before the new one lets it in, so a
 *  request can end in between. The four ends that can come then say it, or they would hide what happened to this device. */
export function stopOf(stop: JoinStop, phone: boolean, when?: string, left = false): Stop {
  const scan = (line: string, pc: string) => (phone ? line : pc);
  const now = left ? ` ${NONE_NOW}` : '';
  switch (stop) {
    case 'no-match': return { line: `That did not match. If you had not typed yet, somebody else answered.${scan(' Scan the QR code instead.', '')}`, next: 'again', button: 'New numbers' };
    case 'two-ids': return { line: `Two different My IDs answer to this number. ${scan('Scan the QR code on your other device.', 'On your other device choose “Use another My ID”, then type the new number here.')}`, next: 'type' };
    case 'late': return { line: left ? LEFT_BETWEEN : 'Nobody typed the numbers in time.', next: 'again', button: 'New numbers' };
    case 'declined': return { line: 'Your other device declined.', next: 'again', button: 'New numbers' };
    case 'nobody': return { line: `No device answers under this number.${now} Open Autark on your other device.`, next: 'again', button: 'Try again' };
    case 'full': return { line: scan('Other devices are asking right now. Scan the QR code, or try again in 5 minutes.', 'Other devices are asking right now. Put both devices on the same Wi-Fi, or try again in 5 minutes.'), next: 'again', button: 'Try again' };
    case 'rest': return { line: scan('Scan the QR code on your other device.', 'Another device keeps answering for this My ID. On your other device choose “Use another My ID”, then type the new number here.'), next: 'type' };
    case 'scan': return { line: scan('Scan the code again.', 'Your other device did not answer. Type its My ID again.'), next: 'type' };
    case 'offline': return { line: scan('Connect to the internet first, or scan the QR code on your other device.', 'Connect to the internet first.'), next: 'again', button: 'Try again' };
    case 'busy': return { line: when ? `Could not connect. Try again at ${when}.` : 'Could not connect. You can try again now.', next: 'again', button: 'Try again' };
    case 'old-app': return { line: 'Update Autark on the other device.', next: 'again', button: 'Try again' };
    case 'removed': return { line: `The device that answered has removed this one.${now} Try with another of your devices.`, next: 'type' };
    case 'finished': return { line: `That My ID has reached its limit.${now} Take another one.`, next: 'type' };
  }
}

// ------------------------------------------------------------ the device that is asked

/** The title of a request: how many and which kind, and nothing the new device sent. */
export function askTitle(asking: Pick<MyIdAsking, 'count' | 'kind'>): string {
  const kind = asking.kind === 'pc' ? 'PC' : asking.kind === 'phone' ? 'phone' : 'device';
  return asking.count > 1 ? `${asking.count} new ${kind}s want to join` : `A new ${kind} wants to join`;
}
/** The same in a window that cannot answer it. */
export const askElsewhere = (asking: Pick<MyIdAsking, 'count' | 'kind'>): string => askTitle(asking).replace('wants to', 'asks to').replace('want to', 'ask to');
export const enterLine = (asking: Pick<MyIdAsking, 'count'>): string => (asking.count > 1 ? 'Enter the two numbers of your new device.' : 'Enter its two numbers.');

/** What two typed digits came to when they let nobody in. A new PC is never told to scan. */
export function enteredLine(no: Extract<MyIdEntered, { no: string }>['no'], kind: MyIdAsking['kind']): string {
  const wrong = 'That did not match. Tap New numbers on the new device.';
  switch (no) {
    case 'no-match': return wrong;
    case 'two': return 'Tap New numbers on the new device.';
    case 'none': return 'Nothing was checked. Look at the numbers on the new device again.';
    case 'full': return tooMany(kind);
    case 'scan': return kind === 'pc' // after three wrong entries, or while digits count for a scan alone
      ? 'That did not work. Tap New numbers on the new device. If it fails again, wait 5 minutes.'
      : 'Open the QR code here and scan it with the new device.';
  }
}
export const tooMany = (kind: MyIdAsking['kind']): string => (kind === 'pc'
  ? 'Too many devices are asking. Put both devices on the same Wi-Fi, or try again in 5 minutes.'
  : 'Too many devices are asking. Open the QR code here and scan it with the new device.');

// ---------------------------------------------------------------------- my devices

/** The state under a device's name. `time`: lib/format.ts seenTime, `day`: dayMonth. */
export function deviceLine(device: MyDevice, time: (at: number) => string, day: (at: number) => string): string {
  if (device.here) return 'This device';
  if (device.left) return `Left on ${day(device.left)}`;
  if (device.online) return 'Connected now';
  return device.lastSeen ? `Last seen ${time(device.lastSeen)}` : 'Not seen yet';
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
