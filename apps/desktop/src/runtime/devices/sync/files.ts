// The root `data` of the one file engine (devices/files/roots.ts) between the CEO's own PCs, mesh method 'sync.file':
// whole files by sha256 – the paths the root names (<data> theme.css, prompts/, modes/, agents/** with SYSTEM.md, Main
// Skills, agent.json and images, memory/**, connectors/mcp.json and mail.json, security/<mode>/<topic>.md, the
// workspace's skills/**). 19.11.2026: the security texts – a pulled one is accepted by runtime/security/topics.ts before
// it is put in place, so Secure mode never puts it back as an edit; FX1 H5: one goes out only while its text is the one
// the app accepted (an edit about to be put back never travels); REVIEW-2 12: its entry is the hash of exactly the text
// that was checked, and 'get' checks the text again before it serves it. A manifest (kv ns 'sync.files': path → the
// scanner's entry and `at`; sha '' = removed) says what this PC has; the one scanner (files/scan.ts) finds changes by
// size and mtime, then by hash, and its guard keeps every look, piece served, pull and removal off a path that leads
// through a link (such a path is left alone: never a change, never a failure). A catch-up (service.ts: at link-up and in
// rhythm) sends the settings and the entries stored after that PC's 'files' cursor (all the first time; what is left
// when its link goes, the next one) – the scan of every root first only at link-up – and a change seen later goes at
// once ('have': the data folder watcher's tap when it has one, else the owners' events). The other PC takes what is
// newer (the root's rule 'newer', files/hooks.ts: `at` the file's mtime, a removal's time): the engine pulls it in
// pieces (files/engine.ts – from the sender first, then from my other online PCs, any that has those bytes) into a *.tmp
// file beside it (the watcher ignores those), and the one writer puts it in place (files/writer.ts: a rename, a copy where
// Windows refuses it) – so the file's owner (agent core, memory, theme …) takes it like an edit. A pull that failed leaves
// the catch-up incomplete: the cursor moves only up to the page it was in, and the next one – at most REFRESH_MS later,
// with a rescan – offers it again. A file that changed here while its pull ran stays (the pull is dropped). What a 'have'
// finds changed here and does not replace goes out at once, to its sender too; a look that a pull overtook leaves the
// entry to the pull. An agent's SYSTEM.md is its instructions and travels only here (Schlank 26.11.2026: no copy in the
// agents row; to an employee's PC it rides in the moved agent's row, employee.ts takeSetup). settings.json travels here
// as op 'settings' (settings.ts), stored files' bytes as op 'blob' (blobs.ts, the root `blobs`).
// Owns: the manifest, the scans and the pulls of the root `data`. Never: writes outside the root or through a link, or
// talks to a PC that is no 'ceo' link.

import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, type Stats } from 'node:fs';
import { lstat, mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import type { RuntimeServices } from '../../contracts.ts';
import { WorkforceError } from '../../../shared/errors.ts';
import { KvRepo } from '../../store/kv.ts';
import { DevicesRepo } from '../repo.ts';
import { Guard, MAX_FILES, ROOTS, look, newerWins, pull, putInPlaceSync, readPiece, tempBeside, walk, type Look, type Seen } from '../files/index.ts';
import { blobPiece } from './blobs.ts';
import { linkOf } from './home.ts';
import { SettingsSync, type SettingsMessage } from './settings.ts';
import type { Stamps } from './stamps.ts';
import { securityTopics, topicOfRel } from '../../security/topics.ts';

const DATA = ROOTS.data;
const NS = 'sync.files';
const PAGE = 500;

interface Entry extends Seen { at: number }
interface Have { rel: string; sha: string; at: number }

/** An owner's watcher tap (RootWatcher.tap when it exists): `name` the data folder entry, `parts` below it. */
export type WatcherTap = (listener: (name: string, parts?: readonly string[]) => void) => () => void;

const errorText = (error: unknown) => {
  const cause = (error as { cause?: { message?: unknown } })?.cause?.message;
  return `${String((error as Error)?.message ?? error)}${cause ? ` – ${String(cause)}` : ''}`;
};

export class FileSync {
  private readonly s: RuntimeServices;
  private readonly kv: KvRepo;
  readonly settings: SettingsSync;
  private readonly roots = new Set<string>();
  private timer?: ReturnType<typeof setTimeout>;
  /** The rename that puts a pulled file in place (tests make it refuse; default the writer's). */
  move?: (from: string, to: string) => void;

  constructor(s: RuntimeServices, stamps: Stamps) {
    this.s = s;
    this.kv = new KvRepo(s.db);
    this.settings = new SettingsSync(s, stamps, (message, except) => { void this.toCeo({ op: 'settings', ...message }, except); });
  }

  /** Change triggers: the watcher tap (if any) and the owners' events; returns the off switch. */
  attach(tap?: WatcherTap): () => void {
    const bus = this.s.bus;
    const offs = [
      this.settings.attach(),
      bus.on('theme.updated', () => this.soon('theme.css')),
      bus.on('modes.changed', () => this.soon('modes')),
      bus.on('apps.changed', () => { this.soon('connectors/mcp.json'); this.soon('connectors/mail.json'); }),
      bus.on('skills.changed', () => this.soon('skills')),
      bus.on('agent.upserted', (agent) => this.soon(`agents/${agent.id}`)),
    ];
    if (tap) offs.push(tap((name, parts) => this.soon([name, ...(parts ?? [])].join('/'))));
    return () => {
      for (const off of offs) off();
      if (this.timer) clearTimeout(this.timer);
    };
  }

  /** A path (or a folder of them) changed: looked at once, a second later. */
  private soon(rel: string): void {
    if (!DATA.above(rel)) return;
    this.roots.add(rel);
    if (this.timer) return;
    this.timer = setTimeout(() => { this.timer = undefined; void this.scanQueued(); }, 1000);
    (this.timer as { unref?: () => void }).unref?.();
  }

  private async scanQueued(): Promise<void> {
    const roots = [...this.roots];
    this.roots.clear();
    const changed: Have[] = [];
    for (const root of roots) changed.push(...await this.scan(root));
    if (changed.length) await this.toCeo({ op: 'have', entries: changed });
  }

  // ---------------------------------------------------------------- the manifest

  /** The guard of the folder a path lies in (<data>, or the workspace for skills/) – one per job, its folders asked once. */
  private guards(): (rel: string) => Guard {
    const made = new Map<string, Guard>();
    return (rel) => {
      const base = DATA.base(this.s.paths, rel);
      let guard = made.get(base);
      if (!guard) made.set(base, (guard = new Guard(base, DATA)));
      return guard;
    };
  }

  /** Looks at one file: a changed (or removed) one gets a new manifest entry, returned. */
  private async check(rel: string, guardOf = this.guards()): Promise<Have | undefined> {
    if (!DATA.carries(rel)) return undefined;
    const old = this.kv.get<Entry>(NS, rel);
    // A pull (or another look) stored this path while this one waited: it looks again – a pulled file then matches its
    // entry, a newer state than an older look stored goes on top.
    const moved = () => JSON.stringify(this.kv.get<Entry>(NS, rel)) !== JSON.stringify(old);
    const now = await this.lookAt(rel, old, guardOf(rel));
    if (now === undefined || now === 'skip') return undefined;
    const at = this.s.clock.now();
    if (now === 'gone') {
      if (!old?.sha) return undefined;
      if (moved()) return this.check(rel, guardOf);
      const gone: Entry = { sha: '', size: 0, mtime: 0, at: Math.max(at, old.at + 1) };
      this.kv.set(NS, rel, gone, at);
      return { rel, sha: '', at: gone.at };
    }
    if (old?.sha && old.size === now.size && old.mtime === now.mtime) return undefined;
    if (moved()) return this.check(rel, guardOf);
    if (old?.sha === now.sha) { this.s.db.run('UPDATE kv SET value = ? WHERE ns = ? AND key = ?', [JSON.stringify({ ...old, size: now.size, mtime: now.mtime }), NS, rel]); return undefined; }
    const entry: Entry = { sha: now.sha, size: now.size, mtime: now.mtime, at: Math.max(Math.floor(now.mtime), (old?.at ?? 0) + 1) };
    this.kv.set(NS, rel, entry, at);
    return { rel, sha: now.sha, at: entry.at };
  }

  /**
   * The scanner's look at `rel`; a security topic file only with the app's text – read once, and that very text is what
   * its entry hashes (FX1 H5, REVIEW-2 12). Undefined: a topic file that is not the app's text (yet) or cannot be read.
   */
  private async lookAt(rel: string, old: Entry | undefined, guard: Guard): Promise<Look | undefined> {
    if (!topicOfRel(rel)) return look(guard.root, rel, old?.sha ? old : undefined, guard);
    if (!await guard.ok(rel)) return 'skip';
    const file = path.join(guard.root, ...rel.split('/'));
    const info = await lstat(file).catch(() => undefined);
    const accepted = this.topicBytes(rel, file, info?.isFile() === true);
    if (accepted === false) return undefined;
    if (!info?.isFile() || !accepted) return info ? 'skip' : 'gone';
    return { sha: createHash('sha256').update(accepted).digest('hex'), size: info.size, mtime: info.mtimeMs };
  }

  /**
   * A security topic file's bytes when they say what the app accepted (topics.ts isAccepted), undefined for a missing file
   * the app has none of either; false when it is not the app's text (yet) or cannot be read.
   */
  private topicBytes(rel: string, file: string, exists: boolean): Buffer | undefined | false {
    let bytes: Buffer | undefined;
    if (exists) { try { bytes = readFileSync(file); } catch { return false; } }
    return securityTopics(this.s).isAccepted(rel, bytes ? bytes.toString('utf8') : null) ? bytes : false;
  }

  /** Every file under `root` (a top of the root, a folder in one, or one file) plus the removed ones it had. */
  private async scan(root: string): Promise<Have[]> {
    const rels = new Set<string>();
    const guardOf = this.guards();
    for (const top of DATA.tops.filter((name) => name === root || name.startsWith(`${root}/`) || root.startsWith(`${name}/`))) {
      const start = top.length >= root.length ? top : root;
      const guard = guardOf(start);
      if (!await guard.ok(start)) continue;
      const file = path.join(guard.root, ...start.split('/'));
      const info = await lstat(file).catch(() => undefined);
      if (info?.isFile()) rels.add(start);
      if (!info?.isDirectory() || rels.size >= MAX_FILES) continue; // a link to a folder is none: never followed
      for (const rel of await walk(file, { carries: (below) => DATA.carries(`${start}/${below}`) }, MAX_FILES - rels.size)) rels.add(`${start}/${rel}`);
    }
    for (const row of this.s.db.all<{ key: string }>('SELECT key FROM kv WHERE ns = ? AND (key = ? OR substr(key, 1, ?) = ?)', [NS, root, root.length + 1, `${root}/`])) rels.add(row.key);
    const changed: Have[] = [];
    for (const rel of rels) {
      try { const have = await this.check(rel, guardOf); if (have) changed.push(have); } catch (error) { this.s.log.info('synced file not read', { rel, error: errorText(error) }); }
    }
    return changed;
  }

  // ---------------------------------------------------------------- sending

  private async toCeo(params: Record<string, unknown>, except?: string): Promise<void> {
    for (const peer of DATA.holders(this.s)) {
      if (peer === except || !this.s.devices.online(peer)) continue;
      await this.post(peer, params);
    }
  }

  /** False when the call failed or the other PC could not pull a file it wanted (it is offered again). */
  private async post(peer: string, params: Record<string, unknown>): Promise<boolean> {
    try {
      const answer = await this.s.devices.call(peer, 'sync.file', params) as { failed?: unknown } | undefined;
      return !(typeof answer?.failed === 'number' && answer.failed > 0);
    } catch (error) {
      this.s.log.info('sync files not sent', { peer, op: params.op, error: errorText(error) });
      return false;
    }
  }

  /**
   * What a catch-up owes a CEO PC: the settings, then the manifest entries stored after `since` (all the first time);
   * `scan`: every root is looked at first (a link-up, or the round after one that did not complete; else a round sends
   * what the live changes stored). True when all arrived; else the time before which every entry arrived (up to the
   * first page that did not – the 'files' cursor may move there), or false.
   */
  async catchUp(peer: string, since: number | undefined, { scan = true }: { scan?: boolean } = {}): Promise<boolean | number> {
    if (!DATA.holders(this.s).includes(peer)) return true;
    const settled = await this.post(peer, { op: 'settings', ...this.settings.current() });
    if (scan) for (const top of DATA.tops) await this.scan(top);
    const rows = this.s.db.all<{ key: string; value: string; updated_at: number }>('SELECT key, value, updated_at FROM kv WHERE ns = ? AND updated_at > ? ORDER BY updated_at, key', [NS, since ?? -1]);
    let upTo: number | undefined;
    for (let index = 0; index < rows.length; index += PAGE) {
      if (!this.s.devices.online(peer)) { upTo ??= Number(rows[index].updated_at) - 1; break; } // B-087: the link is gone – no dial per page; the next catch-up offers the rest
      const entries = rows.slice(index, index + PAGE).map((row) => { const entry = JSON.parse(row.value) as Entry; return { rel: row.key, sha: entry.sha, at: entry.at }; });
      if (!(await this.post(peer, { op: 'have', entries }))) upTo ??= Number(rows[index].updated_at) - 1;
    }
    return upTo ?? settled;
  }

  // ---------------------------------------------------------------- receiving

  /** 'sync.file' from a CEO PC: settings, a list of what it has, one piece of a file or of a stored file's bytes. */
  async receive(params: unknown, from: string): Promise<unknown> {
    const record = new DevicesRepo(this.s.db).get(from);
    if (linkOf(record)?.kind !== 'ceo') throw new WorkforceError('forbidden', 'Files come only from the CEO\'s own PCs.');
    const p = (params ?? {}) as { op?: unknown; rel?: unknown; id?: unknown; offset?: unknown; entries?: unknown };
    if (p.op === 'settings') { this.settings.receive(p as unknown as SettingsMessage, from, Boolean(record?.joinedAs)); return { ok: true }; }
    if (p.op === 'have' && Array.isArray(p.entries)) return { ok: true, ...await this.have(p.entries, from, Boolean(record?.joinedAs)) };
    if (typeof p.offset !== 'number' || !(p.op === 'get' && typeof p.rel === 'string') && !(p.op === 'blob' && typeof p.id === 'string')) {
      throw new WorkforceError('bad_request', 'Unknown file sync request.');
    }
    const rel = p.op === 'get' ? p.rel as string : '';
    const guard = rel ? this.guards()(rel) : undefined;
    const file = guard && await guard.ok(rel) ? path.join(guard.root, ...rel.split('/')) : undefined; // never through a link
    if (file && topicOfRel(rel) && !this.topicBytes(rel, file, true)) throw new WorkforceError('not_found', 'That file is not here.'); // REVIEW-2 12: only the accepted text goes out
    const piece = p.op === 'blob' ? await blobPiece(this.s, p.id as string, p.offset) : file ? await readPiece(file, p.offset) : undefined;
    if (!piece) throw new WorkforceError('not_found', 'That file is not here.');
    return piece;
  }

  /** Takes every entry that is newer than this PC's (removes or pulls the file), then tells the other CEO PCs; `failed`: pulls that did not work. */
  private async have(list: unknown[], from: string, joined: boolean): Promise<{ taken: number; failed: number }> {
    const taken: Have[] = [];
    const own: Have[] = [];
    const guardOf = this.guards();
    let failed = 0;
    for (const raw of list) {
      const entry = raw as Partial<Have>;
      if (typeof entry?.rel !== 'string' || typeof entry.sha !== 'string' || typeof entry.at !== 'number' || !DATA.carries(entry.rel)) continue;
      const have = entry as Have;
      try {
        const changed = await this.check(have.rel, guardOf); // this PC's own state first
        const mine = this.kv.get<Entry>(NS, have.rel);
        if (mine?.sha === have.sha) this.later(have.rel, have.at);
        if (mine?.sha === have.sha || !newerWins(have, mine, joined)) {
          if (changed) own.push(changed);
          continue;
        }
        const guard = guardOf(have.rel);
        if (!await guard.ok(have.rel)) { this.s.log.info('synced file behind a link left alone', { rel: have.rel }); continue; }
        if (have.sha) {
          const got = await this.pull(from, have, mine, guard);
          if (got === false) { failed++; continue; } // the sender's next catch-up offers it again
          if (got === undefined) continue; // an overlapping pull put it in place and passed it on
        } else {
          if (topicOfRel(have.rel)) securityTopics(this.s).acceptSynced(have.rel, null);
          await rm(path.join(guard.root, ...have.rel.split('/')), { force: true });
          this.kv.set(NS, have.rel, { sha: '', size: 0, mtime: 0, at: have.at }, this.s.clock.now());
        }
        taken.push(have);
      } catch (error) {
        failed++;
        this.s.log.info('synced file not taken', { rel: have.rel, error: errorText(error) });
      }
    }
    if (taken.length) void this.toCeo({ op: 'have', entries: taken }, from);
    if (own.length) void this.toCeo({ op: 'have', entries: own }); // newer here: the sender gets it too
    return { taken: taken.length, failed };
  }

  /** The same bytes came with a later time: kept, so a later change here still counts as newer (also after a clock skew). */
  private later(rel: string, at: number): void {
    const entry = this.kv.get<Entry>(NS, rel);
    if (entry?.sha && at > entry.at) this.kv.set(NS, rel, { ...entry, at }, this.s.clock.now());
  }

  /** `mine`: this PC's entry when the pull was decided – a file changed here since stays; undefined: an overlapping pull put this version in place. */
  private async pull(from: string, have: Have, mine: Entry | undefined, guard: Guard): Promise<boolean | undefined> {
    const file = path.join(guard.root, ...have.rel.split('/'));
    const holders = [from, ...DATA.holders(this.s).filter((peer) => peer !== from && this.s.devices.online(peer))];
    let overlapped = false;
    try {
      await mkdir(path.dirname(file), { recursive: true });
      await pull({
        sha: have.sha,
        holders: holders.map((peer) => ({ name: peer, get: (offset) => this.s.devices.call(peer, 'sync.file', { op: 'get', rel: have.rel, offset }) })),
        temp: () => tempBeside(file, DATA.part),
        place: (temp) => {
          if (this.kv.get<Entry>(NS, have.rel)?.sha === have.sha) { this.later(have.rel, have.at); overlapped = true; return false; }
          // From here on in one synchronous step: no save here can land between the last look and the file in place.
          if (this.changedHere(have.rel, file, mine)) throw new Error('it changed here meanwhile');
          if (topicOfRel(have.rel)) securityTopics(this.s).acceptSynced(have.rel, readFileSync(temp, 'utf8')); // not put back as an edit (Secure mode)
          putInPlaceSync(temp, file, this.move);
          const info = lstatSync(file);
          this.kv.set(NS, have.rel, { sha: have.sha, size: info.size, mtime: info.mtimeMs, at: have.at }, this.s.clock.now());
        },
      });
      return overlapped ? undefined : true;
    } catch (error) {
      this.s.log.info('synced file not pulled', { rel: have.rel, error: errorText(error) });
      return false;
    }
  }

  /** Whether the file changed here since `mine` was stored (a save while its pull ran): a scan stored another state, or it is not the file `mine` describes. */
  private changedHere(rel: string, file: string, mine: Entry | undefined): boolean {
    if (this.kv.get<Entry>(NS, rel)?.sha !== mine?.sha) return true;
    let info: Stats | undefined;
    try { info = lstatSync(file); } catch { info = undefined; }
    if (!info?.isFile()) return Boolean(mine?.sha);
    return !mine?.sha || info.size !== mine.size || info.mtimeMs !== mine.mtime;
  }
}
