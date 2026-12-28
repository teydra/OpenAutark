// The CEO PCs' data files (identity-sync P6b §3.6; files/roots.ts): one line per file, 'data:<path>' → {sha, size}
// or a removal. The manifest (kv 'sync.files') describes what this PC holds. Watcher taps, owners' events and
// link-ups share a scanner (files/scan.ts; scans.ts): size and times first, then hash. A link is never followed.
// First discoveries (first-look.ts) start at zero; a real edit or removal gets a version of its own.
// 'sync.file' (servePiece) supplies the bytes. Pull by hash (files/engine.ts) from the sender or another CEO PC
// to a temp file beside the old one; place via files/writer.ts. Security topics (FX1 H5, REVIEW-2 12): only
// hash and send accepted text. Accept a pulled text via security/topics.ts before putting it in place.
// Writes to one path take turns, with a timeout. The newer version wins. A later local save beats a pull or
// removal, and a save during the pull stays and travels back ('kept'). Retry failures, then try at next link-up.
// Owns: the manifest, the scans and the pulls of the root `data`. Never: writes outside the root or through a link.

import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, rmSync } from 'node:fs';
import { lstat, mkdir } from 'node:fs/promises';
import path from 'node:path';
import type { RuntimeServices } from '../../../contracts.ts';
import { WorkforceError } from '../../../../shared/errors.ts';
import { keyedQueue } from '../../../../shared/serial.ts';
import { KvRepo } from '../../../store/kv.ts';
import { indexedBlobs, NoteIds } from '../../../knowledge/memory-blobs.ts';
import { securityTopics, topicOfRel } from '../../../security/topics.ts';
import { entryKey } from '../../../root/layout.ts';
import { DevicesRepo } from '../../repo.ts';
import { Guard, MAX_FILES, ROOTS, look, pieceAsk, putInPlaceSync, readPiece, statIfHere, tempBeside, walk, type Look, type Piece, type Seen } from '../../files/index.ts';
import { allowanceOf } from '../../folders/allowance.ts';
import { blobPiece } from '../blobs.ts';
import { FileNotices, FirstLook, savedAt, stillHere, type Local, type Notice } from '../first-look.ts';
import { replacement } from '../replacement.ts';
import { linkOf } from '../home.ts';
import { Waits, bring } from '../lane.ts';
import { homePiece } from './homes.ts';
import type { Changed, Ctx, Kind, State } from './kind.ts';
import { scanLine } from './scans.ts';
import { SHA256, unref } from '../../basics.ts';

const DATA = ROOTS.data;
const NS = 'sync.files';
const PREFIX = 'data:';
/** The largest piece over the tunnel for a device that names no size: a message does not wait long behind it. */
const FAR_PIECE = 128 * 1024;
/** A write that waits longer for its path is answered as failed and comes again: the lines behind it in its run go on. */
const TURN_MS = 5_000;

/** An owner's watcher tap (RootWatcher.tap when it exists): `name` the data folder entry, `parts` below it.
 * The live tap says whether it saw a rename. A tap without that detail may still name a moved folder. */
export type WatcherTap = (listener: (name: string, parts?: readonly string[], renamed?: boolean) => void) => () => void;
export interface FileOptions {
  tap?: WatcherTap;
  /** The rename that puts a pulled file in place (tests make it refuse; default the writer's). */
  move?: (from: string, to: string) => void;
  /** How long a write waits for the one before it on its path (tests; default TURN_MS). */
  turnMs?: number;
}

const errorText = (error: unknown) => {
  const cause = (error as { cause?: { message?: unknown } })?.cause?.message;
  return `${String((error as Error)?.message ?? error)}${cause ? ` – ${String(cause)}` : ''}`;
};
const relOf = (key: string) => (key.startsWith(PREFIX) ? key.slice(PREFIX.length) : '');

/** The stored files named by one outgoing note. The memory watcher's index may lag the manifest (especially at start) and
 *  has no row for a note without links; then look at just this note, through the same guard as servePiece. A different
 *  version never lends its links to this one: while the note cannot be read as `sha` this throws, and it goes later, with
 *  its cards. Unlike text in memory, a manifest's own sha is not a link. `read`: the bytes this look took from the disk
 *  (in the error's details when they were for nothing), so an answer someone waits for stays within its limit. */
export async function memoryLinks(s: RuntimeServices, key: string, sha: string): Promise<{ ids: string[]; read: number }> {
  const none = { ids: [], read: 0 };
  const rel = relOf(key);
  if (!/^memory\/.+\.md$/i.test(rel) || !DATA.carries(rel)) return none;
  const entry = new KvRepo(s.db).get<Seen>(NS, rel);
  if (!entry || entry.sha !== sha) throw new WorkforceError('unavailable', 'This note changed since it was listed.');
  if (entry.size < 64) return none;
  // Other PCs do not wait for the look through the files (looks.ts): until it comes here, the entry and the index can both
  // stand for an older text, and its cards are not this note's any more.
  const guard = new Guard(DATA.base(s.paths, rel), DATA);
  const file = path.join(guard.root, ...rel.split('/'));
  const info = await guard.ok(rel) ? await lstat(file).catch(() => undefined) : undefined;
  if (!info?.isFile() || info.size !== entry.size) throw new WorkforceError('unavailable', 'This note changed since it was listed.');
  // The index only for the very file the scanner saw. With another time (an entry without a ctime, a file moved away and
  // back) the note itself is read, and only the listed text passes.
  const same = entry.mtime === info.mtimeMs && entry.ctime === info.ctimeMs;
  const indexed = same ? indexedBlobs(s.db, rel.slice('memory/'.length), sha) : undefined;
  if (indexed) return { ids: indexed, read: 0 };
  const note = new NoteIds();
  let read = 0;
  try {
    while (read < entry.size && await guard.ok(rel)) {
      const piece = await readPiece(file, read, { most: Math.min(256 * 1024, entry.size - read) });
      if (!piece?.data) break;
      const bytes = Buffer.from(piece.data, 'base64');
      read += bytes.length; // even a final piece of the wrong version used up the answer's budget
      if (piece.size !== entry.size || !bytes.length) break;
      note.add(bytes);
      if (read === entry.size) {
        const ids = note.verified(sha);
        if (ids) return { ids, read };
      }
    }
  } catch (cause) {
    throw new WorkforceError('unavailable', 'This note could not be read.', { cause, details: { read } });
  }
  throw new WorkforceError('unavailable', 'This note is not readable as it was listed.', { details: { read } });
}

export function filesKind(s: RuntimeServices, options: FileOptions = {}): Kind {
  const kv = new KvRepo(s.db);
  const turns = keyedQueue();
  const firstLook = new FirstLook(kv);
  let report: Changed | undefined;
  const notices = new FileNotices();
  /** The sync is switched off and takes no change any more: a pass ends then, and what it has not told is found after the next start. */
  let ended = false;
  /** One write per path at a time. The one before may hang on a dead link: then this one gives up its turn (TURN_MS). */
  const inTurn = <T>(rel: string, job: () => Promise<T>): Promise<T> => new Promise<T>((resolve, reject) => {
    let over = false;
    const timer = setTimeout(() => { over = true; reject(new Error('another write of it is still under way')); }, options.turnMs ?? TURN_MS);
    unref(timer);
    void turns(rel, async () => { if (over) return; clearTimeout(timer); await job().then(resolve, reject); });
  });

  /** The guard of the folder a path lies in (<data>, or the workspace for skills/) – one per job. */
  const guards = () => {
    const made = new Map<string, Guard>();
    const guardOf = (rel: string) => {
      const base = DATA.base(s.paths, rel);
      let guard = made.get(base);
      if (!guard) made.set(base, (guard = new Guard(base, DATA, true)));
      return guard;
    };
    // Only after lookAt has checked the path. One stat per moved folder per pass,
    // even if the watcher named a folder with thousands of files under it.
    const folders = new Map<string, number | 'gone' | undefined>();
    const folder = async (dir: string) => {
      if (!folders.has(dir)) {
        const file = path.join(guardOf(dir).root, ...dir.split('/'));
        const info = await lstat(file).catch((e) => (e as NodeJS.ErrnoException).code === 'ENOENT' ? 'gone' as const : undefined);
        folders.set(dir, info === 'gone' ? info : info?.isDirectory() && info.ctimeMs > info.mtimeMs ? info.ctimeMs : undefined);
      }
      return folders.get(dir);
    };
    return { guardOf, folder };
  };

  /** A security topic file's bytes when they are the app's accepted text (undefined: missing, and the app has none); false: not (yet). */
  const topicBytes = (rel: string, file: string, exists: boolean): Buffer | undefined | false => {
    const bytes = exists ? readFileSync(file) : undefined;
    return securityTopics(s).isAccepted(rel, bytes ? bytes.toString('utf8') : null) ? bytes : false;
  };

  /** The scanner's look at `rel`; a security topic file only with the app's text (read once – the entry hashes that text). */
  const lookAt = async (rel: string, old: Seen | undefined, guard: Guard): Promise<Look | undefined> => {
    if (!topicOfRel(rel)) return look(guard.root, rel, old?.ctime ? old : undefined, guard); // an entry without a ctime is hashed again
    if (!await guard.ok(rel)) return 'skip';
    const file = path.join(guard.root, ...rel.split('/'));
    const info = await statIfHere(file);
    if (ended) return undefined;
    const accepted = topicBytes(rel, file, info?.isFile() === true);
    if (accepted === false) return undefined;
    if (!info?.isFile() || !accepted) return info ? 'skip' : 'gone';
    return { sha: createHash('sha256').update(accepted).digest('hex'), size: info.size, mtime: info.mtimeMs, ctime: info.ctimeMs };
  };

  /**
   * A pass records a change with the clock of its notice, in the same transaction as the hash.
   * For a pull, true only if a real save here was at least as recent as the arriving change.
   */
  const check = async (rel: string, pass = guards(), changed?: Changed, incomingAt?: number): Promise<boolean> => {
    if (!DATA.carries(rel)) return false;
    const key = entryKey(rel);
    const old = kv.get<Local>(NS, rel);
    let notice = notices.forPath(key);
    let now = await lookAt(rel, old, pass.guardOf(rel));
    const sawFile = typeof now === 'object';
    // A change can land on either side of opening the stream, even before its notice.
    const drift = () => options.tap && !old && typeof now === 'object' && stillHere(pass.guardOf(rel).root, rel, now).then((same) => !same);
    if (await drift() || notice !== notices.forPath(key)) {
      notice = notices.forPath(key);
      pass = guards();
      now = await lookAt(rel, undefined, pass.guardOf(rel));
      if (await drift() || notice !== notices.forPath(key)) throw new Error('file is still changing');
    }
    if (now === undefined || now === 'skip') return false;
    const removed = now === 'gone' && sawFile; // gone between hash and restat, even before a watcher notice
    if (now === 'gone' && !old?.sha && !removed) return false;
    // A folder rename may be the only indication that this first hash is
    // a local save. Its notice can arrive after listing, even on a pull.
    let dated = firstLook.matching(notice, now === 'gone');
    const retry = now !== 'gone' && old?.sha === now.sha ? firstLook.confirmation(key, now.sha) : undefined;
    const confirm = retry !== undefined || (now !== 'gone' && old?.sha === now.sha && firstLook.moved(dated, key));
    if (!confirm && now !== 'gone' && old?.sha === now.sha && old.size === now.size && old.mtime === now.mtime && old.ctime === now.ctime) return false;
    let moved: number | undefined;
    if (dated && entryKey(dated.rel) !== key) {
      // A rename can replace a folder outright. For a tap without the event type
      // a missing file still needs confirmation that the folder went away.
      if (now !== 'gone') moved = dated.at;
      else if (!dated.renamed && await pass.folder(dated.rel) !== 'gone') dated = notice = undefined;
    } else if (!dated && now !== 'gone' && old?.sha && old.sha !== now.sha && old.ctime && now.ctime && now.ctime <= old.ctime && rel.includes('/')) {
      // No watcher while closed. Different bytes with no newer change time can
      // have come in with the folder. Only use a change time later than its last
      // directory edit: creating a sibling advances the modification time as well.
      const at = await pass.folder(rel.slice(0, rel.lastIndexOf('/')));
      if (typeof at === 'number') moved = at;
    }
    // Never update a stopped pass's manifest: no later look would report the change.
    if (changed && ended) return false;
    const entry = now === 'gone' ? { sha: '', size: 0, mtime: 0 } : now;
    // A removal between two reads is observed live, even before its tap.
    const differs = old?.sha !== entry.sha;
    const edited = removed || !!old || firstLook.covered(rel) || !!notice && (entryKey(notice.rel) === key || !!notice.renamed);
    const uncertain = differs ? !edited && firstLook.interrupted : old?.uncertain;
    const local = { ...entry, heard: dated?.at ?? (removed ? s.clock.now() : undefined), moved, uncertain: uncertain || undefined };
    const later = edited && !!entry.sha && incomingAt !== undefined && savedAt(s.clock.now(), local)! >= incomingAt;
    const tell = notice?.changed ?? changed ?? (!old?.sha ? report : undefined);
    if (!tell || (!differs && !confirm)) kv.set(NS, rel, local, s.clock.now());
    else s.db.tx(() => {
      kv.set(NS, rel, local, s.clock.now());
      const state = entry.sha ? { sha: entry.sha, size: entry.size } : undefined;
      const next = retry ?? firstLook.priorClock(dated, local, s.clock.now());
      tell('file', PREFIX + rel, !state, false, { edited, state, next, confirm: confirm || undefined, baseline: !removed && !changed && !notice && !later });
      firstLook.forget(key);
    });
    if (notice && notices.get(key) === notice) notices.delete(key); // only after commit, never a shared folder
    if (confirm) firstLook.named(PREFIX + rel);
    if (options.tap && changed && !edited && entry.sha) firstLook.candidate(PREFIX + rel, rel, entry, s.clock.now());
    return differs && later;
  };

  /**
   * Every file under `root` (a top of the root, a folder in one, or one file) plus the removed ones it had. Each that
   * changed goes to the engine before the next is looked at: its new entry stands here already, so no later look would
   * tell of it again when the app closes in between.
   */
  const scan = async (root: string, changed: Changed): Promise<void> => {
    if (ended) return;
    const rels = new Set<string>();
    let missed = false;
    const incomplete = () => { missed = true; };
    const pass = guards();
    for (const top of DATA.tops.filter((name) => name === root || name.startsWith(`${root}/`) || root.startsWith(`${name}/`))) {
      const start = top.length >= root.length ? top : root;
      const guard = pass.guardOf(start);
      if (!await guard.ok(start)) continue;
      const file = path.join(guard.root, ...start.split('/'));
      const info = await statIfHere(file);
      if (info?.isFile()) rels.add(start);
      if (!info?.isDirectory()) continue; // a link to a folder is none: never followed
      for (const rel of await walk(file, { carries: (below) => DATA.carries(`${start}/${below}`) }, MAX_FILES - rels.size, incomplete)) rels.add(`${start}/${rel}`);
    }
    if (ended) return;
    for (const rel of kv.tree(NS, root)) rels.add(rel);
    for (const rel of rels) {
      if (ended) return;
      try { await check(rel, pass, changed); }
      catch (error) { if (ended) return; incomplete(); s.log.info('synced file not read', { rel, error: errorText(error) }); }
    }
    if (missed) throw new Error(`Incomplete scan of ${root}`);
    if (!ended) for (const top of DATA.tops) {
      if (top === root || top.startsWith(`${root}/`)) firstLook.finished(top, s.clock.now());
    }
  };
  const scanRoots = scanLine(scan);

  const { changedHere, preserve } = replacement(s, (rel) => kv.get<Local>(NS, rel));

  const write = async (key: string, state: State, ctx: Ctx): Promise<'kept' | 'overtaken' | undefined> => {
    const rel = relOf(key);
    const sha = String(state.sha ?? '');
    if (rel && !DATA.carries(rel)) return undefined; // one this PC no longer carries (an older peer's agents/<id>/context.md): left alone
    if (!rel || !SHA256.test(sha)) throw new Error('not a data file');
    const pass = guards();
    const later = await check(rel, pass, undefined, ctx.at);
    const mine = kv.get<Seen>(NS, rel);
    firstLook.beforePull(key, mine?.sha);
    if (ctx.overtaken?.()) return 'overtaken'; // check may have just recorded a local removal
    if (mine?.sha === sha) return undefined;
    if (later) return 'kept';
    const guard = pass.guardOf(rel);
    if (!await guard.ok(rel)) { s.log.info('synced file behind a link left alone', { rel }); return undefined; }
    const file = path.join(guard.root, ...rel.split('/'));
    const peers = [ctx.from.id, ...DATA.holders(s).filter((peer) => peer !== ctx.from.id && s.devices.online(peer))];
    let stays = false;
    let late = false;
    await mkdir(path.dirname(file), { recursive: true });
    try {
      const size = Number.isSafeInteger(state.size) ? state.size as number : undefined;
      await bring(s, { kind: 'file', id: key, sha, size, ask: { op: 'get', rel }, peers, base: mine?.sha ? file : undefined }, {
        temp: () => tempBeside(file, DATA.part),
        place: (temp) => {
          const held = kv.get<Seen>(NS, rel)?.sha;
          firstLook.beforePull(key, held);
          if (held === sha) { late = Boolean(ctx.overtaken?.()); return false; } // these bytes are in place already
          // From here on in one synchronous step: no save here can land between the last look and the file in place.
          if (changedHere(rel, file, mine)) { stays = true; return false; }
          if (ctx.overtaken?.()) { late = true; return false; }
          preserve(rel, file);
          if (topicOfRel(rel)) securityTopics(s).acceptSynced(rel, readFileSync(temp, 'utf8')); // not put back as an edit (Secure mode)
          putInPlaceSync(temp, file, options.move);
          const info = lstatSync(file);
          kv.set(NS, rel, { sha, size: info.size, mtime: info.mtimeMs, ctime: info.ctimeMs }, s.clock.now());
        },
      });
    } catch (error) {
      if (error instanceof Waits) throw error; // apply.ts notes it
      throw new Error(`not pulled: ${errorText(error)}`); // answered as failed: it comes again
    }
    if (late) return 'overtaken';
    if (!stays) return undefined;
    await check(rel, pass); // saved here while its pull ran: that file stays and goes back
    return 'kept';
  };

  return {
    name: 'file',
    async: true,
    late: true,
    savedAt: (key) => savedAt(s.clock.now(), kv.get<Local>(NS, relOf(key))),
    read: (key) => {
      const entry = kv.get<Seen>(NS, relOf(key));
      return entry?.sha ? { sha: entry.sha, size: entry.size } : undefined;
    },
    has: (key) => Boolean(kv.get<Seen>(NS, relOf(key))?.sha),
    keys: () => kv.list<Seen>(NS, '').filter(({ value }) => value?.sha).map(({ key }) => PREFIX + key),
    write: (key, state, ctx) => inTurn(relOf(key), () => write(key, state, ctx)),
    firstLook, dropUnseen: true,
    drop: (key, ctx) => inTurn(relOf(key), async () => {
      const rel = relOf(key);
      const pass = guards();
      const guard = pass.guardOf(rel);
      if (!DATA.carries(rel) || !await guard.ok(rel)) return undefined;
      const held = kv.get<Seen>(NS, rel)?.sha;
      const later = await check(rel, pass, undefined, ctx.at);
      firstLook.beforePull(key, held);
      if (ctx.overtaken?.()) return 'overtaken'; // keep the clock of the save just recorded
      if (later) return 'kept';
      if (!held) { // Never unlink an untracked path. Compare the newly discovered line again on retry.
        if (kv.get<Seen>(NS, rel)?.sha) throw new Error('file first seen during removal');
        return undefined;
      }
      const file = path.join(guard.root, ...rel.split('/'));
      preserve(rel, file);
      if (topicOfRel(rel)) securityTopics(s).acceptSynced(rel, null);
      rmSync(file, { force: true });
      kv.set(NS, rel, { sha: '', size: 0, mtime: 0 }, s.clock.now());
      return undefined;
    }),
    emit: () => {}, // the file's owner hears its folder
    refresh: (changed) => scanRoots(DATA.tops, changed),
    listen: (changed, atEvent) => {
      ended = false;
      report = changed;
      firstLook.resume(notices, changed);
      let queued = new Map<string, Notice | undefined>();
      let timer: ReturnType<typeof setTimeout> | undefined;
      let batch: Changed | undefined;
      const soon = (rel: string, named = false, renamed?: boolean) => {
        if (!DATA.above(rel)) return;
        // The debounce and the queue behind a full scan can both outlive the scan's clock.
        const heard = batch ??= atEvent?.() ?? changed;
        const key = entryKey(rel);
        if (named) {
          const stamp = { rel, at: s.clock.now(), changed: heard, renamed };
          // An edit of a sibling reports a change of its folder too. It must
          // neither date other files nor move an earlier rename forward in time.
          const folder = renamed === false ? notices.get(key)?.folder : stamp;
          const notice = { ...stamp, folder };
          notices.set(key, notice);
          try {
            const seen = firstLook.remember(key, notice, () => guards().guardOf(rel));
            if (seen && kv.get<Seen>(NS, seen.rel)?.sha === seen.sha) s.db.tx(() => {
              const { sha, size, next } = seen;
              heard('file', PREFIX + seen.rel, false, false, { edited: true, confirm: true, state: { sha, size }, next });
              firstLook.forget(key);
            });
          } catch (error) { s.log.info('file notice or confirmation not stored', { rel, error: errorText(error) }); }
        }
        queued.set(rel, notices.get(key));
        if (timer) return;
        timer = setTimeout(() => {
          const pass = queued;
          queued = new Map();
          timer = undefined;
          batch = undefined;
          const clear = (failed: boolean) => firstLook.endPass(notices, pass, failed);
          void scanRoots([...pass.keys()], heard).then(() => clear(false), () => clear(true))
            .catch((error) => s.log.info('file notices not cleared', { error: errorText(error) }));
        }, 1000);
        unref(timer);
      };
      const bus = s.bus;
      const offs = [
        bus.on('theme.updated', () => soon('theme.css')),
        bus.on('modes.changed', () => soon('modes')),
        bus.on('apps.changed', () => { soon('connectors/mcp.json'); soon('connectors/mail.json'); }),
        bus.on('skills.changed', () => soon('skills')),
        bus.on('agent.upserted', (agent) => soon(`agents/${agent.id}`)),
      ];
      if (options.tap) offs.push(options.tap((name, parts, renamed) => soon([name, ...(parts ?? [])].join('/'), parts !== undefined, renamed)));
      return () => { ended = true; report = undefined; notices.clear(); for (const off of offs) off(); if (timer) clearTimeout(timer); };
    },
  };
}

/**
 * 'sync.file' from a CEO PC: one piece of a data file (only the accepted text of a security file), of a stored file's bytes,
 * or – ops 'home' and 'browser' – of an agent's home project file or browser state, for another of its homes (homes.ts).
 * Over the tunnel each but a stored file (someone opened it) counts to the day's share, and what waits for its way there
 * (`lane`) stops when that is used up.
 */
export async function servePiece(s: RuntimeServices, params: unknown, from: string): Promise<unknown> {
  if (linkOf(new DevicesRepo(s.db).get(from))?.kind !== 'ceo') throw new WorkforceError('forbidden', 'Files go only to the PCs of the company\'s CEOs.');
  const asked = (params ?? {}) as Record<string, unknown>;
  const allowance = allowanceOf(s);
  if (!allowance.far(from)) return pieceFor(s, asked, from);
  const piece = await pieceFor(s, { most: FAR_PIECE, ...asked }, from) as Piece;
  if (asked.op === 'blob') return piece;
  if (asked.lane === 1) allowance.check(from, piece.size - (piece.from ?? asked.offset as number));
  allowance.carried(from, piece.data.length * 0.75);
  return piece;
}

async function pieceFor(s: RuntimeServices, p: Record<string, unknown>, from: string): Promise<unknown> {
  if (p.op === 'home' || p.op === 'browser') return homePiece(s, p.op, p, from);
  if (typeof p.offset !== 'number' || !(p.op === 'get' && typeof p.rel === 'string') && !(p.op === 'blob' && typeof p.id === 'string')) {
    throw new WorkforceError('bad_request', 'Unknown file sync request.');
  }
  if (p.op === 'blob') {
    const piece = await blobPiece(s, p.id as string, p.offset, pieceAsk(p));
    if (!piece) throw new WorkforceError('not_found', 'That file is not here.');
    return piece;
  }
  const rel = p.rel as string;
  if (!DATA.carries(rel)) throw new WorkforceError('not_found', 'That file is not here.');
  const guard = new Guard(DATA.base(s.paths, rel), DATA);
  const file = await guard.ok(rel) ? path.join(guard.root, ...rel.split('/')) : undefined; // never through a link
  if (file && topicOfRel(rel)) {
    let bytes: string | null = null;
    try { bytes = readFileSync(file, 'utf8'); } catch { bytes = null; }
    if (bytes === null || !securityTopics(s).isAccepted(rel, bytes)) throw new WorkforceError('not_found', 'That file is not here.'); // REVIEW-2 12: only the accepted text goes out
  }
  const piece = file ? await readPiece(file, p.offset, pieceAsk(p)) : undefined;
  if (!piece) throw new WorkforceError('not_found', 'That file is not here.');
  return piece;
}
