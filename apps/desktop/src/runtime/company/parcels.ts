// Whom this PC still has to tell that a person left a company on all their devices (22.12.2026, 2.1.118): one small file per
// leave beside the company folders. The company itself is gone from this PC by then, so the file holds what it takes to reach
// those devices without it: the signed leave (leave.ts – it speaks for itself wherever it arrives) with the rows that make
// its signer known, the meeting server, the keys of the devices, and a key made for this one purpose with the company's
// certificate for it, so the meeting server and the phones know the caller as one of the company. This PC's own key stays in
// the company's folder and goes with it. Any Autark that runs on this PC delivers them (devices/rendezvous/courier.ts); a
// device that heard it leaves the file, and with the last one the file goes. After PARCEL_MS nobody is looked for any more.
// 23.12.2026: a device deleted alone ("Delete from this device") while no PC of the company answered goes the same way: its
// file holds its goodbye (gone.ts) in place of a leave, for any one PC of the company – that one passes it on.
// 27.12.2026: the goodbye of a stopped add lies in its removal mark first (host/stop-mark.ts), and main puts it here.
// 29.12.2026: beside that key it holds this PC's public key and what this PC shares with each of the devices on the public relays (the
// root of the two keys, shared/link/find/roots.ts), so they are told there too, without the meeting server (courier-way.ts).
// Owns: these files (<companies>/.leaving, one per leave or goodbye, readable by this user only). Never: the company's name or data (the
// rows name the signer's device and person, as they do in every hello), this PC's own private key, or the delivery.

import { createHash, createPublicKey } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { newerLeaves, pendingWithdrawals } from '../../host/leave-withdrawal.ts';
export { dropParcelsOf } from '../../host/leave-withdrawal.ts';
import { companyOwnership } from '../../host/company-ownership.ts';
import { LEAVING_DIR } from '../../host/stop-mark.ts';
import { isCompanyId } from '../../shared/model/companies.ts';
import type { AppInfo } from '../../shared/api/host-bridge.ts';
import type { Cert, Gone, Leave, SignedRow } from '../../shared/company/index.ts';
import { b64url, exportPrivate, generateEd25519, rawPublic } from '../devices/keys.ts';
import { writeAtomic } from '../root/text-doc.ts';
import { leaveId } from './leave.ts';

/** What a parcel says: a person left on all their devices, or one device left. */
export type Parting = Leave | Gone;
export const isGone = (parting: Parting): parting is Gone => 'ref' in parting;
export const partingId = (parting: Parting): string => (isGone(parting) ? `gone|${parting.ref}|${parting.at}` : leaveId(parting));

/** A device still to be told; `any`: a PC of another person, or any PC for a goodbye – once one of these has it, the others need no word. */
export interface ParcelTarget { key: string; kind: 'pc' | 'phone'; any?: true; /** What this PC and that device share on the public relays (base64url). */ root?: string }

export interface Parcel {
  v: 1;
  leave: Parting;
  /** About the leave's signer, signed by devices of the company: a PC that was off when it joined knows it by them. */
  rows: SignedRow[];
  /** The company's meeting server. */
  relay: string;
  /** The public key (base64url) this PC had in the company: its place on the public relays. */
  from?: string;
  /** The one-purpose key (raw public key base64url, private pkcs8 base64) and the company's certificate for it. */
  key: { pub: string; pkcs8: string };
  cert: Cert;
  to: ParcelTarget[];
  /** The keys of the devices that have the leave: one that hears it later does not look for them. */
  told: string[];
  made: number;
}

/** A device that did not come back in a year is not looked for any more. */
export const PARCEL_MS = 366 * 24 * 60 * 60_000;
const FILE = /^[0-9a-f]{24}\.json$/;

/** Where this PC keeps them: beside the company folders (undefined where the host has none). */
export const parcelsDir = (app: Pick<AppInfo, 'companies'>): string | undefined => (app.companies ? path.join(app.companies.dir, LEAVING_DIR) : undefined);

/** The name of its file there. */
export const parcelName = (leave: Parting): string => `${createHash('sha256').update(partingId(leave)).digest('hex').slice(0, 24)}.json`;
const fileOf = (dir: string, leave: Parting): string => path.join(dir, parcelName(leave));

const isTarget = (value: unknown): value is ParcelTarget => {
  const target = value as ParcelTarget | null;
  return typeof target?.key === 'string' && (target.kind === 'pc' || target.kind === 'phone');
};

const isParting = (value: unknown): value is Parting => {
  const parting = value as Partial<Leave & Gone> | null;
  return typeof parting?.at === 'number' && (typeof parting.ref === 'string' ? typeof parting.key === 'string' : typeof parting.user === 'string' && typeof parting.by === 'string');
};

function parcelOf(text: string): Parcel | undefined {
  try {
    const parcel = JSON.parse(text) as Parcel | null;
    return parcel?.v === 1 && isParting(parcel.leave)
      && Array.isArray(parcel.rows) && Array.isArray(parcel.told) && typeof parcel.relay === 'string'
      && typeof parcel.key?.pub === 'string' && typeof parcel.key.pkcs8 === 'string' && typeof parcel.cert?.sig === 'string'
      && Number.isFinite(parcel.made) && Array.isArray(parcel.to) && parcel.to.every(isTarget) ? parcel : undefined;
  } catch { return undefined; }
}

const read = (file: string): Parcel | undefined => { try { return parcelOf(readFileSync(file, 'utf8')); } catch { return undefined; } };

/** A parcel ready to go; its one-purpose key is made here and `certify` signs the certificate for it with the company key. */
export function makeParcel(parcel: Omit<Parcel, 'v' | 'key' | 'cert'>, certify: (key: string) => Cert): Parcel {
  const { privateKey } = generateEd25519();
  const pub = b64url(rawPublic(createPublicKey(privateKey)));
  return { v: 1, ...parcel, key: { pub, pkcs8: exportPrivate(privateKey) }, cert: certify(pub) };
}

/** Writes a parcel down. */
export function writeParcel(dir: string, parcel: Parameters<typeof makeParcel>[0], certify: (key: string) => Cert): Parcel {
  const whole = makeParcel(parcel, certify);
  save(dir, whole);
  return whole;
}

function save(dir: string, parcel: Parcel): void { writeAtomic(fileOf(dir, parcel.leave), `${JSON.stringify(parcel)}\n`); }

/** Nobody is told about this leave from here any more. */
export function dropParcel(dir: string, leave: Parting): void { rmSync(fileOf(dir, leave), { force: true }); }

/** The parcel of this leave as it is now (it may have been taken back, or another Autark here told somebody). */
export const parcelNow = (dir: string, leave: Parting): Parcel | undefined => read(fileOf(dir, leave));

/** The parcels on their way; one that is over goes. A file that cannot be read is left alone. */
export function readParcels(dir: string, now: number): Parcel[] {
  if (!existsSync(dir)) return [];
  const parcels: Parcel[] = [];
  for (const name of readdirSync(dir).filter((entry) => FILE.test(entry)).sort()) {
    const parcel = read(path.join(dir, name));
    if (!parcel) continue;
    if (parcel.to.length && now - parcel.made < PARCEL_MS) parcels.push(parcel); else dropParcel(dir, parcel.leave);
  }
  return parcels;
}

/** A rejoin commits in one company while a different runtime can be carrying its old leave. Inspect
 * only the pending withdrawal at delivery, including the first company outside the companies folder.
 * An ordinary load doesn't block delivery; an unreadable database delays a leave, never a goodbye. */
export function deliverable(dir: string, parcel: Parcel, companies?: AppInfo['companies']): boolean {
  if (isGone(parcel.leave)) return true;
  try {
    if (companies) {
      const folders = [companies.first, ...readdirSync(companies.dir).filter(isCompanyId).map((id) => path.join(companies.dir, id))];
      for (const folder of folders) {
        const file = path.join(folder, 'workforce.db');
        if (!existsSync(file)) continue;
        using lease = companyOwnership(folder, 'shared'); void lease;
        using db = new DatabaseSync(file, { readOnly: true, timeout: 50 });
        if (pendingWithdrawals(folder, db, parcel.cert.company).has(parcel.cert.company) && !newerLeaves(db).includes(parcelName(parcel.leave))) return false;
      }
    }
    const file = fileOf(dir, parcel.leave);
    return existsSync(file) && !existsSync(file + '.withdrawn');
  } catch { return false; }
}

/** The leaves still to reach the phone with `key`, each with the public key of its company. A phone uses one device key for the
 *  companies that came to it along with another, and the meeting server knows a key once: the link of one of them says the
 *  others' (devices/rendezvous/phone.ts). */
export const parcelsFor = (dir: string, key: string, now: number, companies?: AppInfo['companies']): Array<Leave & { company: string }> =>
  readParcels(dir, now).filter((parcel) => parcel.to.some((target) => target.kind === 'phone' && target.key === key))
    .flatMap((parcel) => (isGone(parcel.leave) || !deliverable(dir, parcel, companies) ? [] : [{ ...parcel.leave, company: parcel.cert.company }]));

/** The phone with `key` has the leave it names that way: it is told no more. */
export function phoneHeard(dir: string, key: string, said: { user?: unknown; at?: unknown; by?: unknown }, now: number): void {
  for (const parcel of readParcels(dir, now)) {
    if (!isGone(parcel.leave) && parcel.leave.user === said.user && parcel.leave.at === said.at && parcel.leave.by === said.by) heardBy(dir, parcel.leave, key);
  }
}

/** The device with `key` has it: it is told no more (with the first `any`, none of these). Those still to be told. */
export function heardBy(dir: string, leave: Parting, key: string): ParcelTarget[] {
  const parcel = parcelNow(dir, leave);
  if (!parcel) return [];
  const heard = parcel.to.find((target) => target.key === key);
  const to = parcel.to.filter((target) => target.key !== key && !(heard?.any && target.any));
  if (to.length) save(dir, { ...parcel, to, told: [...new Set([...parcel.told, key])] }); else dropParcel(dir, leave);
  return to;
}
