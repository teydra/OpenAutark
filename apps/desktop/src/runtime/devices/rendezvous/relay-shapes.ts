// The shapes the meeting-server client (relay-client.ts) shares with its users: a pinned device, a device found by a code,
// what protocol 2 registers (identity-sync P5), the connection's status, the events the client raises and what it is given.
// Owns: these types and the words for digits of several companies. Never: behaviour.

import type WebSocket from 'ws';
import type { Logger } from '../../contracts.ts';
import type { Timers } from '../mesh.ts';
import type { OpenJoinDoor } from './join-door.ts';
import type { RelayAddressFile } from './relay-dial.ts';
import type { SocketLike } from '../channel.ts';
import type { Cert } from '../../../shared/company/index.ts';
import type { PersonLink } from '../../../shared/person/index.ts';
import type { Talk } from './talk.ts';

export interface RelayPeer { fp: string; pub: string }
/** A device found by a code: its key, box key (signed by it), and – protocol 2 – its certificate and the user `as` whose Personal ID it is. */
export interface RelayEntry { fp: string; pub: string; box: string; cert?: unknown; as?: number }
/**
 * What the one who searches a code knows besides its digits: the company's key (its pair link), a join code's bind or the
 * device's fingerprint. The server lists only what fits; one from before these fields lists every match, so the caller checks.
 */
export interface FindBy { company?: string; bind?: string; fp?: string }
/** The digits alone fit devices of more than one company: nobody is asked. */
export const SEVERAL_COMPANIES = 'Several companies have these digits. Scan the QR code or use a join code.';
/** The devices online under a person's number (My ID): `root` is that person's key, which gives the digits, and each device brings the
 * signatures from it down to its own key. All of it checked (relay-wire.ts personIn). `whole`: the server left nobody out for want of
 * room, so a device that is not named was not online. */
export interface RelayPerson { root: string; whole?: true; devices: Array<{ fp: string; pub: string; box: string; links: PersonLink[] }> }
/** P5: what protocol 2 registers besides the pins (runtime/company relay()). */
export type CompanyAsk = (op: 'take' | 'have', claim: { company: string; number: string; sig?: string }) => Promise<NumberReply>;
export interface RelayCompany { shifted?: true; cert?: Cert; users: number[]; removed: string[] }
export type RelayStatus = 'off' | 'connecting' | 'connected' | 'error';

/** My ID: a request of a new device, still sealed to this device's box. `scanned`: it says it read the code; nothing about it is proved. */
export interface Knock { talk: Talk; scanned: boolean; e: string; c: string }

export interface DirectPeer extends SocketLike {
  readonly peer: string;
  readonly phone?: boolean;
  trusted(): void;
  proved(): void;
}

export interface RelayEvents {
  changed(): void;
  /** Just before this device registers on a new connection: the owner calls setPeers with what holds now. Absent: what was set last. */
  hello?(): void;
  presence(fp: string, online: boolean): void;
  incoming(socket: DirectPeer): void;
  courier?(socket: DirectPeer): void;
  /** A sealed pairing message from the key `from` (opened; the reply is sealed back); `source`: the relay's tag of its network source. */
  pair(from: string, body: unknown, source: string | undefined): Promise<unknown>;
  /** My ID: a new device asks to join. Absent: every such request is refused. */
  ask?(knock: Knock): void;
  /** My ID: the server refused a request because this device holds as many as it may; said every time. */
  full?(): void;
}

export interface RelayClientDeps {
  companyNumber?(ask: CompanyAsk): Promise<NumberReply>;
  identity: { publicKey: Buffer; sign(data: Uint8Array): Buffer };
  log: Logger;
  events: RelayEvents;
  /** Absent on the company-independent My ID and courier connections: default STUN. */
  stun?(): readonly string[] | undefined;
  /** Opens a router port for a device that joins (join-door.ts). Absent: none opens. */
  door?: OpenJoinDoor;
  timers?: Timers;
  random?: () => number;
  socket?: (url: string) => WebSocket;
  /** Where the server's last addresses are kept, for a name lookup that fails (relay-dial.ts). Absent: the lookup only. */
  addresses?: RelayAddressFile;
  now?: () => number;
  /** My ID: the connection of a person. To a server that gives out no numbers it says nothing at all. */
  numbersOnly?: boolean;
}

/** What the server said to `take` or `have`. */
export type NumberReply = { yes: boolean } | { yes?: undefined; code: string; wait?: number };
