// My ID (23.12.2026): one number per person, the list of that person's own devices, and how a device joins it with two
// digits. The rule behind it is shared/person; this file is what a screen sees of it and what it may ask for.
//
// - Any window of this device may read. What the person key signs (first, connect, remove, enter) is taken only from the
//   window of the process that speaks for the key, or from an agent of this device (`elsewhere` says it is another window).
// - The two digits a new device shows go to the view that shows them and to nobody else: they stand in the answers of
//   myId.get, myId.connect and myId.again to that window, never in the event, a log or an agent's answer.
// - Before two devices have proved the digits to each other, a request is only "a PC" or "a phone": no name, no text.
//
// Owns: the shapes shared by runtime and screens for My ID, the myId.* methods and the myId.updated event (augmenting
// Methods / EventMap). Never: keys, signatures, the value inside the QR code, or the old My ID of one company (remote.ts).

import type { FriendCallName } from './friends.ts';

/**
 * On in the same release as the Android app's Parts.ON. Where it is off nothing of it is there: no key and no record is made, no
 * connection opened, and myId.* answers 'unavailable'. Tests name what they turn on or off through their own deps.
 */
export const MY_ID_ON: boolean = true;

/** The user comes before the company: a device asks first who is there, and a user without a company has a home (host/user-home.ts). */
const HOME_ON: boolean = true;
/** The one place that says whether HOME_ON counts: only together with MY_ID_ON. Tests name what they turn on. */
export const homeOn = ({ home = HOME_ON, myId = MY_ID_ON }: { home?: boolean; myId?: boolean } = {}): boolean => home && myId;

/**
 * The QR code of My ID, which the Android app scans. Where it is off the screens show the number alone: no code, no place for
 * one, no camera, and no sentence that sends somebody to a code. It changes nothing while MY_ID_ON is off.
 */
export const MY_ID_QR_ON: boolean = true;

/** Same gate in main, runtime and wf. An isolated fixture can stand in for the two build switches. */
export const userHomes = { on: homeOn() };

/** Whoever takes their last company off this PC stays, in a home with their own id (main/company-remove.ts). */
const STAY_ON: boolean = true;
/** Counts only while userHomes.on does: ask staysHome(). */
export const lastCompany = { on: STAY_ON };
export const staysHome = (): boolean => userHomes.on && lastCompany.on;

/** The tag of the one notification that a new device asks to join: it carries no id and no name, and a tap opens the request. */
export const MY_ID_TAG = 'my-id';

export type MyDeviceKind = 'pc' | 'phone';

/** One of the person's own devices. */
export interface MyDevice {
  /** Its person device key: what myId.falls and myId.remove name it by. */
  key: string;
  /** Absent while this device has not heard it yet: the screen says "PC" or "Phone", or "Device" without a kind. */
  name?: string;
  kind?: MyDeviceKind;
  here?: true;
  online?: true;
  /** No line stands, though it is in: still trying, it says nothing, it answers but the two networks let no line through, or this
   *  device reaches no relay. Absent where nobody can tell. */
  link?: 'connecting' | 'silent' | 'network' | 'relays';
  /** When this device last heard from it (ms). */
  lastSeen?: number;
  /** It went by itself, on this day (ms) as seen here. It stays in the list, with Remove, for what it had let in. */
  left?: number;
  /** It has not heard of a removal made on this device: "Home PC does not know yet". */
  behind?: true;
}

/** Something that happened to the list, for one line in the menu. Names are what this device knew at that moment. */
export interface MyIdNews {
  id: string;
  at: number;
  what: 'added' | 'removed' | 'left';
  device: string;
  /** The own device it was done on, and the agent when one did it. */
  by?: string;
  agent?: string;
}

/** New devices asking here. The digits are tried against all of them at once, so there is one field and no list. */
export interface MyIdAsking {
  count: number;
  /** 'both': a PC and a phone are asking. */
  kind: MyDeviceKind | 'both';
  /** One of them scanned this device's code: digits go against that one alone. */
  scanned?: true;
  /** It shows four digits. Absent: an older version, which shows two. */
  digits?: 4;
  /** So many tries are left after a wrong one. */
  left?: number;
  /** It came with a link copied here and waits for a yes. Only in the window that answers here. */
  tap?: { id: string; name?: string };
  /** No digits are taken now: too many devices ask. The person opens the QR code and scans it with the new device. */
  full?: true;
  /** Only the window that answers here: entries belong to this group. Only a wait, not a committed try, has a Cancel button. */
  entry?: { group: string; waiting?: string; checking?: true };
  /** When the last of them is over (ms). */
  until: number;
}

/** Why this device's own request stands still. */
export type JoinStop =
  | 'no-match' // a wrong proof, or two right ones: "New numbers"
  | 'two-ids' // devices of two different My IDs answer to this number: a scan, or a new number there
  | 'late' // nobody typed the digits in time
  | 'declined'
  | 'nobody' // no device answers under this number
  | 'full' // every device holds others' requests
  | 'scan' // the scanned device did not say that it holds the request, or no longer: scan its code again
  | 'rest' // five wrong proofs in a row: typing this number rests for an hour, a scan does not
  | 'offline' // a typed number needs the internet
  | 'busy' // the server asks to wait or did not answer in time
  | 'old-app' // the other device needs a newer Autark
  | 'removed' // the devices that answer have removed this one
  | 'finished'; // that My ID reached its limit

/** This device is asking to join a My ID. */
export interface MyIdJoining {
  /** The four digits to type on the other device, two where only the older way is there. Only for the window that shows them. */
  digits?: string;
  until?: number;
  /** One of the other devices has an older version and holds the request: it takes the first two. */
  older?: true;
  scanned?: true;
  /** The digits were proved; the list is on its way. */
  proved?: true;
  stop?: JoinStop;
  /** With 'no-match': it came before anybody can have typed. */
  soon?: true;
  /** With 'busy' and 'rest': when it may go on (ms). */
  again?: number;
}

/**
 * `ask`: "Is this your first device?" has no answer yet. `in`: one of the person's devices. `left`, `out` (another device
 * removed it) and `finished` (its limit is reached): the same two choices as `ask`. `lost`: the record is gone or
 * damaged. `copied`: the key was made on another PC, so this one is a copy; what helps is the same as with `lost`.
 * `sealed`: the key does not open right now (a locked keychain, a slow start): try again first, though it can also stay so.
 * `newer`: a newer Autark wrote the record; this one touches nothing.
 */
export type MyIdIs = 'ask' | 'in' | 'left' | 'out' | 'finished' | 'lost' | 'copied' | 'sealed' | 'newer';

/** This device's user has no company yet. `begin`: what was pressed on "Who uses this device?", as long as it is not done. */
export interface MyIdHome { needsName?: true; setup?: true; begin?: 'new' | 'connect'; name?: string }

export interface MyId {
  is: MyIdIs;
  /** Only while no company is set up in this folder: the screens for a user without one stand then. */
  home?: MyIdHome;
  /** Nine digits. Only once the server has said yes to it, twice. */
  number?: string;
  /** No number yet: 'offline' = "Appears when you are online", 'soon' = "Appears soon". */
  waits?: 'offline' | 'soon';
  devices: MyDevice[];
  /** Companies on this device: every device of the My ID it joins can open them. The person is told before typing one. */
  companies: number;
  /** While this device is in none, for the window of this PC: the other local profiles here that have a My ID and may be the
   *  same person's. "Is it yours?" comes before the first device then: yes is profiles.join, no is `apart` of myId.first. */
  others?: string[];
  /** A local window can't safely offer a new My ID until these profiles can be checked. */
  incomplete?: 'current' | 'other';
  /** With 'ask': the person's own PC this one gets its My ID from by itself. `there`: that one has it, and here the person types its
   *  number, because the company they share has other people too. `asks`, on a phone: that one has none yet and begins none by itself. */
  from?: { name?: string; there?: true; asks?: true };
  /** With 'in': another own device that has another My ID, by name. */
  twin?: string;
  /** With `out`: the device that removed this one. */
  outBy?: string;
  asking?: MyIdAsking;
  /** Three requests in a row were declined, wrong or late: they still show here and no longer ring. */
  quiet?: true;
  joining?: MyIdJoining;
  news: MyIdNews[];
  /** Another window of this device speaks for the key; `company` is its id for companies.open (null: the first company). Buttons that sign say "Show". */
  elsewhere?: { company: string | null };
}

/** What a linked device answers another one of the same person (runtime/person/linked.ts): how it stands with My ID, the list
 *  that has the new device in it, or no. */
export type MyIdLinked =
  | { is: 'in' | 'none'; name: string; soon?: true; root?: string; by?: string; companies?: string[] }
  | { list: unknown; card?: unknown }
  | { no: true };

export interface MyIdQr {
  number: string;
  /** What the code holds. One code in two sizes. */
  url: string;
  qrDataUrl: string;
}

/** A device that goes when another one is removed: that one had let it in, or one it had let in. */
export interface MyIdFalls {
  key: string;
  name?: string;
  kind?: MyDeviceKind;
  /** Who let it in, by name. */
  by?: string;
  /** The day this device first saw it (ms); absent: it was there before this device joined. */
  seen?: number;
}

/** What typed digits, or the yes to a copied link, came to. `left`: so many tries are left. */
export type MyIdEntered =
  | { ok: true; device: string }
  | { no: 'no-match' | 'two' | 'full' | 'none' | 'scan'; left?: number }; // 'scan': the third wrong entry in a row, or a scan was here less than 5 minutes ago: then nothing was tried

/** A company on another own device, as the menu shows it. No device key, folder or company code. `on`: the device asked first, `also`: the others that have it. */
export interface MyCompany { shifted?: true; load?: import('./remote.ts').Offer['load']; adding?: number; key: string; name: string; icon?: string; on: string; also?: string[]; off?: true }

/** `key`: a short hash of the company's key, it tells two of one name apart. `unconfirmed`: the pass was given, and the device has not said yet that the company arrived. */
export interface MyLoad {
  id: string; holder: string; person: string; at: number; key: string;
  company: string; name: string; on: string; silent: string[]; agent?: string; unconfirmed?: true;
}
export interface MyLoadNo {
  reason: 'late' | 'claim' | 'gone' | 'loading' | 'rights' | 'removed' | 'below' | 'accept' | 'busy';
  code?: string; at?: number; above?: string;
}
export type MyLoadResult = { ok: true; id: string; loading?: true } |
  { reason: 'window'; company: string | null } | (MyLoadNo & { on: string });
export interface MyLoads {
  older?: string[];
  loads: MyLoad[];
  waiting: Array<{ key: string; by: string; byName?: string }>;
}

/** What one company of this PC has the one that holds the lines to the person's devices do (runtime/person/line-ticket.ts). */
export type LineWish =
  | { what: 'send'; key: string; kind: string; body?: unknown }
  | { what: 'ask'; key: string; kind: string; body?: unknown; ms: number }
  | { what: 'fresh'; but?: string }
  | { what: 'letIn'; root: string; key: string; join: string; sig: string; card?: { name: string; kind: MyDeviceKind } }
  | { what: 'friend'; call: FriendCallName; input?: unknown };
/** What came of it. `not`: that company does not hold the lines, and did nothing. `no`: why there is no answer. */
export type LineGiven =
  | { not: true }
  | { sent: boolean }
  | { answer: { body?: unknown; no?: string } }
  | { news: { heard: string[]; silent: string[] } }
  | { letIn: { list: unknown; card?: { name: string; kind: MyDeviceKind } } | null }
  | { friend: unknown }
  | { friendNo: { code: string; message: string } };

declare module '../api/methods.ts' {
  interface Methods {
    /** Owner: this person's My ID as this device knows it. */
    'myId.get': { params: void; result: MyId };
    /** This window only: the rows of this profile's other devices, not those of company offers. */
    'myId.companies': { params: void; result: MyCompany[] };
    'myId.load': { params: { key: string }; result: MyLoadResult };
    'myId.loads': { params: void; result: MyLoads };
    'myId.mine': { params: { key: string; by: string }; result: { ok: boolean } };
    /** Own screen or this device's agent: "Yes", this is the first device. `instead`: it leaves its present My ID with this.
     *  `apart`: the profiles of `others` the person said are somebody else's; one that is missing there refuses the step. */
    'myId.first': { params: { instead?: boolean; apart?: string[] }; result: MyId };
    /** Own screen, only without a company: "Create user". The name and the picture are saved first; My ID follows, also by itself later. */
    'myId.newUser': { params: { name: string; picture?: string }; result: MyId };
    /** Own screen or this device's agent: joins the My ID typed (`number`) or scanned (`url`). `instead` as above, once the new one has proved. */
    'myId.connect': { params: { number?: string; url?: string; instead?: boolean }; result: MyId };
    /** Own screen: "New numbers" – a new request with new digits, in the place of the last one. */
    'myId.again': { params: void; result: MyId };
    /** Own screen: ends this device's request, or with a wait named, cancels just that entry before it gets a try. */
    'myId.cancel': { params: void | { waiting: string }; result: MyId };
    /** The app of a phone linked to this company, for the person's My ID: who is in one, or this phone's word to come in
     *  (runtime/person/linked.ts). */
    'myId.linked': { params: { what: string; is?: string; name?: string; root?: string; key?: string; join?: string; sig?: string; card?: { name: string; kind: string } }; result: MyIdLinked };
    /** Owner: the QR code. Asking for it says that a menu shows it: 'small' in the bar, 'large' in the QR view. */
    'myId.qr': { params: { size: 'small' | 'large' }; result: MyIdQr | null };
    /** Owner: a link of its own to copy as text. Who comes with it needs a yes here (asking.tap, myId.own). */
    'myId.link': { params: void; result: { url: string } | null };
    /** Own screen: whether the device that came with the copied link is the person's own. */
    'myId.own': { params: { id: string; yes: boolean }; result: MyIdEntered };
    /** Owner: the menu with the code is closed; the value in it runs out. */
    'myId.qrClosed': { params: void; result: { ok: true } };
    /** Owner: what else goes when this device is removed. */
    'myId.falls': { params: { key: string }; result: { falls: MyIdFalls[] } };
    /**
     * Own screen or this device's agent: removes one; `asked` are the keys myId.falls showed, `mine` the ticked ones, which
     * stay. 'changed': the list is another one now, ask again. 'full': nothing was removed, because this device has signed as
     * many removals as one may; another own device can still do it, or the person starts a new My ID.
     */
    'myId.remove': { params: { key: string; asked: string[]; mine: string[] }; result: { ok: true } | { no: 'changed' | 'full' } };
    /** Own screen or this device's agent: the digits a new device shows, four, or two of an older version. */
    'myId.enter': { params: { digits: string; group?: string }; result: MyIdEntered };
    /** Own screen or this device's agent: "Not yours?" – ends every request waiting here. */
    'myId.decline': { params: void; result: { ok: true } };
    /** This PC's shared clipboard switch (runtime/clipboard/): read without on, set with it. */
    'myId.clipboard': { params: { on?: boolean }; result: { on: boolean } };
  }
}

declare module '../api/events.ts' {
  interface EventMap {
    /** Something of myId.get changed; it carries nothing, the screen asks again (topic: system, owner). */
    'myId.updated': { at: number };
  }
}
