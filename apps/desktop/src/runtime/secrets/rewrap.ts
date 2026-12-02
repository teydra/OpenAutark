// task_8jj4eycy (Konrad 30.11.2026): the blobs besides the vault's secrets that Linux may have sealed with Chromium's fixed key
// (safeStorage prefix 'v10': no keyring) are sealed anew with the keyring's key at the next start that has one – the same rule
// as the vault's (secrets/service.ts staleCipher, task_e0x770nd). Such blobs come from installs up to 0.3.21 or from
// --password-store=basic; since 0.3.22 nothing is stored without a keyring (the repair page blocks the start).
// Owns: the four kinds – the device key (kv device/identity), this PC's web-push key (kv pwa/vapid), the web-push keys held from
// my other PCs (kv sync.roster/keys) and the shared browser states (<data>/share/browser-<agent>[.in].bin) – and one log line
// per kind with a count. Never: a value in a log; a deleted or replaced blob unless the new bytes are current (not v10) and
// read back to the same value; a decision about the keyring itself – the host refuses encrypt and decrypt without a real
// keyring (main/host-services.ts storageProblem), so without one every blob here stays as it is.

import { readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Clock, Logger } from '../contracts.ts';
import type { Db } from '../db/database.ts';
import type { Host } from '../host.ts';
import { KvRepo } from '../store/kv.ts';
import { fixedKeyCipher } from './service.ts';

export interface BlobRewrapDeps {
  db: Db;
  host: Pick<Host, 'encrypt' | 'decrypt'>;
  clock: Clock;
  log?: Logger;
  dataDir: string;
}

/** How many blobs of one kind were sealed anew and how many stale ones stayed as they were. */
interface Tally { done: number; kept: number }

/** The blob's value sealed anew; undefined (keep the old bytes) unless the new bytes are not v10 and read back to the same value. */
export async function sealAnew(host: BlobRewrapDeps['host'], old: Uint8Array): Promise<Uint8Array | undefined> {
  try {
    const plain = await host.decrypt(old);
    const cipher = await host.encrypt(plain);
    if (fixedKeyCipher(cipher) || await host.decrypt(cipher) !== plain) return undefined;
    return cipher;
  } catch { return undefined; }
}

const bytes = (base64: string) => Buffer.from(base64, 'base64');
const stale = (base64: string) => fixedKeyCipher(bytes(base64));

/** A base64 cipher (kv) sealed anew; undefined: not stale here, or kept. */
async function sealedText(host: BlobRewrapDeps['host'], base64: string, tally: Tally): Promise<string | undefined> {
  if (!stale(base64)) return undefined;
  const cipher = await sealAnew(host, bytes(base64));
  if (cipher) return Buffer.from(cipher).toString('base64');
  tally.kept++;
  return undefined;
}

/** One record of kv holding `privateCipher`: the device key (device/identity) and this PC's web-push key (pwa/vapid). */
async function rewrapPrivate(deps: BlobRewrapDeps, ns: string, key: string): Promise<Tally> {
  const tally: Tally = { done: 0, kept: 0 };
  const kv = new KvRepo(deps.db);
  const before = kv.get<{ privateCipher?: unknown }>(ns, key);
  if (typeof before?.privateCipher !== 'string') return tally;
  const fresh = await sealedText(deps.host, before.privateCipher, tally);
  if (!fresh) return tally;
  const now = kv.get<{ privateCipher?: unknown }>(ns, key); // compare-and-set: only the bytes that were read are replaced
  if (now?.privateCipher !== before.privateCipher) { tally.kept++; return tally; }
  kv.set(ns, key, { ...now, privateCipher: fresh }, deps.clock.now());
  tally.done++;
  return tally;
}

/** The web-push keys held from my other PCs: each entry on its own, the list written once. */
async function rewrapHeldKeys(deps: BlobRewrapDeps): Promise<Tally> {
  const tally: Tally = { done: 0, kept: 0 };
  const kv = new KvRepo(deps.db);
  const read = () => kv.get<Array<{ pub: string; cipher: string }>>('sync.roster', 'keys');
  const fresh = new Map<string, { old: string; cipher: string }>();
  for (const entry of read() ?? []) {
    if (typeof entry?.cipher !== 'string') continue;
    const cipher = await sealedText(deps.host, entry.cipher, tally);
    if (cipher) fresh.set(entry.pub, { old: entry.cipher, cipher });
  }
  if (!fresh.size) return tally;
  const now = read() ?? []; // compare-and-set per entry
  let changed = false;
  const next = now.map((entry) => {
    const replacement = fresh.get(entry.pub);
    if (!replacement || replacement.old !== entry.cipher) return entry;
    changed = true;
    tally.done++;
    return { ...entry, cipher: replacement.cipher };
  });
  tally.kept += fresh.size - tally.done;
  if (changed) kv.set('sync.roster', 'keys', next, deps.clock.now());
  return tally;
}

const BROWSER_STATE = /^browser-[A-Za-z0-9_-]{1,64}(?:\.in)?\.bin$/;

/** <data>/share/browser-*.bin: the new bytes go to a side file, are read back from it, and replace the old file only if that is still as it was read. */
async function rewrapBrowserStates(deps: BlobRewrapDeps): Promise<Tally> {
  const tally: Tally = { done: 0, kept: 0 };
  const dir = path.join(deps.dataDir, 'share');
  let names: string[];
  try { names = (await readdir(dir)).filter((name) => BROWSER_STATE.test(name)); } catch { return tally; }
  for (const name of names) {
    const file = path.join(dir, name);
    const side = `${file}.v11.tmp`;
    try {
      const old = await readFile(file);
      if (!fixedKeyCipher(old)) continue;
      const cipher = await sealAnew(deps.host, old);
      if (!cipher) { tally.kept++; continue; }
      await writeFile(side, cipher, { mode: 0o600 });
      const written = await readFile(side); // sealAnew read these bytes back to the same value; the file must hold exactly them
      if (Buffer.compare(written, cipher) !== 0 || Buffer.compare(await readFile(file), old) !== 0) { tally.kept++; continue; }
      await rename(side, file);
      tally.done++;
    } catch { tally.kept++; }
    finally { await rm(side, { force: true }).catch(() => undefined); }
  }
  return tally;
}

/** Called once at startup on a Linux desktop (compose/services.ts), after the vault; never throws. */
export async function rewrapFixedKeyBlobs(deps: BlobRewrapDeps): Promise<void> {
  const kinds: Array<[string, () => Promise<Tally>]> = [
    ['device key', () => rewrapPrivate(deps, 'device', 'identity')],
    ['web-push key', () => rewrapPrivate(deps, 'pwa', 'vapid')],
    ['held web-push keys', () => rewrapHeldKeys(deps)],
    ['shared browser states', () => rewrapBrowserStates(deps)],
  ];
  for (const [kind, run] of kinds) {
    let tally: Tally;
    try { tally = await run(); } catch { tally = { done: 0, kept: 1 }; }
    if (tally.kept) deps.log?.warn(`${kind}: some re-encrypted with the system keyring, the rest kept as they are`, { count: tally.done, kept: tally.kept }); // never a value
    else if (tally.done) deps.log?.info(`${kind} re-encrypted with the system keyring`, { count: tally.done });
  }
}
