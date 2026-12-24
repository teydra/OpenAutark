// The proof by which a person's new device joins the others ("My ID", 23.12.2026): the new device shows two digits, the
// person types them on a device that is already in, and each side proves to the other that it has the same two. Two digits
// are 100 possibilities, so everything here serves one rule: a wrong try is exactly one guess and tells nothing more.
//   new -> old  ask    { key, request, y, mark? }   key = the new device's person key, request = 16 random bytes
//   old -> new  answer { y, proof }                 after the person typed the digits
//   new -> old  end    { proof }                    only after the answer's proof was right
// The old device proves first. The other way round a cheat could take the new device's proof, test his guess at home and go
// silent, and nobody would count it. cpace.ts does the mathematics; bound into it are the digits, the value of a scanned code, the
// person's root key R, both person device keys and the request, so a proof counts for exactly these two devices.
// `mark` shows that the new device read the code on this screen: the old device drops a wrong one before it rings.
// The end gives each side a key per direction and `join`, the value both sign into the person's list; it is new every time.
// Java: relay/DigitProof.java, Swift: Core/DigitProof.swift. Bytes: test/link-vectors/proof-v1.json.
// Owns: these three messages, their order and that everything is used once. Never: sockets, screens, time, how many tries a
// person or a stranger has, or the list. It gives back no digits and no key before the proof.

import { b64url, concat, fromB64url, same, utf8, type Bytes } from '../bytes.ts';
import { confirmation, generator, lvCat, sessionKey, type Said } from './cpace.ts';
import { FRESH, hkdf, hmac, x25519, type Ephemeral, type Fresh } from './crypto.ts';

export interface ProofAsk { key: string; request: string; y: string; mark?: string }
export interface ProofAnswer { y: string; proof: string }
export interface ProofEnd { proof: string }

/** What a side has after the other one proved the digits: whom it talks to, a key per direction, and the value of this join. */
export interface Proven { peer: string; send: Bytes; receive: Bytes; join: string }

/** Everything the other side can cause: wrong digits, a changed message, a bad point. It never says which. */
export class NoMatch extends Error { constructor() { super('no match'); this.name = 'NoMatch'; } }

/** Bytes of the value in a scanned code. */
export const SCAN_BYTES = 16;
const REQUEST_BYTES = 16;
const NEW = utf8('new');
const OLD = utf8('old');
const NONE = new Uint8Array(0);

/** Who takes part: R and the person device key of each side (base64url of 32 bytes, as they stand in the signed texts). */
interface Pair { root: string; newKey: string; oldKey: string }

const names = (pair: Pair): Bytes => lvCat(utf8('wf-person-proof-v1'), utf8(pair.root), utf8(pair.newKey), utf8(pair.oldKey));

const start = async (digits: string, scanned: Uint8Array | undefined, pair: Pair, request: Uint8Array, scalar: Ephemeral): Promise<Bytes> =>
  x25519(scalar.privateKey, await generator(lvCat(utf8(digits), scanned ?? NONE), names(pair), request));

const markOf = (scanned: Uint8Array, pair: Pair, request: Uint8Array, y: Uint8Array): Promise<Bytes> =>
  hmac(scanned, lvCat(utf8('wf-person-scan-v1'), names(pair), request, y));

/** Both proofs and what follows from the session key. Only `finish` steps may hand on `keys`. */
async function conclude(scalar: Ephemeral, other: Uint8Array, request: Uint8Array, yNew: Uint8Array, yOld: Uint8Array) {
  const first: Said = { y: yNew, ad: NEW };
  const second: Said = { y: yOld, ad: OLD };
  const isk = await sessionKey(scalar.privateKey, other, request, first, second);
  const keys = await hkdf(isk, NONE, 'wf-person-proof-v1 keys', 80);
  return {
    newProof: await confirmation(isk, request, first), oldProof: await confirmation(isk, request, second),
    toOld: keys.slice(0, 32), toNew: keys.slice(32, 64), join: b64url(keys.slice(64)),
  };
}

/** The bytes of a base64url text of exactly `length` bytes in its one right spelling, else undefined. */
function read(text: unknown, length: number): Bytes | undefined {
  if (typeof text !== 'string' || text.length !== Math.ceil((length * 4) / 3) || !/^[A-Za-z0-9_-]+$/.test(text)) return undefined;
  const out = fromB64url(text);
  return b64url(out) === text ? out : undefined;
}
const needKeys = (...keys: string[]): void => { if (!keys.every((key) => read(key, 32))) throw new Error('bad key'); };
const needScanned = (value: Uint8Array | undefined): void => { if (value && value.length !== SCAN_BYTES) throw new Error('bad scanned value'); };
const needDigits = (digits: string): void => { if (typeof digits !== 'string' || !/^[0-9]{2}$/.test(digits)) throw new Error('two digits are needed'); };

/** A field of a message from outside, or no match. */
function field(message: unknown, name: string, length: number): Bytes {
  const out = read((message as Record<string, unknown> | null | undefined)?.[name], length);
  if (!out) throw new NoMatch();
  return out;
}

/** Two digits for a new device to show, every pair equally likely (200 of a byte's 256 values are taken). */
export function newDigits(fresh: Fresh = FRESH): string {
  for (;;) {
    const [byte] = fresh.bytes(1);
    if (byte < 200) return String(byte % 100).padStart(2, '0');
  }
}

/** One device the new device asks. */
export interface Asked {
  readonly ask: ProofAsk;
  /** Checks the old device's proof, once. `end` goes to it at once: it exists only because the proof was right. */
  check(answer: unknown): Promise<{ end: ProofEnd; proven: Proven }>;
}

/**
 * The new device's side: one request with one pair of digits, asked of every device that answers for the number. The first
 * wrong proof from any of them closes it for all, so however many devices a cheat plays he has one guess. Two right proofs
 * are both given back: whoever calls this takes none of them then.
 */
export class DigitRequest {
  #open: { digits: string; root: string; key: string; scanned?: Bytes } | undefined;
  #line: Promise<unknown> = Promise.resolve();
  readonly #fresh: Fresh;

  constructor(options: { digits: string; root: string; key: string; scanned?: Uint8Array }, fresh: Fresh = FRESH) {
    needDigits(options.digits);
    needKeys(options.root, options.key);
    needScanned(options.scanned);
    this.#open = { ...options, scanned: options.scanned && concat(options.scanned) };
    this.#fresh = fresh;
  }

  get closed(): boolean { return !this.#open; }
  close(): void { this.#open = undefined; }

  /**
   * A session of its own with the device that has the person key `peer`. The digits do not prove that key: whoever can answer
   * in its name has the one guess. So `ask` goes out sealed to a box key that `peer` signed (seal.ts), or the server has it too.
   */
  async to(peer: string): Promise<Asked> {
    needKeys(peer);
    const own = this.#open;
    if (!own) throw new Error('this request is over');
    const pair: Pair = { root: own.root, newKey: own.key, oldKey: peer };
    const request = this.#fresh.bytes(REQUEST_BYTES);
    let scalar: Ephemeral | undefined = await this.#fresh.x25519();
    const y = await start(own.digits, own.scanned, pair, request, scalar);
    const mark = own.scanned && b64url(await markOf(own.scanned, pair, request, y));
    if (!this.#open) throw new Error('this request is over');
    return {
      ask: { key: own.key, request: b64url(request), y: b64url(y), ...(mark ? { mark } : {}) },
      check: (answer) => this.#inTurn(async () => {
        const mine = scalar;
        scalar = undefined;
        if (!mine || !this.#open) throw new Error('this request is over');
        try {
          const yOld = field(answer, 'y', 32);
          const proof = field(answer, 'proof', 32);
          const done = await conclude(mine, yOld, request, y, yOld);
          if (!same(done.oldProof, proof) || this.closed) throw new NoMatch();
          return { end: { proof: b64url(done.newProof) }, proven: { peer, send: done.toOld, receive: done.toNew, join: done.join } };
        } catch {
          this.close();
          throw new NoMatch();
        }
      }),
    };
  }

  /** One after another: of two answers that come together, the second is looked at only when the first was right. */
  #inTurn<T>(step: () => Promise<T>): Promise<T> {
    const run = this.#line.then(step);
    this.#line = run.catch(() => undefined);
    return run;
  }
}

/** A request an old device has heard. It takes digits once; after a wrong pair the new device has to ask again. */
export interface HeardAsk {
  /** The key the new device says it has. It is proven only when `finish` gives it back as `peer`. */
  readonly key: string;
  /** It read the code on this device's screen. */
  readonly scanned: boolean;
  answer(digits: string): Promise<{ answer: ProofAnswer; finish(end: unknown): Promise<Proven> }>;
  /** Ends it, also between `answer` and `finish`. */
  close(): void;
}

/**
 * The old device's side. Undefined when the message is no request, or says it was scanned and does not prove `scanned`, the value
 * in this device's code: that one is dropped without a word.
 */
export async function hearAsk(ask: unknown, self: { root: string; key: string; scanned?: Uint8Array }, fresh: Fresh = FRESH): Promise<HeardAsk | undefined> {
  needKeys(self.root, self.key);
  needScanned(self.scanned);
  const { key, mark } = (ask ?? {}) as { key?: unknown; mark?: unknown };
  if (typeof key !== 'string' || !read(key, 32)) return undefined;
  const pair: Pair = { root: self.root, newKey: key, oldKey: self.key };
  let request: Bytes;
  let yNew: Bytes;
  let scanned: Bytes | undefined;
  try {
    request = field(ask, 'request', REQUEST_BYTES);
    yNew = field(ask, 'y', 32);
    if (mark !== undefined) {
      if (!self.scanned || !same(await markOf(self.scanned, pair, request, yNew), field(ask, 'mark', 32))) return undefined;
      scanned = concat(self.scanned);
    }
  } catch {
    return undefined;
  }
  let typed = false;
  let closed = false;
  return {
    key,
    scanned: scanned !== undefined,
    close() { closed = true; },
    async answer(digits) {
      needDigits(digits);
      if (typed || closed) throw new Error('this request is over');
      typed = true;
      const scalar = await fresh.x25519();
      const yOld = await start(digits, scanned, pair, request, scalar);
      let done: Awaited<ReturnType<typeof conclude>> | undefined;
      try { done = await conclude(scalar, yNew, request, yNew, yOld); } catch { throw new NoMatch(); }
      if (closed) throw new Error('this request is over');
      return {
        answer: { y: b64url(yOld), proof: b64url(done.oldProof) },
        async finish(end) {
          const own = done;
          done = undefined;
          if (!own || closed) throw new Error('this request is over');
          if (!same(own.newProof, field(end, 'proof', 32))) throw new NoMatch();
          return { peer: key, send: own.toNew, receive: own.toOld, join: own.join };
        },
      };
    },
  };
}
