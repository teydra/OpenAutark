// Joining a company from the iPhone web app (identity-sync §3.4, P5 30.11.2026 – the one pairing flow, as a PC's
// runtime/remote/join.ts and Android's relay/RemotePair.java): "Enter a code" – a Company ID or My ID, typed or the QR's
// link (shared/company readCode). A fresh device key registers at the meeting server and finds the devices under the code;
// only an entry whose certificate the company key signed for its key and that proves the code is asked (that person's own
// devices before the CEOs' devices that answer for the Personal ID; a stale one does not end the search). remote1 v2 with
// this phone's info, an X25519 key and the code; the answer's certificate must prove the code again for the key that
// answered ('company': the Company ID of its company key, 'personal': the Personal ID of the user it names). remote2: both
// keys sign the transcript (role 'company' or 'personal:<n>') and the 4-digit code shows on both screens; remote3 until a
// person accepts on a device of the company. The accepted answer's MAC proves the session key, the grant opens with it only
// (shared/company openGrant), and company.ts checks and takes it: the device token (until P8), the certificate, the row,
// the company key and the company's PCs. An iPhone that locks while the person walks to the other device loses its socket:
// the wait registers the same key again and asks remote3 for the same session (Pairing.resume probes on return), and says
// honestly when the other device no longer knows the request.
// Owns: these steps and the paired result. Never: stores anything (the shell does), asks a device whose certificate does
// not prove the code, or takes an acceptance without the session key's MAC.

import type { PhonePc } from '../../shared/api/methods-phone.ts';
import { b64url, random, type Bytes } from '../../shared/bytes.ts';
import { certOk, companyIdOf, openGrant, personalIdOf, readCode, roleText, type Cert } from '../../shared/company/index.ts';
import type { JoinKind } from '../../shared/model/remote.ts';
import { plainLabel } from '../../shared/text/device-label.ts';
import { newDeviceKey, sas, sign, type DeviceKey } from '../../shared/link/index.ts';
import { takeGrant, type Membership } from './company.ts';
import { RelayLink, type Found, type WsFactory } from './relay.ts';

/** The pairing protocol (remote1 `v`), as runtime/remote/requests.ts PAIR_PROTOCOL. */
export const PAIR_PROTOCOL = 2;
const STEP_MS = 20_000;
const WAIT_MS = 70_000;

type Body = Record<string, unknown>;
/** One sealed request step to the other device and its opened reply. */
export type Transport = (body: Body, timeoutMs: number) => Promise<Body>;

/** What the code means on the device found: the company's ID, or the Personal ID of user `user`. */
export interface Meaning { kind: JoinKind; user?: number }

/** A device found under the code whose certificate proves it. */
export interface Proven extends Found { proof: Cert; meaning: Meaning }

/** A request the other device took (remote1); `match` – the code both screens show – is set once remote2 ran. */
export interface Asked {
  match: string; kind: JoinKind; company: string; person: string; pcName: string; pcPub: string;
  session: string; key: Bytes; t: Bytes; ephA: Bytes; ephB: Bytes; commit: string;
}

export const CANCELLED = 'Cancelled.';
export const NOT_FOUND = 'No device with this code is online at the meeting server. Open Autark on a device of that company – its Devices page shows the Company ID and My ID.';
export const IDENTITY_FAILED = 'The other device could not prove its identity – or it runs an older Autark: update it.';
const NOBODY = 'Nobody accepted it in time.';
/** Refusals after which the next device found is asked (a stale or wrong entry); a busy device or an open request stops. */
const NEXT_ON: ReadonlySet<string> = new Set(['unavailable', 'not_found', 'forbidden', 'bad_request']);

const refused = (code: string, message: string) => Object.assign(new Error(message), { code });
const reasonText = (reason: unknown): string =>
  (typeof reason === 'string' ? reason.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 200) : '') || 'The other device declined.';

/** A device id the other device accepts (dev_ + 20 base-36 characters). */
export function newDeviceId(): string {
  const digits = '0123456789abcdefghijklmnopqrstuvwxyz';
  return `dev_${Array.from(random(20), (b) => digits[b % 36]).join('')}`;
}

/** "iPhone" or "iPad" from the user agent (an iPad reports itself as a Mac with touch). */
export function phoneName(agent: string, touchPoints = 0): string {
  return /iPad/.test(agent) || (/Macintosh/.test(agent) && touchPoints > 1) ? 'iPad' : 'iPhone';
}

/** The entries whose certificate the company key signed for their own key and that prove `code`, that person's own devices first. */
export async function provenOf(found: readonly Found[], code: string): Promise<Proven[]> {
  const out: Proven[] = [];
  for (const entry of found) {
    const proof = await certOk(entry.cert, b64url(entry.pub));
    if (!proof) continue; // a device from before (no certificate) answers no code
    if ((await companyIdOf(proof.company)) === code) out.push({ ...entry, proof, meaning: { kind: 'company' } });
    else if (entry.as !== undefined && (await personalIdOf(proof.company, entry.as)) === code) out.push({ ...entry, proof, meaning: { kind: 'personal', user: entry.as } });
  }
  const answersFor = (entry: Proven) => Number(entry.meaning.user !== undefined && entry.meaning.user !== entry.proof.user);
  return out.sort((a, b) => answersFor(a) - answersFor(b));
}

export class RemotePair {
  readonly info: { id: string; name: string; kind: 'phone'; pub: string; addresses: string[] };
  private readonly transport: Transport;
  private readonly key: DeviceKey;

  constructor(transport: Transport, key: DeviceKey, deviceId: string, name: string) {
    this.transport = transport;
    this.key = key;
    this.info = { id: deviceId, name: plainLabel(name) || 'iPhone', kind: 'phone', pub: b64url(key.pub), addresses: [] };
  }

  /** remote1 to the device `found` under `code`: its identity, its commitment, what the code means there and its certificate proving it. */
  async ask(code: string, found: Proven): Promise<Asked> {
    const eph = await sas.newEphemeral();
    const first = await this.step({ kind: 'remote1', v: PAIR_PROTOCOL, device: this.info, eph: b64url(eph.pub), code }, STEP_MS);
    const pc = first.device as Body | undefined;
    const { session, commit } = first;
    const ephA = sas.bytesOf(first.eph, 32);
    const kind = first.kind === 'company' || first.kind === 'personal' ? first.kind : undefined;
    const user = kind === 'personal' && Number.isSafeInteger(first.user) ? first.user as number : undefined;
    if (!pc || typeof pc !== 'object' || typeof session !== 'string' || typeof commit !== 'string' || !ephA || !kind || (kind === 'personal' && user === undefined)) {
      throw refused('bad_request', 'Update Autark on the other device.');
    }
    const pub = b64url(found.pub);
    const proof = await certOk(first.cert, pub);
    const proves = proof?.company === found.proof.company && (kind === 'company' ? (await companyIdOf(proof.company)) === code : (await personalIdOf(proof.company, user!)) === code);
    if (pc.pub !== pub || !proves) throw refused('forbidden', 'A different device answered than the one found under this code.');
    const t = await sas.transcript(pc, this.info, ephA, eph.pub, commit, roleText({ kind, ...(user !== undefined ? { user } : {}) }));
    return {
      match: '', kind, company: plainLabel(first.company, 80), person: kind === 'personal' ? plainLabel(first.person, 80) : '',
      pcName: plainLabel(pc.name) || 'Device', pcPub: pub, session, key: await sas.sessionKey(eph.privateKey, ephA, t), t, ephA, ephB: eph.pub, commit,
    };
  }

  /** remote2: both sides prove their keys and reveal their nonces – the code shows on both screens. */
  async reveal(asked: Asked): Promise<Asked> {
    const nb = sas.newNonce();
    const second = await this.step({ kind: 'remote2', session: asked.session, nb: b64url(nb), sig: b64url(await sign(this.key.privateKey, sas.signedBytes('B', asked.t))) }, STEP_MS);
    const na = sas.bytesOf(second.na, 16);
    if (!na || (await sas.commitment(asked.ephA, asked.ephB, na)) !== asked.commit || !(await sas.verifySide(asked.pcPub, 'A', asked.t, second.sig))) throw new Error(IDENTITY_FAILED);
    return { ...asked, match: await sas.matchCode(asked.t, na, nb) };
  }

  /** remote3 until a person decides on a device of the company (each wait ≤ 55 s there); the opened grant. */
  async await(asked: Asked, cancelled: () => boolean): Promise<unknown> {
    while (!cancelled()) {
      const reply = await this.step({ kind: 'remote3', session: asked.session, mac: await sas.mac(asked.key, 'remote-wait', asked.session) }, WAIT_MS);
      if (reply.status === 'pending') continue;
      if (reply.status === 'declined') throw new Error(reasonText(reply.reason));
      if (reply.status !== 'accepted') throw new Error(NOBODY);
      const device = reply.device as Body | undefined;
      if (!device || typeof device !== 'object' || device.pub !== asked.pcPub || !sas.macOk(await sas.mac(asked.key, 'remote-accept', device, b64url(asked.t)), reply.mac)) {
        throw new Error(IDENTITY_FAILED);
      }
      const grant = await openGrant(asked.key, asked.t, reply.grant);
      if (grant === undefined) throw new Error('The answer did not open with this request’s key – update Autark on the other device.');
      return grant;
    }
    await this.cancel(asked);
    throw new Error(CANCELLED);
  }

  /** Tells the other device this request ends (≤ 3 s, errors ignored). */
  async cancel(asked: Asked): Promise<void> {
    try { await this.transport({ kind: 'remoteCancel', session: asked.session, mac: await sas.mac(asked.key, 'remote-cancel', asked.session) }, 3_000); } catch { /* it lets it expire */ }
  }

  private async step(body: Body, timeoutMs: number): Promise<Body> {
    const reply = await this.transport(body, timeoutMs);
    if (reply.ok === true) return reply;
    const error = reply.error as { code?: unknown; message?: unknown } | undefined;
    throw refused(typeof error?.code === 'string' ? error.code : 'forbidden', typeof error?.message === 'string' ? error.message.slice(0, 300) : 'The other device refused the request.');
  }
}

/** What pairing gives the phone (the shell keeps it in IndexedDB). */
export interface Paired { relay: string; key: DeviceKey; deviceId: string; token: string; pcs: PhonePc[]; company: Membership }

/** A pairing in progress: cancel() ends it (the other device hears it); resume() after the page was hidden checks the connection. */
export class Pairing {
  cancelled = false;
  /** Set while a step runs: tells the other device (remoteCancel once the code is shown) and closes the connection. */
  abort: (() => Promise<void>) | undefined;
  /** Set while the code is shown: a dead meeting-server socket closes, so the wait reconnects at once. */
  resume: (() => void) | undefined;
  cancel(): void { this.cancelled = true; void this.abort?.(); }
}

/** How often the wait for Accept reconnects in a row before it gives up (iOS kills the socket of a locked phone). */
export const WAIT_RECONNECTS = 4;
export const LOST_TEXT = 'The connection broke while you were accepting. If you accepted, the company may now list an unused iPhone: remove it in Settings › Devices, then enter the code again.';

/** Asks the devices found in order until one answers remote1 (a refusal in NEXT_ON or no answer: the next one). */
async function askFirst(exchange: RemotePair, found: readonly Proven[], code: string, use: (pc: Proven) => void): Promise<Asked> {
  let first: unknown;
  for (const candidate of found) {
    use(candidate);
    try { return await exchange.ask(code, candidate); } catch (error) {
      const why = (error as { code?: unknown }).code;
      if (why !== undefined && !NEXT_ON.has(String(why))) throw error;
      first ??= error;
    }
  }
  throw first;
}

/** Joins the company `code` names with a new key: the code shows through `shown`, then a person accepts on a device of the company. */
export async function pairByCode(input: { relay: string; code: string; name: string; pairing: Pairing; shown(asked: Asked): void; socket?: WsFactory }): Promise<Paired> {
  const code = readCode(input.code);
  const key = await newDeviceKey();
  const newLink = () => new RelayLink({ key, pins: new Map(), events: { presence: () => undefined, down: () => undefined }, socket: input.socket });
  let link = newLink();
  let asked: Asked | undefined;
  let exchange: RemotePair | undefined;
  let reconnected = false;
  input.pairing.abort = async () => { if (asked && exchange) await exchange.cancel(asked); link.close(); };
  try {
    await link.connect(input.relay);
    if (input.pairing.cancelled) throw new Error(CANCELLED);
    const found = await provenOf(await link.find(code), code);
    if (!found.length) throw new Error(NOT_FOUND);
    let pc: Found = found[0];
    // The wait for Accept survives a lost socket: the same key registers again and asks for the same session (the other
    // device repeats an accepted answer to a repeated wait).
    const send = async (body: Body, timeoutMs: number): Promise<Body> => {
      for (let tries = 0; ; tries++) {
        try { return await link.request(pc, { op: 'pair', body }, timeoutMs); } catch (error) {
          if (body.kind !== 'remote3' || input.pairing.cancelled || tries >= WAIT_RECONNECTS) throw tries ? new Error(LOST_TEXT) : error;
          link.close();
          if (tries) await new Promise((resolve) => setTimeout(resolve, 1_000 * tries)); // the network may need a moment after unlock
          link = newLink();
          try {
            await link.connect(input.relay);
            pc = (await link.find(code)).find((row) => row.fp === pc.fp) ?? pc;
            reconnected = true;
          } catch { if (tries + 1 >= WAIT_RECONNECTS) throw new Error(LOST_TEXT); }
        }
      }
    };
    exchange = new RemotePair(send, key, newDeviceId(), input.name);
    asked = await askFirst(exchange, found, code, (next) => { pc = next; });
    if (input.pairing.cancelled) throw new Error(CANCELLED);
    asked = await exchange.reveal(asked);
    if (input.pairing.cancelled) throw new Error(CANCELLED);
    input.shown(asked);
    input.pairing.resume = () => { const current = link; void current.probe(3_000).then((alive) => { if (!alive) current.close(); }); };
    let grant: unknown;
    try { grant = await exchange.await(asked, () => input.pairing.cancelled); } catch (error) {
      if (reconnected && error instanceof Error && error.message === NOBODY) throw new Error(LOST_TEXT);
      throw error;
    }
    const phone = (grant as { phone?: { token?: unknown; deviceId?: unknown } } | null)?.phone;
    if (typeof phone?.token !== 'string' || typeof phone.deviceId !== 'string') throw new Error('The answer carries no access for this phone – update Autark on the other device.');
    const taken = await takeGrant(grant, { pub: b64url(key.pub), id: phone.deviceId }, asked.pcPub);
    return { relay: input.relay, key, deviceId: phone.deviceId, token: phone.token, pcs: taken.pcs, company: taken.company };
  } catch (error) {
    if (input.pairing.cancelled) throw new Error(CANCELLED);
    throw error;
  } finally {
    input.pairing.abort = undefined;
    input.pairing.resume = undefined;
    link.close();
  }
}
