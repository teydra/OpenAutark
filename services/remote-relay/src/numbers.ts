// Numbers of people ("My ID", 23.12.2026): nine digits that belong to one person on all their devices. A number is an address
// for a request, never a proof of anything. It comes from the person's root key R, a key made once whose private half signs the
// person's first device and is then deleted. This server keeps one thing for good: that a number is taken, by which R (its
// fingerprint, the "long form") and whether the device finished setting it up (NumberStore). No name, no device, no address.
//   take  "I take this number"        yes: it was free, or it was taken with this same R (a lost answer locks nobody out)
//                                     no:  another R has it
//   have  "I have it, I am set up"    yes: taken with this R; from then on this connection answers for the number
//                                     no:  not taken with this R (whether another one has it is not said)
// Both carry the proof: R and the signatures from R down to the device's own key. A failure (`busy`) and a limit (`blocked`)
// are neither yes nor no. So nobody answers for a number without a signature that goes back to the R that took it.
// Limits count per address (limits.ts wideOf) in memory only: new numbers per hour and per day in all, and searches nobody
// answered. A free number and a taken one whose devices are off get the same answer, so a search tells nobody which it is.
// New companies can reserve a distinct kind of number with a company signature. Same store and limits, no device data.
// Owns: the derivation of a number, the check of a proof, the two commands with their limits. Never: sockets, the database
// itself (number-store.ts), logging a number, a key or an address.

import { codeOf } from './company.ts';
import type { CountStore } from './counts.ts';
import { Recent, type Limits } from './limits.ts';
import { b64url, fingerprintOf, key32, luhnDigit, opaque, signed } from './protocol.ts';

const HOUR = 60 * 60 * 1000;
/** Added to the check digit, so that a person's number can never equal a Remote ID, a Company ID or a Personal ID. */
const SHIFT = 5;
// Plain Luhn is already in use even by *offline* companies, devices and Personal IDs. Never allocate from it.
const NEW_COMPANY_SHIFT = 2;
/** Devices in a row a proof may have (each let the next one in). */
export const MAX_PERSON_LINKS = 32;
/** Numbers remembered as taken, so that a device that comes back needs no database. */
const MAX_KNOWN = 50_000;
/** After the database did not answer it is left alone this long. */
const REST_MS = 5_000;

const shifted = (digit: string, shift = SHIFT): string => String((Number(digit) + shift) % 10);

/** The number of a person: from the fingerprint of R, so whoever has the long form can check that it fits the nine digits. */
export function personNumberOf(long: string): string {
  const code = codeOf(`wf-person-id-v2|${long}`);
  return code.slice(0, 8) + shifted(code[8]);
}

/** Nine digits with the check digit of a person's number (every older kind of ID has the unshifted one). */
export const isPersonNumber = (id: string): boolean => /^\d{9}$/.test(id) && shifted(luhnDigit(id.slice(0, 8))) === id[8];

/** New companies only. Neither membershipOf nor a legacy hello opts a company into a new number. */
export function newCompanyNumberOf(long: string): string {
  const code = codeOf(`wf-company-id-v2|${long}`);
  return code.slice(0, 8) + shifted(code[8], NEW_COMPANY_SHIFT);
}
export const isNewCompanyNumber = (id: string): boolean =>
  /^\d{9}$/.test(id) && shifted(luhnDigit(id.slice(0, 8)), NEW_COMPANY_SHIFT) === id[8];

/** An explicit reservation signed by the company itself, not a certificate of any one device.
 * Replaying this can only confirm the same key's reservation. It never grants membership or presence. */
export const companyNumberText = (company: string, number: string): string => `wf-company-number-v2|${company}|${number}`;

/** What R signs for the person's first device. */
export const openText = (root: string, first: string): string => `wf-person-open-v1|${root}|${first}`;
/** What a device signs to let the next one in; `join` is the random value of that join, so an old yes cannot be used again. */
export const addText = (root: string, by: string, added: string, join: string): string => `wf-person-add-v1|${root}|${by}|${added}|${join}`;

/** One step from R to a device: its key, the signature of the one before it, and (from the second on) the value of the join. */
export interface PersonLink { pub: string; sig: string; join?: string }
/** What a device proves: the person's root key and long form, the number, and the steps down to its own key. */
export interface PersonProof { root: string; long: string; number: string; links: PersonLink[] }

/** 32 and 64 bytes in base64url with the unused last bits at zero: one key and one signature have one spelling. */
const KEY = /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/;
const SIG = /^[A-Za-z0-9_-]{85}[AQgw]$/;
/** The points of small order as hex with the sign bit taken off, then every y from 2^255-19 on (a second spelling of a small one). */
const WEAK = /^(?:0[01]0{62}|ecf{60}7f|26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc05|c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac037a|(?:e[def]|f[0-9a-f])f{60}7f)$/;
/**
 * Whether a key, or the point a signature begins with, is none of WEAK. OpenSSL takes such signatures in one version and
 * refuses them in the next, so without this rule the answer would change with the server's image. The apps have the same rule
 * (apps/desktop/src/shared/person/keys.ts); a test there holds both against each other.
 */
function plain(text: string): boolean {
  const point = Buffer.from(text, 'base64url').subarray(0, 32);
  point[31] &= 0x7f;
  return !WEAK.test(point.toString('hex'));
}
export const isPersonKey = (value: unknown): value is string => typeof value === 'string' && KEY.test(value) && plain(value);
export const isPersonSig = (value: unknown): value is string => typeof value === 'string' && SIG.test(value) && plain(value);
const personKey = (value: unknown): Buffer | undefined => (isPersonKey(value) ? key32(value) : undefined);

/** The proof in `value` for the device with fingerprint `fp`, checked signature by signature; else undefined. */
export function personOf(value: unknown, fp: string): PersonProof | undefined {
  const given = value as { root?: unknown; links?: unknown } | null | undefined;
  if (!given || typeof given !== 'object' || !Array.isArray(given.links) || given.links.length < 1 || given.links.length > MAX_PERSON_LINKS) return undefined;
  const rootKey = personKey(given.root);
  const last = personKey((given.links.at(-1) as { pub?: unknown } | null)?.pub);
  if (!rootKey || !last || fingerprintOf(last) !== fp) return undefined; // cheap, before any signature
  const root = b64url(rootKey);
  const links: PersonLink[] = [];
  let by = rootKey;
  for (const link of given.links as Array<{ pub?: unknown; sig?: unknown; join?: unknown } | null>) {
    const pub = personKey(link?.pub);
    if (!pub) return undefined;
    const key = b64url(pub);
    const first = !links.length;
    if (!first && !opaque(link!.join, 64)) return undefined;
    if (!isPersonSig(link!.sig) || !signed(by, first ? openText(root, key) : addText(root, b64url(by), key, link!.join as string), link!.sig)) return undefined;
    links.push({ pub: key, sig: link!.sig, ...(first ? {} : { join: link!.join as string }) });
    by = pub;
  }
  const long = fingerprintOf(rootKey);
  return { root, long, number: personNumberOf(long), links };
}

/** What is stored of a number, whole. */
export interface NumberRecord { long: string; state: 'taken' | 'set up' }
type Reservation = { number: string; long: string };

/** Where taken numbers are kept. Every call throws when the database did not answer; none of them ever frees a number. */
export interface NumberStore {
  get(number: string): Promise<NumberRecord | undefined>;
  /** Creates the record as "taken" only when there is none, in one step (two servers at once: one yes). False: there was one. */
  create(number: string, long: string): Promise<boolean>;
  setUp(number: string): Promise<void>;
  /** Where the server's counts of its own use go, if the database keeps them too (counts.ts). */
  add?: CountStore['add'];
}

/** `wait`: after how many seconds it is worth asking again. */
export interface NumberRefusal { error: 'busy' | 'blocked'; wait: number }
export type NumberAnswer = { yes: boolean } | NumberRefusal;

export interface Numbers {
  take(proof: PersonProof, address: string): Promise<NumberAnswer>;
  have(proof: PersonProof, address: string): Promise<NumberAnswer>;
  /** Count command(address) first, just as for a person's proof. Only 'take' may allocate. Caller checks membership for 'have'. */
  company(action: 'take' | 'have', claim: unknown, address: string): Promise<NumberAnswer | { error: 'bad_request' }>;
  /** Whether `address` may check another proof now; counts it. */
  command(address: string): NumberRefusal | undefined;
  /** Whether `address` may search for a person's number now; counts the search. */
  search(address: string): NumberRefusal | undefined;
  /** A search by `address` that nobody answered. */
  missed(address: string): void;
  /** Forgets addresses whose time is over. */
  sweep(): void;
}

export function createNumbers(options: { store: NumberStore; limits: Limits; now: () => number; log: (message: string, data?: Record<string, number | string>) => void }): Numbers {
  const { store, limits, now, log } = options;
  const known = new Map<string, NumberRecord>();
  const taken = new Recent(HOUR, now);
  const misses = new Recent(HOUR, now);
  const resting = new Recent(HOUR, now);
  const commands = new Recent(60_000, now);
  const searches = new Recent(60_000, now);
  let today = '';
  let count = 0;
  let restUntil = 0;
  let setUpFrom = 0;

  const seconds = (ms: number) => Math.max(1, Math.ceil(ms / 1000));
  const blocked = (ms: number): NumberRefusal => ({ error: 'blocked', wait: seconds(ms) });
  const day = () => new Date(now()).toISOString().slice(0, 10);
  const newDay = () => { if (today !== day()) { if (count) log('numbers taken in a day', { day: today, count }); today = day(); count = 0; } };

  function remember(number: string, record: NumberRecord): void {
    known.delete(number);
    known.set(number, record);
    if (known.size > MAX_KNOWN) known.delete(known.keys().next().value!);
  }

  /** The database did not answer: a word in the log at most once per rest, and nobody asks it again until then. */
  function failed(error: unknown): NumberRefusal {
    if (now() >= restUntil) log('numbers: the database did not answer', { reason: error instanceof Error ? error.message.slice(0, 120) : 'unknown' });
    restUntil = now() + REST_MS;
    return { error: 'busy', wait: seconds(REST_MS) };
  }
  const rests = (): NumberRefusal | undefined => (now() < restUntil ? { error: 'busy', wait: seconds(restUntil - now()) } : undefined);

  /** Writes "set up". It decides nothing, so a failure takes no yes back and holds nobody up; a later `have` tries again. */
  async function setUp(proof: Reservation): Promise<void> {
    if (now() < Math.max(restUntil, setUpFrom)) return;
    try {
      await store.setUp(proof.number);
      remember(proof.number, { long: proof.long, state: 'set up' });
    } catch (error) {
      if (now() >= setUpFrom) log('numbers: "set up" was not written', { reason: error instanceof Error ? error.message.slice(0, 120) : 'unknown' });
      setUpFrom = now() + REST_MS;
    }
  }

  function missed(address: string): void {
    misses.add(address);
    if (misses.wait(address, limits.missesPerHour) && !resting.wait(address, 1)) resting.add(address);
  }

  async function take(proof: Reservation, address: string): Promise<NumberAnswer> {
    const held = known.get(proof.number);
    if (held?.long === proof.long) return { yes: true };
    newDay();
    if (count >= limits.numbersPerDayTotal) return blocked(Date.parse(`${today}T00:00:00Z`) + 24 * HOUR - now());
    const wait = taken.wait(address, limits.numbersPerHour);
    if (wait) return blocked(wait);
    const pause = held ? undefined : rests();
    if (pause) return pause;
    // Counted before the database is asked, so a burst cannot run past the limits; given back when it took no number.
    const giveBack = taken.add(address);
    const startedOn = today;
    count++;
    let counted = true;
    const uncount = () => { if (counted && startedOn === today) count--; counted = false; }; // once: the way through `catch` may come here again
    if (held) { uncount(); return { yes: false }; } // a try at another person's number stays counted for this address
    try {
      if (await store.create(proof.number, proof.long)) {
        remember(proof.number, { long: proof.long, state: 'taken' });
        if (count === limits.numbersPerDayTotal) log('numbers of the day used up', { count });
        return { yes: true };
      }
      uncount();
      const record = await store.get(proof.number);
      if (!record) throw new Error('a number is there and not there');
      remember(proof.number, record);
      if (record.long !== proof.long) return { yes: false };
      giveBack();
      return { yes: true };
    } catch (error) {
      uncount();
      giveBack();
      return failed(error);
    }
  }

  async function have(proof: Reservation, address: string): Promise<NumberAnswer> {
    let record = known.get(proof.number);
    if (record?.long !== proof.long) {
      const rest = resting.wait(address, 1);
      if (rest) return blocked(rest);
      const pause = rests();
      if (pause) return pause;
      try { record ??= await store.get(proof.number); } catch (error) { return failed(error); }
      if (record) remember(proof.number, record);
      if (record?.long !== proof.long) { missed(address); return { yes: false }; }
    }
    if (record.state !== 'set up') await setUp(proof);
    return { yes: true };
  }

  const company: Numbers['company'] = async (action, claim, address) => {
    const { company, number, sig } = (claim ?? {}) as { company?: unknown; number?: unknown; sig?: unknown };
    if (!isPersonKey(company) || typeof number !== 'string' || (action === 'take' && !isPersonSig(sig))) return { error: 'bad_request' };
    const key = Buffer.from(company, 'base64url');
    const long = fingerprintOf(key);
    if (number !== newCompanyNumberOf(long) || (action === 'take' && !signed(key, companyNumberText(company, number), sig))) return { error: 'bad_request' };
    return (action === 'take' ? take : have)({ number, long }, address);
  };

  function command(address: string): NumberRefusal | undefined {
    const wait = commands.wait(address, limits.numberCommandsPerMinute);
    if (wait) return blocked(wait);
    commands.add(address);
    return undefined;
  }

  function search(address: string): NumberRefusal | undefined {
    const wait = Math.max(resting.wait(address, 1), searches.wait(address, limits.findsPerMinute));
    if (wait) return blocked(wait);
    searches.add(address);
    return undefined;
  }

  return { take, have, company, command, search, missed, sweep: () => { newDay(); for (const recent of [taken, misses, resting, commands, searches]) recent.sweep(); } };
}
