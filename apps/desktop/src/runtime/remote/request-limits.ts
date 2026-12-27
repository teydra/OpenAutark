// The limits of a pairing request (remote/requests.ts, remote/join.ts): how long it lives, how many may be open, and how
// long an answer the other side takes. Split out of requests.ts (0.3.68, its hard line limit).
// Owns: these numbers and lines (also the refusal of an agent's Accept in Secure mode), and the count of requests per
// address. Never: keeps a request or decides one.
import { GRANT_MAX } from '../../shared/company/index.ts';

export const REQUEST_TTL_MS = 5 * 60_000;
export const COMMIT_TTL_MS = 60_000;
/** How long an accepted answer stays collectable at least (the requester may be between two waits). */
export const DELIVERY_GRACE_MS = 60_000;
/** The longest an accepted answer stays collectable, counted from the Accept. */
export const DELIVERY_MAX_MS = 10 * 60_000;
/** Until when an answer accepted at `acceptedAt` stays collectable after a step forward at `now`; never shorter than before. */
export const heldUntil = (expiresAt: number, acceptedAt: number, now: number) => Math.max(expiresAt, Math.min(now + DELIVERY_GRACE_MS, acceptedAt + DELIVERY_MAX_MS));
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
  `${holder} holds this request and is in Secure mode, so accepting the device is the person's own step: they compare its code and accept in Settings › Devices. ${holder} takes no agent's accept while it is in Secure mode; a decline goes through.`;

/** How a remote3 came: `parts` – it collects a long grant in pieces; `relayed` – through the meeting server. */
export interface Way { parts: boolean; relayed: boolean }
/**
 * The longest sealed answer this requester takes: an Autark from before 0.3.68 takes one answer, and the meeting server
 * drops a longer one.
 */
export const roomOf = (way: Way) => (way.parts || !way.relayed ? GRANT_MAX : GRANT_PART);
