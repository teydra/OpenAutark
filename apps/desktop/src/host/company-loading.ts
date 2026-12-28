// A company added from another PC is a folder before it can be opened. Main and the runtime read the same answer:
// the tap's mark, the company's own key and the last page saved by devices/sync/pull.ts. An old mark cannot hide a
// company that is through already. Unmarked folders do not open a database.
// Owns: this one read and the mark. Never: makes a folder, changes a company's database, or removes a company's data.

import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { LOCAL_PROFILE_FILE, REMOVED_FILE } from '../shared/model/companies.ts';
import { interrupted, setUpBefore, unprepared, type Interrupted } from './follow-legacy.ts';
import { companyOwnership } from './company-ownership.ts';
import { decideStop, openStop, stopDecided } from './stop-mark.ts';

export const FOLLOW_FILE = '.follow.json';
export interface FollowMark { key: string; from: string; person?: string; agent?: string; retired?: true; pressed?: number; asked?: string; holder?: string; operation?: string; device?: string; recover?: true; unanswered?: true; stop?: { pid: number; nonce: string } }
/** Older marks predate the device field. Keep that uncertainty even across a retry that fails before asking. */
export const mayHavePlace = (mark: FollowMark): boolean => !mark.operation || !!mark.unanswered || !!mark.device || !!mark.holder;
export type Loading = 'asking' | 'filling' | 'busy';

function alive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (error) { return (error as NodeJS.ErrnoException).code === 'EPERM'; }
}

/** 'held': there is one, and it cannot be read now (another program has the file). 'broken': one that a write in an older
 *  version left cut off, in a folder made for an add; it names no company. */
export function readMark(dir: string): FollowMark | 'held' | 'broken' | undefined {
  let text: string;
  try { text = readFileSync(path.join(dir, FOLLOW_FILE), 'utf8'); }
  catch (error) { return (error as NodeJS.ErrnoException).code === 'ENOENT' ? undefined : 'held'; }
  try {
    const mark = JSON.parse(text) as Partial<FollowMark> | null;
    // A named peer without its issuing folder still pins an unanswered request. No company can retry it by guessing.
    const orphan = mark?.from === undefined && typeof mark?.asked === 'string' && !!mark.asked;
    if (typeof mark?.key !== 'string' || (!orphan && typeof mark.from !== 'string')) return madeForJoin(dir) ? 'broken' : undefined;
    return {
      key: mark.key, from: mark.from ?? '',
      ...(typeof mark.person === 'string' ? { person: mark.person } : {}),
      ...(typeof mark.agent === 'string' ? { agent: mark.agent } : {}),
      ...(mark.retired === true ? { retired: true as const } : {}),
      ...(mark.stop && typeof mark.stop.nonce === 'string' && alive(mark.stop.pid) ? { stop: mark.stop } : {}),
      ...(typeof mark.pressed === 'number' && Number.isFinite(mark.pressed) ? { pressed: mark.pressed } : {}),
      ...(typeof mark.asked === 'string' ? { asked: mark.asked } : {}),
      ...(typeof mark.holder === 'string' ? { holder: mark.holder } : {}),
      ...(typeof mark.operation === 'string' ? { operation: mark.operation } : {}),
      ...(mark.recover === true ? { recover: true as const } : {}),
      ...(mark.unanswered === true ? { unanswered: true as const } : {}),
      ...(typeof mark.device === 'string' ? { device: mark.device } : {}),
    };
  } catch { return madeForJoin(dir) ? 'broken' : undefined; }
}

/** A binding that cannot be read hides nothing: the folder counts as made to join. */
function madeForJoin(dir: string): boolean {
  try { return (JSON.parse(readFileSync(path.join(dir, LOCAL_PROFILE_FILE), 'utf8')) as { start?: unknown } | null)?.start === 'join'; }
  catch (error) { return (error as NodeJS.ErrnoException).code !== 'ENOENT'; }
}

export function followMarkAt(dir: string): FollowMark | undefined {
  const mark = readMark(dir);
  return typeof mark === 'object' ? mark : undefined;
}

export function dropMark(dir: string): boolean {
  try { unlinkSync(path.join(dir, FOLLOW_FILE)); return true; } catch (error) { return (error as NodeJS.ErrnoException).code === 'ENOENT'; }
}

function stage(dir: string, mark: FollowMark): Loading | undefined {
  const file = path.join(dir, 'workforce.db');
  if (!existsSync(file)) return 'asking';
  using lease = companyOwnership(dir, 'shared'); void lease;
  using db = new DatabaseSync(file, { readOnly: true, timeout: 100 });
  db.exec('BEGIN');
  return stageOf(dir, db, mark);
}

export function unfinishedJoin(dir: string): Interrupted | undefined {
  const mark = followMarkAt(dir);
  if (!mark || !existsSync(path.join(dir, 'workforce.db'))) return;
  using lease = companyOwnership(dir, 'shared'); void lease;
  using db = new DatabaseSync(path.join(dir, 'workforce.db'), { readOnly: true, timeout: 100 });
  db.exec('BEGIN');
  return interrupted(dir, db, mark);
}

/** A broken mark names no company, the folder's own database may. One that was set up or joined by hand since opens as
 *  before; one nothing ever came to never counts as a company. It was cut off at its first write, before any PC was asked. */
function brokenStage(dir: string): Loading | undefined {
  const file = path.join(dir, 'workforce.db');
  if (!existsSync(file)) return 'asking';
  using lease = companyOwnership(dir, 'shared'); void lease;
  using db = new DatabaseSync(file, { readOnly: true, timeout: 100 });
  db.exec('BEGIN');
  if (unprepared(db)) return 'asking';
  const row = db.prepare("SELECT value FROM kv WHERE ns = 'company' AND key = 'key'").get();
  const key = row && (JSON.parse(String(row.value)) as { pub?: unknown } | null)?.pub;
  if (typeof key !== 'string' || !key) return setUpBefore(dir, db) ? undefined : 'asking';
  return db.prepare("SELECT 1 FROM kv WHERE ns = 'company' AND key = 'loading'").get() ? stageOf(dir, db, { key, from: '' }) : undefined;
}

function stageOf(dir: string, db: DatabaseSync, mark: FollowMark, waitForSetup = true): Loading | undefined {
  if (unprepared(db)) return 'asking'; // the next tap uses this folder again, and its start prepares the database
  const row = db.prepare("SELECT value FROM kv WHERE ns = 'company' AND key = 'key'").get();
  const pub = row && (JSON.parse(String(row.value)) as { pub?: unknown } | null)?.pub;
  if (!pub) return 'asking';
  if (!mark.holder && pub !== mark.key) return undefined; // an older leftover in another company's folder
  if (db.prepare("SELECT 1 FROM kv WHERE ns = 'company' AND key = 'removed-here'").get()) return undefined;
  // Keep the tap for startup to resume setup. Stop must still respect an already committed last page.
  if (waitForSetup && pub === mark.key && db.prepare("SELECT value FROM kv WHERE ns = 'company' AND key IN ('joining', 'join-setup')")
    .all().some(({ value }) => JSON.parse(String(value))?.company === pub)) return 'filling';
  const legacy = interrupted(dir, db, mark);
  if (legacy) return legacy.onboard ? 'filling' : 'asking';
  // Mirror devices/sync/home.ts linkOf. Pull may have committed the position but not notified us before exit.
  // An older mark names no holder: any completed first pull shows that this company was already open.
  const rounds = db.prepare("SELECT value FROM kv WHERE ns = 'company' AND key = 'loading-rounds'").get();
  const done = db.prepare(`SELECT p.key, p.value, d.kind, d.self, d.status, d.revoked_at, d.allow
    FROM kv p LEFT JOIN devices d ON d.id = p.key WHERE p.ns = 'sync.pos'`).all();
  for (const { key, value, kind, self, status, revoked_at, allow } of done) {
    if (mark.holder && mark.holder !== key) {
      if (kind !== 'pc' || self || revoked_at != null || status === 'revoked' || status === 'pairing') continue;
      const link = JSON.parse(String(allow || '{}')) as { personId?: string; joinedAs?: string };
      if (link.personId || link.joinedAs === 'employee' || link.joinedAs === 'colleague') continue;
    }
    const position = JSON.parse(String(value)) as { first?: boolean; retry?: unknown[]; partial?: boolean; scan?: unknown } | null;
    if (position?.first === false && !position.partial && !position.scan && (!position.retry?.length || Number(rounds?.value) >= 3)) return undefined;
  }
  return 'filling';
}

/** undefined: no load, or through (also after a restart just after saving the last page). */
export function loadingOf(dir: string): Loading | undefined {
  const mark = readMark(dir);
  if (!mark) return undefined;
  if (mark === 'held' || (typeof mark === 'object' && mark.stop) || existsSync(path.join(dir, REMOVED_FILE))) return 'busy';
  try {
    const loading = mark === 'broken' ? brokenStage(dir) : stage(dir, mark);
    if (!loading) {
      const now = readMark(dir);
      const same = now === mark || (typeof now === 'object' && typeof mark === 'object' && !now.stop && now.operation === mark.operation);
      if (now && !same) return 'busy';
      if (now) dropMark(dir);
    }
    return loading;
  } catch { return 'busy'; }
}

/** A recovered folder already had a key before this tap. Its grant must have committed under this exact operation. */
function matchesLoad(db: DatabaseSync, mark: FollowMark): boolean {
  if (!mark.holder || !mark.operation) return false;
  const row = db.prepare("SELECT value FROM kv WHERE ns = 'company' AND key = 'loading'").get();
  const company = db.prepare("SELECT value FROM kv WHERE ns = 'company' AND key = 'key'").get();
  return JSON.parse(String(row?.value ?? 'null')) === mark.operation && JSON.parse(String(company?.value ?? 'null'))?.pub === mark.key;
}

/** For the Stop button only. claimStop checks again under the writer. */
export function committedLoad(dir: string, mark: FollowMark): boolean {
  try {
    using lease = companyOwnership(dir, 'shared'); void lease;
    using db = new DatabaseSync(path.join(dir, 'workforce.db'), { readOnly: true, timeout: 100 });
    db.exec('BEGIN');
    return matchesLoad(db, mark);
  } catch { return false; }
}

/** A claim is local to this exact add, never just the company or folder. Holding the target's SQLite writer
 * until publication orders it against a position commit, even if the tap came from another runtime. A later
 * last page cannot start work or release the mark until rollback. A dead requester leaves no live claim. */
export function claimStop(dir: string, key: string, operation: string, write: (mark: FollowMark) => void, replace?: string): 'paused' | { nonce: string; release(): void } | undefined {
  if (!/^[0-9a-f]{32}$/.test(operation)) return;
  const claim = (db?: DatabaseSync) => {
    const mark = followMarkAt(dir);
    if (!mark || mark.operation !== operation || mark.key !== key || mark.stop || existsSync(path.join(dir, REMOVED_FILE))) return;
    const binding = path.join(dir, LOCAL_PROFILE_FILE);
    if (!existsSync(binding) || JSON.parse(readFileSync(binding, 'utf8'))?.start !== 'join') return;
    let filling = false;
    if (db) {
      const stage = stageOf(dir, db, mark, false);
      filling = stage === 'filling';
      if (filling) {
        // This is the initial join that wrote the mark, not a pre-existing company with a stale file.
        if (!matchesLoad(db, mark)) return;
      } else if (stage !== 'asking' || setUpBefore(dir, db) ||
          db.prepare("SELECT 1 FROM kv WHERE ns = 'sync.pos' OR (ns = 'company' AND key IN ('key', 'rows', 'removed-here', 'joining', 'loading'))").get() ||
          db.prepare('SELECT 1 FROM devices WHERE self = 0 OR paired_at IS NOT NULL').get()) return;
      // No company here yet, so no signed goodbye. The other PC may already have registered us.
      // Retire this operation under the same writer as applyGrant; only a fresh tap can use the place.
      if (replace && (stage !== 'asking' || !mark.person || mark.person !== replace)) return;
      if (stage === 'asking' && mayHavePlace(mark) && !replace) {
        delete mark.operation;
        if (mark.person) delete mark.pressed;
        write(mark);
        return 'paused' as const;
      }
    } else if (existsSync(path.join(dir, 'settings.json')) || mayHavePlace(mark)) return;
    const nonce = operation + randomBytes(16).toString('hex');
    // One that was filling has joined: its company first puts its goodbye into the claim (stop-mark.ts).
    const { cancel } = openStop(dir, nonce, filling);
    try { write({ ...mark, stop: { nonce, pid: process.pid } }); } catch (error) { cancel(); throw error; }
    return { nonce, release: () => {
      cancel();
      if (ownsStop(dir, nonce) && !existsSync(path.join(dir, REMOVED_FILE))) write(mark);
    } };
  };
  const file = path.join(dir, 'workforce.db');
  if (!existsSync(file)) return claim();
  using lease = companyOwnership(dir, 'shared'); void lease;
  using db = new DatabaseSync(file, { timeout: 100 });
  db.exec('BEGIN IMMEDIATE');
  try { return claim(unprepared(db) ? undefined : db); } finally { db.exec('ROLLBACK'); }
}

/** The host may have read the claim just before its caller timed out. Linking the prepared mark and
 * cancelling it by unlinking the source have one winner; rollback never races an unconditional write.
 * The company, its app and the one that asked may each call it: once decided, it stays true for this claim. */
export function commitStop(dir: string, nonce: unknown): boolean {
  if (typeof nonce !== 'string' || !/^[0-9a-f]{64}$/.test(nonce)) return false;
  return stopDecided(dir, nonce) || (ownsStop(dir, nonce) && decideStop(dir, nonce));
}

export function ownsStop(dir: string, nonce: unknown): boolean {
  const mark = followMarkAt(dir);
  return typeof nonce === 'string' && !!mark?.operation && nonce.startsWith(mark.operation) && mark.stop?.nonce === nonce;
}
