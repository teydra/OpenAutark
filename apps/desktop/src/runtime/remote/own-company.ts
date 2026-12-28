// A company that lives only on a phone (`runtime-cli --attended --own`, 2.1.101, 23.12.2026): the Android app starts this
// runtime on the phone itself, and no PC ever held the company. Three things a PC's first run does by hand happen here:
// - The company exists before its first-run cards are through. Its key is made once the company is set up (devices/connect.ts
//   isSetUp), and without the key no phone can be linked – but the cards are read on that phone. So the mark is set at the
//   start and the cards stand at "AI", as after "Set up team again". The meeting a company starts with is made there too.
// - The phone whose app runs this is the owner's: it is linked with no code and no Accept, because its line comes over the
//   runtime's own stdin, which only that app holds (attended.ts).
// - Only this phone can dial the listener, so the app has to hear its port, at the start and whenever it changes.
// A folder is known as such a company by a mark of its own ('making', then 'made'), not by its Company ID: the person can
// give the company a new one. A crash on the way leaves 'making', and the next start does the same steps again.
// Owns: that mark, those steps, the phone's line and what is answered to it. Never: links a phone itself (remote/service.ts),
// logs a grant – it holds the company's private key –, or touches a folder that belongs to another company.

import { existsSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { companyOwnership } from '../../host/company-ownership.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { markNewCompany } from '../company/keys.ts';
import { createCompanyRoom } from '../chat/company-room.ts';
import type { RuntimeServices } from '../contracts.ts';
import { markSetUp } from '../devices/connect.ts';
import { b64url, fromB64url } from '../devices/keys.ts';
import { parseJoiner, type JoinerInfo } from '../devices/pair-proof.ts';
import type { PeerServer } from '../http/peer-server.ts';
import { DB_FILE } from '../portability/backup.ts';
import { KvRepo } from '../store/kv.ts';
import type { RemoteService } from './service.ts';

const OWN = { ns: 'company.state', key: 'own' } as const;
type Stage = 'making' | 'made';

const ELSEWHERE = 'This folder belongs to a company that was not made with --own. Start it without --own, or use another --data folder.';
const NO_LINK = 'This company could not link the phone.';

/** Making the key takes milliseconds; a phone under load gets this long before the start counts as failed. */
const KEY_WAIT_MS = 15_000;
const KEY_LOOK_MS = 25;

type One = (sql: string) => unknown;

/** Holds a company already – its key, or a device of it beside this one, a removed one too – and was not made here. */
function elsewhere(one: One): boolean {
  if (one(`SELECT 1 FROM kv WHERE ns = '${OWN.ns}' AND key = '${OWN.key}'`)) return false;
  return Boolean(one("SELECT 1 FROM kv WHERE ns = 'company' AND key = 'key'") ?? one('SELECT 1 FROM devices WHERE self = 0 LIMIT 1'));
}

/**
 * Looks before the start whether `--own` may open this folder, and throws the reason if not. Read-only and first, because
 * the start itself gives a company of its own a Manager, which would then travel to the other company's devices.
 */
export function checkOwnFolder(dataDir: string): void {
  const file = path.join(dataDir, DB_FILE);
  if (!existsSync(file)) return;
  let taken = false;
  try {
    using lease = companyOwnership(dataDir, 'shared'); void lease;
    using db = new DatabaseSync(file, { readOnly: true, timeout: 1000 });
    taken = elsewhere((sql) => db.prepare(sql).get());
  } catch { /* a database that cannot be read now is the start's to repair or to refuse; startOwn asks again */ }
  if (taken) throw new Error(ELSEWHERE);
}

/** Only on the private pipe of a new, attended phone company. Never read names from a command line. */
export function readFounder(line: unknown): { name: string; company: string } {
  if (typeof line === 'string') {
    try {
      const row = JSON.parse(line) as Record<string, unknown>;
      const valid = (value: unknown): value is string => typeof value === 'string' && !!value.trim() && value.length <= 80;
      if (valid(row.name) && valid(row.company)) return { name: row.name.trim(), company: row.company.trim() };
    } catch { /* do not quote the line */ }
  }
  throw new Error('The phone did not name the user and company.');
}

export interface OwnStart {
  founder?: ReturnType<typeof readFounder>;
  s: Pick<RuntimeServices, 'settings' | 'db' | 'clock' | 'chats'>;
  remote: Pick<RemoteService, 'ids' | 'keyReady'>;
  waitMs?: number;
}

/** Makes this folder's company, or finds the one made before; null while its Company ID awaits reservation. */
export async function startOwn({ s, remote, founder, waitMs = KEY_WAIT_MS }: OwnStart): Promise<string | null> {
  if (elsewhere((sql) => s.db.get(sql))) throw new Error(ELSEWHERE);
  const kv = new KvRepo(s.db);
  const mark = (stage: Stage) => kv.set(OWN.ns, OWN.key, stage, s.clock.now());
  const making = kv.get<Stage>(OWN.ns, OWN.key) !== 'made';
  if (making) {
    markNewCompany(s.db);
    mark('making');
    if (founder) s.settings.update({ profile: founder });
    createCompanyRoom(s); // here, because the end of the first run makes it only for a company without this mark; not twice
    markSetUp(s);
    // Awake only while agents work: "awake all day on mains" is a PC's default (cli.ts). Once only, so a person's later choice
    // stands. This change is also what the company hears (settings.updated) and makes its key at.
    s.settings.update({
      preferences: { keepPcAwake: false },
      ...(s.settings.get().onboarding.step === 'tour' ? { onboarding: { completed: false, step: 'ai' as const } } : {}),
    });
  }
  const companyId = await ownKey(kv, remote, waitMs);
  if (making) mark('made');
  return companyId;
}

/** The key is made beside the start and says nothing when it is there, so this looks until it is, for a bounded time. */
async function ownKey(kv: KvRepo, remote: OwnStart['remote'], waitMs: number): Promise<string | null> {
  for (const until = Date.now() + waitMs; ;) {
    const stored = kv.has('company', 'key'); // before the ask: a row that comes during it is not one that failed to open
    const ready = await remote.keyReady();
    const { companyId } = remote.ids();
    if (ready) return companyId ?? null; // a local phone links by the private pipe, even offline
    if (stored && !ready) throw new Error('The company in this folder cannot be opened with this key.');
    if (Date.now() >= until) throw new Error('The company key was not made in time.');
    await new Promise((resolve) => { setTimeout(resolve, KEY_LOOK_MS); });
  }
}

/** The phone as its line names it. `mark`: what the phone knows itself by, so a reinstalled app stays one entry. */
export interface OwnPhone { info: JoinerInfo; mark?: string }
const MARK_MAX = 200;

/** Reads `{"phone":{id, name, pub, mark?}}` as strictly as a pairing request; undefined for anything that is no phone. */
export function parseOwnPhone(value: unknown): OwnPhone | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const info = parseJoiner({ ...value, kind: 'phone', addresses: [] });
  if (!info) return undefined;
  const mark = (value as { mark?: unknown }).mark;
  return {
    info: { ...info, pub: b64url(fromB64url(info.pub)) }, // one spelling per key: the devices list compares the text
    ...(typeof mark === 'string' && mark.trim() && mark.length <= MARK_MAX ? { mark: mark.trim() } : {}),
  };
}

/** What `linkPhone` answers the phone with: it holds the company key, so it goes to the app and nowhere else. */
export type OwnGrant = { grant: object } | { grant: null; why: string };

/** Links the phone this runtime lives in as its owner's; the same key gets the same place again. Never throws. */
export async function linkOwnPhone(remote: Pick<RemoteService, 'linkPhone'>, value: unknown, log: (text: string) => void): Promise<OwnGrant> {
  const phone = parseOwnPhone(value);
  if (!phone) return { grant: null, why: 'The app named no valid phone.' };
  try {
    const grant: object | undefined = await remote.linkPhone(phone.info, undefined, { here: true, ...(phone.mark ? { mark: phone.mark } : {}) });
    return grant ? { grant } : { grant: null, why: NO_LINK };
  } catch (error) {
    // Only a refusal's own sentence goes out. Any other error may quote what it was working on, and that is the grant.
    if (error instanceof WorkforceError) return { grant: null, why: error.message };
    log(`[own] the phone was not linked: ${error instanceof Error ? error.name : 'unknown error'}`);
    return { grant: null, why: NO_LINK };
  }
}

/**
 * Says the listener's port now and at each change, null while it is closed; returns the end of it. `fp`: this runtime's own
 * fingerprint, so the app knows which of the company's PCs is the one inside this phone and pins exactly that one.
 */
export function tellPeerPort(peer: Pick<PeerServer, 'state' | 'onChange'>, fp: string, say: (message: { peer: number | null; fp: string }) => void): () => void {
  let said: number | null | undefined;
  const tell = (state: ReturnType<PeerServer['state']>) => {
    const port = state.status === 'open' ? state.port ?? null : null;
    if (port === said) return;
    said = port;
    say({ peer: port, fp });
  };
  const off = peer.onChange(tell);
  tell(peer.state());
  return off;
}
