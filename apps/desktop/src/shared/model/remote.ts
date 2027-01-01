// Pairing devices to a company (identity-sync §3.4, P5 30.11.2026): one field "Enter a code" – the Company ID (one per
// company: the new device joins as a device of a new or existing person) or a person's My ID (their Personal ID: the new
// device joins as one of that person's devices), typed or scanned from the QR (shared/company/codes.ts). The new device
// finds a device of the company (this network first, then the meeting server); every device that may accept shows the
// request (a Company ID: every device of the company; a My ID: that person's devices and every CEO's); the first answer
// wins. The new device shows four digits, typed there before Accept: they alone tell the two devices that they talk to each
// other, so no list and no notice carries them. Accept names the device and – for a Company ID – the person and where they stand in
// the org; the accepting device makes the numbers, signs the certificate and hands over the company key and the devices
// list, sealed. The ninth digit is Luhn for legacy codes, Luhn + 2 for reserved companies (shared/company/codes.ts).
// Since 29.12.2026 it asks without the server as well (typed: 'digits', then 'accept'): the company's QR code (qr) leaves only
// Accept, a join code (invite) nothing. The server is asked at the same time, for older versions: one of them asks for eight
// digits (`older`, the last four are the same) or shows a code of its own, which the new device takes (`check`).
// Owns: the shapes shared by runtime and UI for this flow, the check digit, the remote.* methods and the remote.updated
// event (augmenting Methods / EventMap). Never: carries keys, session secrets, grants or tokens.

import type { LineGiven, LineWish } from './my-id.ts';
import type { PersonRole } from './people.ts';

/** Luhn check digit for a string of digits. */
export function luhnDigit(payload: string): string {
  let sum = 0;
  for (let index = 0; index < payload.length; index++) {
    let digit = Number(payload[payload.length - 1 - index]);
    if (index % 2 === 0) { digit *= 2; if (digit > 9) digit -= 9; }
    sum += digit;
  }
  return String((10 - (sum % 10)) % 10);
}

/** True for 9 digits whose last one is the Luhn check digit of the first eight. */
export function validRemoteId(digits: string): boolean {
  return /^\d{9}$/.test(digits) && luhnDigit(digits.slice(0, 8)) === digits[8];
}

/** The digits of a code as somebody typed or pasted it ("4536 8127"). */
export const codeDigits = (text: string): string => text.replace(/\D/g, '');
/** A code as a screen shows it: eight digits in two groups. */
export const codeText = (digits: string): string => (digits.length === 8 ? `${digits.slice(0, 4)} ${digits.slice(4)}` : digits);
/** Under a request that waits on an older device: it takes no typed code from another one. */
export const olderHolderText = (holder: string): string => `Accept it on ${holder}, or update ${holder}.`;

/** What the code typed means: 'company' – the Company ID (a device of a new or existing person); 'personal' – a person's My ID. */
export type JoinKind = 'company' | 'personal';
/** What kind of device joins. */
export type JoinDevice = 'pc' | 'phone' | 'web';

/** This device as the Devices page shows it. */
export interface RemoteSelf {
  deviceId: string;
  name: string;
  fingerprint: string;
  /** Other devices may ask to join here (settings.devices.findable, the company exists). */
  findable: boolean;
  /** The Company ID (9 digits) – the same on every device of the company; absent until this device holds the company key. */
  companyId?: string;
  /** My ID – this device's user's Personal ID; absent like companyId, or before the numbers are here. */
  myId?: string;
  /** This device's user and device number. */
  user?: number;
  device?: number;
  /** This device belongs to a CEO user (removing devices, roles, a new Company ID are done here). */
  ceo?: true;
}

/** A device asking to join, waiting for a person's answer. */
export interface RemoteIncoming {
  /** A My ID join of this device's own person: Accept may cover the account's other companies here (a phone or a PC). */
  account?: boolean;
  id: string;
  kind: JoinKind;
  deviceKind: JoinDevice;
  deviceId: string;
  name: string;
  fingerprint: string;
  /** The device that holds the request takes the code typed in this row. Absent: it runs an older version and is accepted there. */
  types?: true;
  /** The new device shows eight digits; absent: four, or it did not say. */
  digits?: 8;
  /** A request without the server: 'digits' – nobody knows yet who asks, the four digits come first; 'accept' – they were right, or it had the QR code: only Accept is left. */
  typed?: 'digits' | 'accept';
  /** Such a request by itself, the same on every PC that hears it. */
  ask?: string;
  /** Too many devices ask at once: digits are not taken now, the QR code still works. */
  crowded?: true;
  /** A wrong code was typed for it: how many more it takes. */
  left?: number;
  /** Where the request came from (empty when it came through this device's own loopback). */
  address?: string;
  expiresAt: number;
  /** The request waits on this other device (Accept here answers there); absent = it waits on this device. */
  via?: { deviceId: string; name: string };
  /** The name the new device's person gave themselves (a Company ID join; plain text, ≤ 80). */
  proposedName?: string;
  /** Whose device it becomes: a My ID's person, or the one here whom a Company ID join named. Absent: a new person. */
  user?: { n: number; name: string };
  /** Who joins, as this row shows it; Accept sends it back, so a name changed meanwhile is refused. Absent from a device before 0.3.67. */
  as?: string;
  /**
   * A phone that pairs again (reinstall = new key): this company's older rows with the same name that are not in use. Accept
   * may end them ("Replace the old …", ticked); the row shows those of the person picked.
   */
  replaces?: Array<{ id: string; name: string; lastSeenAt?: number; personId?: string }>;
}

/** The person Accept makes for a Company ID join (people.save) – made when that device collects the answer. */
export interface NewPerson {
  name: string;
  title?: string;
  /** Their manager: an agent or a person (people/manager.ts) – where they stand in the org. */
  managerId?: string;
  /** 'ceo' – another CEO beside the owner (shared/model/people.ts); absent = a member. */
  role?: PersonRole;
}

/** This device's own request to join (one at a time). */
export interface RemoteOutgoing {
  id: string;
  /** The code typed (9 digits). */
  typed: string;
  /** What the code meant, once a device of the company answered. */
  kind?: JoinKind;
  /** The company that answered (plain text) – "Joining Dojo". */
  company?: string;
  /** A My ID join: whose device this becomes (plain ≤ 80). */
  person?: string;
  /** A Company ID join: whom this side joins as – one of `people`, or a new person's name (remote.joinAs). */
  myName?: string;
  /** A Company ID join: the company's people this device may join as (plain names ≤ 80). Absent, like `name`, while eight digits show. */
  people?: string[];
  /** Asked with the company's QR code: nothing is compared, only accepted there. */
  qr?: true;
  /** Somebody there typed the right digits (or showed the QR code): what is left is Accept. */
  right?: true;
  /** A join code's request (devices.invite): the code names whom it joins as, and nothing is compared or accepted. */
  invite?: boolean;
  deviceId: string;
  /** The device that answered (plain text). Absent, like `company` and `person`, while eight digits show: nothing proves it yet. */
  name?: string;
  fingerprint: string;
  /** What an older version on the other device asks for in place of `code`: its eight digits. */
  older?: string;
  /** The code to type on the other device, 4 or 8 digits; '' until the exchange made it and while `check` is open. */
  code: string;
  /** The other device takes this code typed. Absent: an older version that only shows its own to compare. */
  types?: true;
  /** Typed digits and an older device there: this one waits for the code its person reads on it (remote.checkCode); `left`: the tries that remain. */
  check?: { left: number };
  /** 'confirm': an agent asked (devices.connect) that is not this company's own in Trust AI mode – the person here says yes first (remote.confirm) or cancels. */
  status: 'confirm' | 'waiting' | 'accepted' | 'declined' | 'expired' | 'failed' | 'cancelled';
  reason?: string;
  expiresAt: number;
}

/** What the Devices page shows (remote.state; `remote.updated` carries changes). */
export interface RemoteState {
  self: RemoteSelf;
  incoming: RemoteIncoming[];
  outgoing?: RemoteOutgoing;
  /** A code typed here still looks for its company: `outgoing` says nothing of it yet. */
  starting?: true;
  /** A first run only: the code typed (or the QR's link) under "+" › Connect before this company existed here – its Connect card asks with it. */
  enter?: string;
  /** This company was made for one of the person's other device that is being added here right now: its first run waits for that. */
  adding?: true;
  /** This device was removed from its company (when; the company's name): its agents have stopped, its data stays until the person deletes it.
   *  `ask`: the one that took it out was removed itself, so its person is asked whether it is still theirs (its row id, DeviceHold pair). */
  removed?: { at: number; company?: string; ask?: { id: string; by?: string; other?: string; out?: string } };
}

/** A code with its QR, as the profile menu (My ID) and Team (Company ID) show it. */
export interface CodeQr { code: string; url: string; qrDataUrl: string }

/** A join code's role (2.1.87): worker – a member person of its own (a CEO's device makes it); own – one more device of the maker's person. */
export type InviteRole = 'worker' | 'own';
export type InviteStatus = 'open' | 'used' | 'expired' | 'revoked';
/** A join code made here, as lists show it – never the code. `wrongTries`: proofs that did not match it. */
export interface InviteView { id: string; name: string; role: InviteRole; status: InviteStatus; createdAt: number; expiresAt: number; usedAt?: number; revokedAt?: number; wrongTries?: number }

/** How a cloud PC installs the runtime and joins with a join code (scripts/install-runtime.sh): devices.invite and Settings › Devices › Join code. */
export const INSTALL_URL = 'https://github.com/teydra/OpenAutark/releases/latest/download/install-runtime.sh';
export const joinCommand = (code: string) => `curl -fsSL ${INSTALL_URL} -o install-runtime.sh && AUTARK_JOIN=${code} AUTARK_START=1 sh install-runtime.sh`;

/** A company the person has on another device of theirs ("Add to this device", runtime/remote/company-offers.ts): `key` its public key, `on` the device that has it. */
export interface Offer {
  /** Reserved Company ID rather than the legacy derivation when asking by this key. */
  shifted?: true;
  key: string;
  name: string;
  icon?: string;
  on: string;
  /** That device is offline: it must be on to add the company. */
  off?: true;
  /** This device was taken out on another one: it asks there with `code`, and somebody accepts it. */
  ask?: true;
  code?: string;
  /** Desktop only. Not a second offer: the copy this PC is still getting. */
  load?: { id: string; person?: true; full?: true; operation?: string; retryHint?: string; stage: 'asking' | 'filling' | 'busy' };
  /** This PC is adding it now, for so many milliseconds. */
  adding?: number;
}
/** The details of remote.find's conflict: the folder on this PC that holds the company already (null: the first one). Left out for a caller it is not meant for (rpc/handlers/remote.ts folderFor). */
export interface HeldHere { heldBy?: string | null }
/** What a tap on an offer brings a phone. */
export type Added = { grant: object } | { ask: true; code: string } | { off: true; on: string } | { error: string };

declare module '../api/methods.ts' {
  interface Methods {
    /** Owner: this device (name, codes, numbers, findable), the devices asking here, and this device's own request. */
    'remote.state': { params: { codes?: boolean } | void; result: RemoteState };
    /** Owner: "+" › Connect to an existing company – is a device of the company this code names reachable, and is it not here already? Asks nobody to accept. */
    'remote.find': { params: { code: string }; result: { ok: true } };
    /** Owner: "Enter a code" – a Company ID or My ID (or the QR's link); `name`: the name I propose for my person (Company ID). */
    'remote.connect': { params: { code: string; name?: string }; result: RemoteOutgoing };
    /** An agent's request (status 'confirm'): the person's yes; the request goes on. */
    'remote.confirm': { params: void; result: RemoteOutgoing };
    /** The person, after typed digits: the 4-digit code their other device shows. The right one lets the request go on; the third wrong one ends it. */
    'remote.checkCode': { params: { code: string }; result: RemoteOutgoing };
    /** Owner: whom this device joins as (a Company ID request) – one of the company's people, or a new person's name. */
    'remote.joinAs': { params: { name: string }; result: RemoteOutgoing };
    /** Owner: cancels this device's open request, or closes its last outcome. */
    'remote.cancel': { params: void; result: { ok: true } };
    'profiles.takePhone': { params: { ticket: string; folder: string }; result: { phone: object; later?: { person: string; key?: string }; about?: { have?: string[]; mark?: string }; was?: string[] } };
    /** `held`: the phone said it holds this company already, so it got no second entry here (and no grant). */
    'profiles.linkPhone': { params: { ticket: string; folder: string }; result: { grant: object | null; held?: true } };
    'profiles.linkLater': { params: { ticket: string; folder: string }; result: { grant: object | null; held?: true } };
    'profiles.markPhone': { params: { ticket: string; folder: string }; result: { ok: true } };
    'profiles.takePc': { params: { ticket: string; folder: string }; result: { pc: object; person: string; mark?: string; repeat?: true } };
    'profiles.linkPc': { params: { ticket: string; folder: string }; result: { grant: object; holder: object } };
    'profiles.repeatPc': { params: { ticket: string; folder: string }; result: { grant: object; holder: object } };
    /** How a device of this company's own person stands with it (runtime/remote/company-offers.ts); empty: it is offered nothing. */
    'profiles.standing': { params: { folder: string; person: string; device: { kind: 'pc' | 'phone'; name: string; key?: string; mark?: string } }; result: { as?: 'tap' | 'accept'; code?: string } };
    /** 24.12.2026: a device leaves the person's other companies on this PC too (runtime/remote/remove-elsewhere.ts): asked first, then with a ticket. No `live`: the company cannot tell. */
    'profiles.holds': { params: { folder: string; person: string; device: { kind: 'pc' | 'phone'; name: string; key?: string; mark?: string } }; result: { live?: boolean } };
    'profiles.removeDevice': { params: { ticket: string; folder: string }; result: { ok: true } };
    'profiles.takeRemoval': { params: { ticket: string; folder: string }; result: { person: string; device: { kind: 'pc' | 'phone'; name: string; key?: string; mark?: string } } };
    'profiles.takeFollow': { params: { ticket: string; folder: string; device: object; half?: object }; result: { grant: object; holder: object } };
    'profiles.followPc': { params: { ticket: string; folder: string }; result: { ok: true } };
    /** The lines to the person's own devices, for a company of this PC that does not hold them (runtime/person/line-ticket.ts). */
    'profiles.handOver': { params: { ticket: string; folder: string }; result: { grant: object; holder: object; undo?: string } | import('./my-id.ts').MyLoadNo };
    'profiles.takeLoad': { params: { ticket: string; folder: string }; result: { ask: object; peer: string; n: string; full?: boolean } };
    'profiles.undoLoad': { params: { ticket: string; folder: string }; result: { ok: true } };
    'profiles.useLine': { params: { ticket: string; folder: string }; result: LineGiven };
    'profiles.takeLine': { params: { ticket: string; folder: string }; result: LineWish };
    /** Owner: accept (with the `code` the new device shows) or decline a request waiting here or on another device (`via`) – the joining side names its person; `name`: the person here does, where it named nobody. `next`: the digits were right, and Accept is still to come. */
    'remote.decide': { params: { folders?: string[]; id: string; accept: boolean; code?: string; replace?: boolean; as?: string; name?: string }; result: { ok: true; next?: 'accept' } };
    /** Owner: the Company ID and My ID with their QR codes (absent until this device has them). The company's code holds for one device and half an hour. */
    'remote.qr': { params: { code: string } | void; result: { companyId?: CodeQr; myId?: CodeQr; /** Only with `code`: it is one of this company. */ sameCompany?: boolean } };
    /** Owner on a CEO's device: a new Company ID (for someone who left on bad terms) – every device takes the new key. */
    'remote.newCompanyId': { params: void; result: { companyId: string } | { pending: true } };
    /** Owner: a single-use join code (30 minutes) for a PC with nobody at it (2.1.87) – the code is in this answer only. */
    'remote.invite': { params: { name?: string; role?: InviteRole }; result: { code: string; invite: InviteView } };
    /** Owner: the join codes made here – open, used, expired or revoked in the last day. */
    'remote.invites': { params: void; result: InviteView[] };
    /** Owner: takes a join code back (its id), or every open one ("all"). */
    'remote.revokeInvite': { params: { id: string }; result: { revoked: number } };
  }
}

declare module '../api/events.ts' {
  interface EventMap {
    /** A device asks to join, a request was decided, or this device's own request changed (topic: system, owner). */
    'remote.updated': RemoteState;
  }
}
