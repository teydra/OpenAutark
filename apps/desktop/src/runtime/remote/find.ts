// Finding a device of the company a person's code names (identity-sync §3.4, P5 30.11.2026): this network first (the LAN
// hello, devices/discovery.ts), then the meeting server (protocol 2 finds devices under a Company ID and the Personal IDs
// they answer for; one still connecting is waited for – a free host wakes slowly). Every answer is only a hint: its
// certificate must be signed by the company key and prove the code – the Company ID of that key, or the Personal ID of a
// user it answers for – and the pairing request itself then proves the device's key (shared/link/sas.ts). What else the
// person gave narrows the search on both ways: the company's key of a pair link, the bind of a join code (`by`). With the
// digits alone the code to type is longer (join.ts), and digits that fit devices of more than one company find
// nobody. Answers naming the same device with different keys stay separate (an impostor never hides the real one).
// Nothing found: not_found says what was searched and names a meeting server that is off or not reachable.
// Owns: the candidate search, the proof check and the not_found texts. Never: trusts a candidate whose certificate does not prove the code.

import { WorkforceError } from '../../shared/errors.ts';
import { b64url } from '../../shared/bytes.ts';
import { bindOf, certOk, companyIdMatches, isNewCompanyId, personalIdOf, type Cert } from '../../shared/company/index.ts';
import type { HeldHere, JoinKind } from '../../shared/model/remote.ts';
import { SEVERAL_COMPANIES, type FindBy } from '../devices/rendezvous/relay-shapes.ts';

export type { FindBy } from '../devices/rendezvous/relay-shapes.ts';

/** A device found for a code: where to send the request (http(s) base URLs or the meeting server's `relay:<fp>`) and what it showed. */
export interface Found {
  deviceId: string; fingerprint: string; pub: string; addresses: string[]; cert: unknown;
  /** The user whose Personal ID the meeting server found it under (absent: the Company ID). */
  as?: number;
  /** The users it answers for (a LAN answer). */
  users?: number[];
}

/** A found device whose certificate proves the code: what the code means there (`user`: whose Personal ID it is). */
export interface Proven extends Found { proof: Cert; kind: JoinKind; user?: number }

export interface FindDeps {
  self: string;
  /** LAN hello answers (discovery.ts `discover`). */
  lan?(): Promise<Found[]>;
  /** The meeting server's devices under this code (devices/rendezvous/service.ts); off or not reachable: rejects 'unavailable' with the reason. */
  meeting?(code: string, signal: AbortSignal, by?: FindBy): Promise<Found[]>;
}

/** How long the meeting server lookup may take, waiting for a server that is still connecting (a free host's cold start). */
export const MEETING_TIMEOUT_MS = 45_000;
export const MEETING_OFF = 'Meeting server off (devices.relay)';
export const MEETING_UNREACHABLE = 'Meeting server not reachable';

export const NO_INVITE_DEVICE = 'The device that made this join code did not answer. Start Autark there, or check the internet on both.';

/** not_found: what was searched and what to do; `meeting` is why devices in other networks could not be asked. */
export function notFoundText(meeting?: string): string {
  const open = 'Open Autark on a device of that company and check the code there.';
  return meeting ? `${meeting.replace(/\.$/, '')} – no device with this code on this network. ${open}` : `No device with this code is online. ${open}`;
}

/** What `found` proves for `code`, or undefined: its certificate is for its key, signed by its company key, and names the code. */
export async function proves(found: Found, code: string): Promise<Proven | undefined> {
  const cert = await certOk(found.cert, found.pub);
  if (!cert) return undefined;
  if (await companyIdMatches(cert.company, code)) return { ...found, proof: cert, kind: 'company' };
  if (isNewCompanyId(code)) return undefined; // never a Personal ID
  for (const n of new Set([...(found.as !== undefined ? [found.as] : []), ...(found.users ?? [])].slice(0, 257))) {
    if ((await personalIdOf(cert.company, n)) === code) return { ...found, proof: cert, kind: 'personal', user: n };
  }
  return undefined;
}

/** Is it a device of the company – or, for a join code, the one device – that `by` names? */
async function fits(found: Proven, by: FindBy): Promise<boolean> {
  if (by.company && by.company !== found.proof.company) return false;
  return !by.bind || by.bind === b64url(await bindOf(found.proof.company, found.pub));
}

async function provenAll(list: readonly Found[], code: string, self: string, by: FindBy): Promise<Proven[]> {
  const out: Proven[] = [];
  for (const found of list) {
    if (found.deviceId === self) continue;
    const proven = await proves(found, code);
    if (proven && await fits(proven, by)) out.push(proven);
  }
  if (new Set(out.map((found) => found.proof.company)).size > 1) throw new WorkforceError('conflict', SEVERAL_COMPANIES);
  // a Personal ID: that person's own devices before the CEOs' devices that answer for it
  return out.sort((a, b) => Number(a.kind === 'personal' && a.proof.user !== a.user) - Number(b.kind === 'personal' && b.proof.user !== b.user));
}

/** Where in this network devices stand that prove the code, as `ip:port` (join-lanes.ts asks them without the server). */
export async function placesNear(lan: () => Promise<Found[]>, code: string, self: string, by: FindBy): Promise<string[]> {
  const near = await lan().then((list) => provenAll(list, code, self, by)).catch((): Proven[] => []);
  return near.flatMap((found) => found.addresses).flatMap((address) => /^http:\/\/(\d{1,3}(?:\.\d{1,3}){3}:\d{1,5})\/?$/.exec(address)?.[1] ?? []).slice(0, 8);
}

/** The refusal of a code that names the very company it was typed in. */
export const OWN_COMPANY = 'You already have this company on this PC.';

/** What the look before a new folder adds (service.ts find): this folder's own company, and the folder that holds one (already-here.ts heldBy). */
export interface HeldLook { own?: string; by?(company?: string): string | null | undefined }

/**
 * CEO 21.12.2026, a company once per PC: a pair link names its company's key and the devices found prove theirs (companiesOf);
 * one that another company folder here holds already (`held`, remote/already-here.ts) is refused with its line – each key
 * looked at once. `own`: so is the company of this very folder. `by`: the refusal says which folder it is, as an id in its details and never in its line.
 */
export function refuseHeld(companies: readonly string[], held: ((company: string) => string | undefined) | undefined, { own, by }: HeldLook = {}): void {
  for (const company of new Set(companies)) {
    const mine = company === own;
    const there = mine ? OWN_COMPANY : held?.(company);
    if (!there) continue;
    const heldBy = by?.(mine ? undefined : company);
    throw new WorkforceError('conflict', there, heldBy === undefined ? {} : { details: { heldBy } satisfies HeldHere });
  }
}

/** The company keys the devices found proved. */
export const companiesOf = (found: readonly Proven[]): string[] => found.map((candidate) => candidate.proof.company);

const SOON_MS = 4_000;

/** What a search finds; within a moment where a device also asks without the server (`both`, join-lanes.ts): nobody found says nothing there. */
export async function seenSoon(search: Promise<Proven[]>, both: boolean): Promise<Proven[]> {
  if (!both) return search;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const soon = new Promise<Proven[]>((resolve) => { timer = setTimeout(() => resolve([]), SOON_MS); });
  try {
    return await Promise.race([search.catch((error: unknown): Proven[] => {
      if (error instanceof WorkforceError && error.code === 'not_found') return [];
      throw error;
    }), soon]);
  } finally { clearTimeout(timer); }
}

/** The devices of the company `code` (and `by`) names: on this network, else at the meeting server; none: not_found. */
export async function findCode(deps: FindDeps, code: string, by: FindBy = {}): Promise<Proven[]> {
  const near = await provenAll(await (deps.lan?.().catch((): Found[] => []) ?? Promise.resolve([])), code, deps.self, by);
  if (near.length) return near;
  let gap: string | undefined;
  const far = await deps.meeting?.(code, AbortSignal.timeout(MEETING_TIMEOUT_MS), by).catch((error: unknown): Found[] => {
    if (error instanceof WorkforceError && error.code === 'conflict') throw error; // SEVERAL_COMPANIES
    gap = error instanceof WorkforceError && error.code === 'unavailable' ? error.message : MEETING_UNREACHABLE;
    return [];
  }) ?? [];
  const hits = await provenAll(far, code, deps.self, by);
  if (hits.length) return hits;
  throw new WorkforceError('not_found', by.bind && !gap ? NO_INVITE_DEVICE : notFoundText(gap));
}
