// The limits of a pairing request (remote/requests.ts, remote/join.ts): how long it lives, how many may be open, and how
// long an answer the other side takes. Split out of requests.ts (0.3.68, its hard line limit).
// Owns: these numbers and lines (also the refusal of an agent's Accept in Secure mode), the lane a request came in on, and the
// count of requests: per address, those from this network together and those through the meeting server together.
// Never: keeps a request or decides one.
import { GRANT_MAX, sealedLength } from '../../shared/company/index.ts';

export const REQUEST_TTL_MS = 5 * 60_000;
/** The longest between two first steps of a new device: remote1 to remote2, remote2 to its first remote3. */
export const COMMIT_TTL_MS = 60_000;
/** How long an accepted answer stays collectable at least (the requester may be between two waits). */
export const DELIVERY_GRACE_MS = 60_000;
/** The longest an accepted answer stays collectable, counted from the Accept. */
export const DELIVERY_MAX_MS = 10 * 60_000;
/** Until when an answer accepted at `acceptedAt` stays collectable after a step forward at `now`; never shorter than before. */
export const heldUntil = (expiresAt: number, acceptedAt: number, now: number) => Math.max(expiresAt, Math.min(now + DELIVERY_GRACE_MS, acceptedAt + DELIVERY_MAX_MS));
/** How many requests of one lane may be open at a time. */
export const MAX_OPEN = 3;
export const PER_ADDRESS = 5;
export const ADDRESS_WINDOW_MS = 10 * 60_000;
/** Requests per address, in memory only. */
export class AddressHits {
  private readonly hits = new Map<string, { start: number; count: number }>();

  /** Counts one request from `address`; false when over the limit. */
  take(address: string, now: number): boolean {
    let entry = this.hits.get(address);
    if (!entry || now - entry.start >= ADDRESS_WINDOW_MS) {
      if (this.hits.size >= 256) for (const [key, value] of this.hits) if (now - value.start >= ADDRESS_WINDOW_MS) this.hits.delete(key);
      entry = { start: now, count: 0 };
      this.hits.set(address, entry);
    }
    entry.count++;
    return entry.count <= PER_ADDRESS;
  }
}
/** Requests through the meeting server that nobody accepted, in any ten minutes. */
export const SERVER_MAX = 8;
/** The same for the requests from this network, whatever address each came from. */
export const LOCAL_MAX = 12;
/** Did it come through the meeting server (devices/rendezvous/service.ts pairIn)? */
export const throughServer = (address: string): boolean => address.startsWith('relay:');
/** How a request came in. Each lane has open places of its own, so none keeps the others out. */
export type Lane = 'local' | 'server' | 'local invite' | 'server invite';
export const laneOf = (address: string | undefined, invite: boolean): Lane => `${throughServer(address ?? '') ? 'server' : 'local'}${invite ? ' invite' : ''}`;
/**
 * Every request that gets a place counts, whether it shows or not. From this network: per address, and all of them together. Through
 * the meeting server: all of them together, on their own count, so neither way uses up the other. One that was accepted no longer counts in
 * a total, so adding many devices never meets it. Join codes have totals of their own (nobody types their digits), so a join
 * code still works when the others have used theirs up.
 */
export class RequestHits {
  private readonly addresses = new AddressHits();
  private readonly local = { digits: new Map<string, number>(), invite: new Map<string, number>() }; // request id -> when it came
  private readonly server = { digits: new Map<string, number>(), invite: new Map<string, number>() };

  /** Counts the request `id`; the refusal when it is over a limit. */
  take(id: string, address: string, invite: boolean, now: number): string | undefined {
    const far = throughServer(address);
    const hits = (far ? this.server : this.local)[invite ? 'invite' : 'digits'];
    for (const [key, at] of hits) if (now - at >= ADDRESS_WINDOW_MS) hits.delete(key);
    if (hits.size >= (far ? SERVER_MAX : LOCAL_MAX)) return far ? TOO_MANY_SERVER : TOO_MANY_LOCAL;
    if (!far && !this.addresses.take(address || 'unknown', now)) return TOO_MANY; // after the total: what that refuses does not count here
    hits.set(id, now);
    return undefined;
  }

  /** The request `id` was accepted. */
  accepted(id: string): void { for (const { digits, invite } of [this.local, this.server]) { digits.delete(id); invite.delete(id); } }
}
export const TOO_MANY = 'Too many requests from this address. Try again in a few minutes.';
export const TOO_MANY_LOCAL = 'Too many devices asked here in the last minutes. Try again in a few minutes, or use a join code.';
export const TOO_MANY_SERVER = 'Too many requests came in over the internet. Try again in a few minutes, or use a join code.';
export const INVITE_INVALID = 'This join code is not valid.';
/** A Company ID join that names nobody (2.1.83: each such Accept made one more nameless person called like the PC). */
export const unnamedText = (device: string): string => `${device} has not said who joins yet. On ${device}, pick a person under Join as or type a new name, then accept here.`;
/** A phone that was here before and is not let in by its goodbye alone: it asks once more, as any new device does. */
export const askAgainText = (pc: string): string => `${pc} needs your OK this time. Connect once more with the same code, then type the code this phone shows on ${pc}.`;
/**
 * How long one wait for the Accept is held before it answers 'pending'. An Accept at its very end still has to start and link
 * the chosen companies (profile-phone.ts, up to about 38 s) while the asker listens. Both together stay under ASK_WAIT_MS, with
 * a few seconds left for what this PC stores first and for the way there and back.
 */
export const WAIT_MAX_MS = 25_000;
/** How long the asker listens to one wait; the phone apps have the same 70 s built in (RemotePair). */
export const ASK_WAIT_MS = 70_000;
/**
 * Characters of the sealed grant in one answer: with the device and the MAC, sealed and base64url again, it stays under the
 * meeting server's 16 KB control frame (services/remote-relay/src/protocol.ts MAX_CONTROL_BYTES).
 */
export const GRANT_PART = 11_000;
/** The pairing protocol (remote1 `v`): 2 since P5 – a device from before hears to update. */
export const PAIR_PROTOCOL = 2;
export const IDENTITY_FAILED = 'The other device could not prove its identity – or one of the two runs an older Autark: update both.';
/** An agent's Accept (Naming.byAgent) on the holder in Secure mode (2.1.82): joining is the person's step, also from a linked PC. */
export const secureHolderText = (holder: string): string =>
  `${holder} holds this request and is in Secure mode, so accepting the device is the person's own step: they type its code in Settings › Devices. ${holder} takes no agent's accept while it is in Secure mode; a decline goes through.`;

/** How a remote3 came: `parts` – it collects a long grant in pieces; `relayed` – through the meeting server. */
export interface Way { parts: boolean; relayed: boolean }
/**
 * The longest sealed answer this requester takes: an Autark from before 0.3.68 takes one answer, and the meeting server
 * drops a longer one.
 */
export const roomOf = (way: Way) => (way.parts || !way.relayed ? GRANT_MAX : GRANT_PART);
/**
 * The grant as this requester can take it: an account longer than `room` goes as its main company alone, which `link`
 * measured before it stored the device (a phone since 0.3.67 asks for the others over its link).
 */
export function fitted(grant: unknown, room: number, shortened: (leftOut: number) => void): unknown {
  const { companies, ...main } = grant as { companies?: unknown[] };
  if (!companies?.length || sealedLength(grant) <= room) return grant;
  shortened(companies.length);
  return main;
}
