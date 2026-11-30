// What the iPhone web app keeps of its company (identity-sync §3.4 step 4, P5 30.11.2026): the grant a device of the company
// hands it on Accept (sealed under the pairing's session key, pair.ts) or the answer to {t:'enrol'} that a phone paired
// before gets at its first channel (connection.ts) – both checked the way a PC checks a grant (runtime/remote/grant.ts):
// the certificate is for this phone's key and signed by the company key handed over, the row about this phone is signed by
// the device that answered and names the same numbers, and the company's private key signs for its public half. Kept: the
// company key's public half, the company's name and Company ID, the private half as a non-extractable WebCrypto key (owner:
// every device holds it; nothing on the phone signs with it yet), the certificate, the row – the phone's hello carries it,
// so a device that has not heard of the phone yet takes it (runtime/company/trust.ts) – and its numbers. The company's PCs
// in the devices list become the pins, the device that answered first.
// Owns: these checks and the membership's shape. Never: storage (store.ts), the network, or a grant for another key.

import type { PhonePc } from '../../shared/api/methods-phone.ts';
import { fromB64std, fromB64url, utf8 } from '../../shared/bytes.ts';
import { certOk, companyIdOf, rowOk, type Cert, type SignedRow } from '../../shared/company/index.ts';
import { fingerprint, sign, verify, type Key } from '../../shared/link/index.ts';
import { plainLabel } from '../../shared/text/device-label.ts';

/** This phone's place in its company. */
export interface Membership {
  /** The company key (raw Ed25519 public key, base64url), the company's name and its Company ID. */
  pub: string;
  name: string;
  companyId: string;
  /** The company key's private half, non-extractable (IndexedDB keeps the CryptoKey, script never sees its bytes). */
  privateKey: Key;
  cert: Cert;
  row: SignedRow;
  me: { user: number; device: number };
}

export interface Taken { company: Membership; pcs: PhonePc[] }

/** Pins the page keeps at most (store.ts keeps as many). */
export const MAX_PCS = 16;
const KEY = /^[A-Za-z0-9_-]{43}$/;

const fail = (why: string) => new Error(`The company's answer does not hold: ${why}.`);

/** The company's private key (pkcs8, base64 as runtime/company/keys.ts hands it over) when it signs for `pub`. */
async function companyKey(pkcs8: unknown, pub: string): Promise<Key | undefined> {
  if (typeof pkcs8 !== 'string' || pkcs8.length > 200) return undefined;
  try {
    const der = fromB64std(pkcs8.replace(/-/g, '+').replace(/_/g, '/'));
    const key = await crypto.subtle.importKey('pkcs8', der, { name: 'Ed25519' }, false, ['sign']);
    const probe = utf8('wf-company-key-probe');
    return (await verify(fromB64url(pub), probe, await sign(key, probe))) ? key : undefined;
  } catch {
    return undefined;
  }
}

/** The PCs of the devices list that no removal names, `first` (the device that answered) first, at most MAX_PCS. */
async function pcsOf(devices: unknown, removed: unknown, first: string): Promise<PhonePc[]> {
  const gone = new Set((Array.isArray(removed) ? removed : []).map((entry) => (entry as { key?: unknown } | null)?.key));
  const out: PhonePc[] = [];
  for (const value of (Array.isArray(devices) ? devices : []).slice(0, 10_000)) {
    const device = value as { kind?: unknown; key?: unknown; ref?: unknown; name?: unknown; addresses?: unknown } | null;
    if (device?.kind !== 'pc' || typeof device.key !== 'string' || !KEY.test(device.key) || gone.has(device.key) || typeof device.ref !== 'string') continue;
    const addresses = Array.isArray(device.addresses) ? device.addresses.filter((item): item is string => typeof item === 'string' && /^https?:\/\//.test(item)).slice(0, 8) : [];
    out.push({ deviceId: device.ref, name: plainLabel(device.name) || 'Device', fingerprint: await fingerprint(fromB64url(device.key)), publicKey: device.key, ...(addresses.length ? { addresses } : {}) });
  }
  out.sort((a, b) => Number(b.publicKey === first) - Number(a.publicKey === first));
  return out.slice(0, MAX_PCS);
}

/**
 * What the phone keeps of a grant or an enrolled answer: `mine` – this phone's key (base64url) and its device id there,
 * `by` – the key of the device that answered. Throws a sentence when it does not hold.
 */
export async function takeGrant(value: unknown, mine: { pub: string; id: string }, by: string): Promise<Taken> {
  const grant = (value ?? {}) as {
    company?: { key?: { pub?: unknown; pkcs8?: unknown }; name?: unknown }; cert?: unknown; row?: unknown;
    me?: { user?: unknown; device?: unknown }; devices?: unknown; removed?: unknown;
  };
  const pub = typeof grant.company?.key?.pub === 'string' && KEY.test(grant.company.key.pub) ? grant.company.key.pub : '';
  const cert = await certOk(grant.cert, mine.pub);
  if (!pub || !cert || cert.company !== pub) throw fail('the certificate is not for this phone');
  const row = await rowOk(grant.row);
  if (!row || row.by !== by || row.device.key !== mine.pub || row.device.ref !== mine.id) throw fail('the device row is not signed by the device that accepted');
  const me = { user: Number(grant.me?.user), device: Number(grant.me?.device) };
  if (cert.user !== me.user || cert.device !== me.device || row.device.n !== me.device || row.device.user !== me.user) throw fail('the numbers differ');
  const privateKey = await companyKey(grant.company?.key?.pkcs8, pub);
  if (!privateKey) throw fail('the company key does not open');
  const pcs = await pcsOf(grant.devices, grant.removed, by);
  if (pcs[0]?.publicKey !== by) throw fail('the device that accepted is not in its own list');
  return { company: { pub, name: plainLabel(grant.company?.name, 80), companyId: await companyIdOf(pub), privateKey, cert, row, me }, pcs };
}
