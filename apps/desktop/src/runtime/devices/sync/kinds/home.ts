// An agent's home project as a kind of the version-vector sync (identity-sync §3.6, the root home:<agent> of the one file
// engine; Umzug 21.11.2026, part 2 – share-project.ts, share-take.ts and share-tree.ts until 02.12.2026): one unit per file,
// `home`, '<agent>:<path>' → {sha256, size, mtime, vv, by, home} (sha '' – removed, a tombstone that keeps its vector), and
// one per home device's word about the folder, '<agent>@<n>' → {why}. Only between the agent's homes (access.ts: both
// devices among them, files/roots.ts homePeers – my own linked PCs; an agent at home on one device shares nothing); where
// and whether the folder is mirrored: home-folder.ts; the rule 'keep both' on the disk: home-take.ts.
// - Which paths travel: files/roots.ts (never .git, node_modules, .venv, __pycache__, a part file, a name another system
//   cannot hold, a link or a file over 256 MiB); the walk, the look and the link guard: files/scan.ts (a file that cannot
//   be read stays as it was known; one that is a link, a folder or over the limit now is no removal).
// - A change goes at once (a watch on the folder, gathered for LOOK_MS) and every folder is looked at again before each
//   link-up (refresh; a device back soon skips it, back-soon.ts); before and after every look the folder must still be
//   the one it was, else nothing it saw is told.
// - The bytes come through the one file engine, pieces by 'sync.file' op 'home' (served only to the agent's homes, never
//   through a link).
// - A device that became one of the agent's homes gets its units once (backfill.ts backfillHomes): its vector may cover
//   them already.
// - Where only the meeting server's tunnel is left, a file waits for its way (sync/lane.ts): its entry stays pending, and
//   `arrived` puts it on the disk when its bytes are here. A device whose entry is pending serves no piece of it.
// - One job after the other per folder (looks, takes and fresh starts never run into each other).
// Owns: the entries (kv 'sync.home'), the watches, the looks. Never: carries what roots.ts does not, follows a link,
// writes outside the home folder, or logs a file's content.

import { lstatSync, watch as fsWatch } from 'node:fs';
import path from 'node:path';
import type { RuntimeServices } from '../../../contracts.ts';
import { onMoved } from '../../../numbers/index.ts';
import type { Numbers } from '../../../numbers/types.ts';
import { WorkforceError } from '../../../../shared/errors.ts';
import { KvRepo } from '../../../store/kv.ts';
import { Guard, ROOTS, bumpVv, homePeers, inside, isAgentId, look, pieceAsk, readPiece, walk, type Vv } from '../../files/index.ts';
import { Folders, type Folder } from './home-folder.ts';
import { bring, waitsForWay } from '../lane.ts';
import { complete, firstVv, seenOf, stateOf, type Entry, type FileState, type Take } from './home-take.ts';
import { registerHome } from './homes.ts';
import type { Changed, Ctx, Kind, State } from './kind.ts';
import { keyedQueue } from '../../../../shared/serial.ts';
import { errorText, SHA256, unref } from '../../basics.ts';

const HOME = ROOTS.home;
const NS = 'sync.home';
/** Changes the watch reports gather this long before they are looked at. */
export const LOOK_MS = 500;
/** Agent, settings and agent.json changes gather this long before the folders are read again. */
const REFRESH_MS = 300;
/** How long an arriving file may go by the folder read for the one before (a look, a take's checks read it anew). */
const CACHE_MS = 1000;

export type Watch = (root: string, changed: (rel: string) => void) => { close(): void } | undefined;
export interface HomeOptions {
  /** Where a home project lies on this device's disk (tests give each device its own). */
  place?: (home: string) => string;
  watch?: Watch;
}

const watchFolder: Watch = (root, changed) => {
  try {
    const watcher = fsWatch(root, { recursive: true }, (_event, name) => changed(name ? String(name).split(path.sep).join('/') : ''));
    watcher.on('error', () => changed('')); // the folder may have gone: the look finds out
    return watcher;
  } catch {
    return undefined; // no watch on this system: link-ups and leaves still carry the changes
  }
};

/** A unit's key: a file '<agent>:<path>' or a device's word '<agent>@<n>'. */
function parse(key: string): { agentId: string; rel?: string; n?: number } | undefined {
  const match = /^([A-Za-z0-9_.-]{1,64})(?::(.+)|@(\d{1,9}))$/s.exec(key);
  if (!match || !isAgentId(match[1])) return undefined; // an old id or a stamp (files/roots.ts)
  return match[2] !== undefined ? { agentId: match[1], rel: match[2] } : { agentId: match[1], n: Number(match[3]) };
}

/** A file state as it arrived, when it is one. */
function fileState(state: State): FileState | undefined {
  const { sha, size, mtime, vv, by, home } = state as Partial<FileState>;
  const counts = vv && typeof vv === 'object' && !Array.isArray(vv) ? Object.entries(vv) : undefined;
  if (typeof sha !== 'string' || (sha !== '' && !SHA256.test(sha)) || typeof home !== 'string' || !Number.isSafeInteger(by) || !counts || counts.length > 64) return undefined;
  if (!counts.every(([device, n]) => /^\d{1,9}$/.test(device) && Number.isSafeInteger(n) && (n as number) > 0)) return undefined;
  if ((Number(size) || 0) > HOME.maxBytes) return undefined; // a larger file stays on its device
  return { sha, size: Number(size) || 0, mtime: Number(mtime) || 0, vv: vv as Vv, by: by as number, home };
}

export function homeKind(s: RuntimeServices, numbers: Numbers, options: HomeOptions = {}): Kind {
  const kv = new KvRepo(s.db);
  const folders = new Folders(s, numbers, options.place);
  const watch = options.watch ?? watchFolder;
  let announce: Changed | undefined;
  const tell = (key: string) => announce?.('home', key);
  folders.said = tell;
  folders.moved = (agentId) => kv.deletePrefix(NS, `${agentId}:`);

  const entry = (agentId: string, rel: string) => kv.get<Entry>(NS, `${agentId}:${rel}`);
  const put = (agentId: string, rel: string, next: Entry) => kv.set(NS, `${agentId}:${rel}`, next, s.clock.now());
  const rels = (agentId: string) => kv.list<Entry>(NS, `${agentId}:`).map(({ key }) => key.slice(agentId.length + 1));

  // A link-up's many units of one agent read its folder once a second, not once each (a look reads it every time).
  const recent = new Map<string, { at: number; folder: Folder }>();
  const evaluate = (agentId: string, cached = false): Folder => {
    const hit = recent.get(agentId);
    if (cached && hit && Date.now() - hit.at < CACHE_MS) return hit.folder;
    const folder = folders.evaluate(agentId);
    recent.set(agentId, { at: Date.now(), folder });
    return folder;
  };

  // One job after the other per folder.
  const run = keyedQueue();

  /** What another agent with the same home project holds of `rel` with that content (agents sharing a folder share its disk). */
  const siblingOf = (folder: Folder): ((rel: string, sha: string) => FileState | undefined) => {
    let others: string[] = [];
    try { others = s.org.list().map(({ id }) => id).filter((id) => id !== folder.agentId && s.agentCore?.homes.stored(id) === folder.home); } catch { others = []; }
    return (rel, sha) => {
      for (const id of others) { const known = entry(id, rel); if (known && !known.pending && known.sha === sha && known.home === folder.home) return stateOf(known); }
      return undefined;
    };
  };

  const takeOf = (folder: Folder, guard: Guard, from: string | undefined, changed: Changed): Take => {
    const self = folders.self();
    const first = firstVv(s.paths?.data, folder, self);
    return {
      folder, self, guard,
      entry: (rel) => entry(folder.agentId, rel),
      put: (rel, next) => put(folder.agentId, rel, next),
      added: (rel) => changed('home', `${folder.agentId}:${rel}`),
      label: (n) => folders.label(n),
      bring: (rel, { sha, size }, base, job) => bring(s, {
        kind: 'home', id: `${folder.agentId}:${rel}`, sha, size: size || undefined, base,
        ask: { op: 'home', agentId: folder.agentId, rel },
        peers: [...new Set([...(from ? [from] : []), ...homePeers(s, folder.agentId).filter((peer) => s.devices.online(peer))])],
      }, job),
      alive: () => folders.alive(folder),
      first,
      sibling: siblingOf(folder),
    };
  };

  /** Puts the pending `rel` on the disk and tells what then differs; false: it failed. One that waits for its way stays pending, and that is no failure. */
  const finish = async (take: Take, rel: string, fresh: boolean, changed: Changed): Promise<boolean> => {
    const { agentId } = take.folder;
    try {
      if (await complete(take, rel, fresh) === 'kept') changed('home', `${agentId}:${rel}`);
    } catch (error) {
      if (waitsForWay(s, error)) return true;
      s.log.info('home project file not taken', { agentId, rel, error: errorText(error) });
      return false;
    }
    return true;
  };

  // ---------------------------------------------------------------- looks

  /** Looks at `only` (a folder with all below it; undefined: the whole folder) and tells what changed here. */
  const scan = async (folder: Folder, only: readonly string[] | undefined, changed: Changed): Promise<void> => {
    if (!folders.alive(folder)) return;
    const { agentId, root } = folder;
    const guard = new Guard(root, HOME);
    const paths = new Set<string>();
    if (!only || only.includes('')) for (const rel of [...await walk(root, HOME), ...rels(agentId)]) paths.add(rel);
    else {
      const known = rels(agentId);
      for (const rel of only) {
        paths.add(rel);
        for (const key of known) if (key.startsWith(`${rel}/`)) paths.add(key);
        const dir = inside(root, rel, HOME);
        let isDir = false;
        try { isDir = Boolean(dir) && lstatSync(dir!).isDirectory(); } catch { isDir = false; }
        if (isDir && await guard.ok(`${rel}/x`)) for (const below of await walk(dir!, HOME)) paths.add(`${rel}/${below}`);
      }
    }
    const self = folders.self();
    const sibling = siblingOf(folder);
    const found: Array<[string, Entry]> = [];
    const pending: string[] = [];
    for (const rel of paths) {
      if (!HOME.carries(rel)) continue;
      const known = entry(agentId, rel);
      if (known?.pending) { pending.push(rel); continue; }
      const old = seenOf(known);
      let now;
      try { now = await look(root, rel, old, guard); } catch { continue; } // unknown, never gone
      if (now === 'skip' || now === old || (now === 'gone' && !known?.sha)) continue;
      const twin = sibling(rel, now === 'gone' ? '' : now.sha); // another agent's unit of this folder did it: that version
      const vv = bumpVv(known?.vv ?? {}, self); // else one more change of this device
      found.push([rel, now === 'gone'
        ? twin ?? { sha: '', size: 0, mtime: 0, vv, by: self, home: folder.home }
        : { ...(twin ?? { sha: now.sha, vv, by: self, home: folder.home }), size: now.size, mtime: now.mtime }]);
    }
    if (!folders.alive(folder)) { void lookAt(agentId, changed); return; } // it went or was replaced while this device looked: nothing it saw is told, the folder is read again
    for (const [rel, next] of found) { put(agentId, rel, next); changed('home', `${agentId}:${rel}`); }
    const take = takeOf(folder, guard, undefined, changed);
    for (const rel of pending) await finish(take, rel, false, changed);
  };

  /** A fresh folder: what it holds is compared with the units – a file there that differs stays beside, a missing one comes, nothing is removed. */
  const reconcile = async (folder: Folder, changed: Changed): Promise<void> => {
    if (!folders.alive(folder)) return;
    const { agentId, root } = folder;
    const guard = new Guard(root, HOME);
    const take = takeOf(folder, guard, undefined, changed);
    let failed = 0;
    for (const rel of new Set([...await walk(root, HOME), ...rels(agentId)])) {
      if (!folders.alive(folder)) return;
      if (!HOME.carries(rel)) continue;
      try {
        const known = entry(agentId, rel);
        if (known) {
          if (!known.pending) put(agentId, rel, { ...known, pending: true, was: null });
          if (!await finish(take, rel, true, changed)) failed++;
          continue;
        }
        const now = await look(root, rel, undefined, guard);
        if (!folders.alive(folder)) return;
        if (now === 'skip' || now === 'gone') continue;
        const twin = take.sibling(rel, now.sha);
        put(agentId, rel, { ...(twin ?? { sha: now.sha, vv: take.first(rel, now.sha), by: take.self, home: folder.home }), size: now.size, mtime: now.mtime });
        changed('home', `${agentId}:${rel}`);
      } catch (error) {
        failed++;
        s.log.info('home project file not taken', { agentId, rel, error: errorText(error) });
      }
    }
    if (!failed && folders.alive(folder)) { folders.settled(folder); recent.delete(agentId); } // else the next look starts it again
  };

  /** One agent's folder now: read again, watched or not, and looked at (`only`: what the watch reported). */
  const lookAt = (agentId: string, changed: Changed, only?: readonly string[]): Promise<void> => {
    const first = evaluate(agentId);
    return run(first.key || `agent:${agentId}`, async () => {
      const folder = evaluate(agentId);
      follow(folder);
      if (folder.mode === 'fresh') await reconcile(folder, changed);
      else if (folder.mode === 'on') await scan(folder, only, changed);
    }).catch((error: unknown) => s.log.info('home project not looked at', { agentId, error: errorText(error) }));
  };

  // ---------------------------------------------------------------- watches

  interface Watching { agents: Set<string>; handle?: { close(): void }; queued: Set<string>; timer?: ReturnType<typeof setTimeout> }
  const watches = new Map<string, Watching>();
  let listening = false;

  const unfollow = (id: string, except?: string): void => {
    for (const [key, entry] of watches) {
      if (key === except || !entry.agents.delete(id) || entry.agents.size) continue;
      entry.handle?.close();
      if (entry.timer) clearTimeout(entry.timer);
      watches.delete(key);
    }
  };

  /** Watches the folder while it is mirrored here (one watch per folder, for every agent whose home project it is). */
  const follow = (folder: Folder): void => {
    if (!listening) return;
    if (folder.mode !== 'on' && folder.mode !== 'fresh') return unfollow(folder.agentId);
    unfollow(folder.agentId, folder.key);
    let watching = watches.get(folder.key);
    if (!watching) {
      const made: Watching = { agents: new Set<string>(), queued: new Set<string>() };
      made.handle = watch(folder.root, (rel) => soon(folder.key, rel));
      watches.set(folder.key, (watching = made));
    }
    watching.agents.add(folder.agentId);
  };

  const soon = (key: string, rel: string): void => {
    const entry = watches.get(key);
    if (!entry || (rel && !HOME.carries(rel))) return;
    entry.queued.add(rel);
    entry.timer ??= unref(setTimeout(() => { entry.timer = undefined; void flush(key); }, LOOK_MS));
  };

  /** What the watch of folder `key` reported is looked at now, for each of its agents. */
  const flush = async (key: string): Promise<void> => {
    const entry = watches.get(key);
    if (!entry) return;
    if (entry.timer) { clearTimeout(entry.timer); entry.timer = undefined; }
    const only = [...entry.queued];
    entry.queued.clear();
    if (!only.length || !announce) return;
    await Promise.all([...entry.agents].map((agentId) => lookAt(agentId, announce!, only)));
  };

  // ---------------------------------------------------------------- pieces and the leave

  registerHome(s, 'home', {
    piece: async (p, from) => {
      const agentId = typeof p.agentId === 'string' ? p.agentId : '';
      if (!homePeers(s, agentId).includes(from)) throw new WorkforceError('forbidden', 'A home project travels only between the devices its agent is at home on.');
      const folder = folders.current(agentId);
      const file = folder && typeof p.rel === 'string' && typeof p.offset === 'number' ? inside(folder.root, p.rel, HOME) : undefined;
      const piece = file && !entry(agentId, p.rel as string)?.pending && await new Guard(folder!.root, HOME).ok(p.rel as string) ? await readPiece(file, p.offset as number, pieceAsk(p)) : undefined; // never through a link
      if (!piece) throw new WorkforceError('not_found', 'That file is not here.');
      return piece;
    },
    now: async (agentId) => { // a leave: what the watch reported goes now
      for (const [key, entry] of watches) if (entry.agents.has(agentId)) await flush(key);
    },
  });

  return {
    name: 'home',
    async: true,
    late: true,
    read: (key) => {
      const unit = parse(key);
      if (unit?.n !== undefined) return folders.wordOf(key);
      const known = unit?.rel !== undefined ? entry(unit.agentId, unit.rel) : undefined;
      return known ? stateOf(known) as unknown as State : undefined;
    },
    compared: (state) => (typeof state.sha === 'string' ? { sha: state.sha, vv: state.vv, home: state.home } : state),
    removal: (state) => state.sha === '',
    has: (key) => {
      const unit = parse(key);
      if (unit?.n !== undefined) return Boolean(folders.wordOf(key));
      return Boolean(unit?.rel !== undefined && entry(unit.agentId, unit.rel)?.sha);
    },
    keys: () => [...kv.list<Entry>(NS, '').filter(({ value }) => value?.sha).map(({ key }) => key), ...folders.words()],
    write: async (key, state, ctx: Ctx) => {
      const unit = parse(key);
      if (unit?.n !== undefined) { folders.heard(unit.agentId, unit.n, typeof state.why === 'string' ? state.why.slice(0, 400) : ''); return undefined; }
      const theirs = fileState(state);
      if (!unit?.rel || !theirs || !HOME.carries(unit.rel)) throw new Error('not a home project file');
      const { agentId, rel } = unit;
      const first = evaluate(agentId, true);
      return run(first.key || `agent:${agentId}`, async () => {
        const folder = evaluate(agentId, true);
        if (folder.mode === 'off') throw new Error('the home project is not mirrored here yet'); // agent.json or the homes still on their way: it comes again
        if (theirs.home !== folder.home) throw new Error('the home project is another folder here');
        const before = entry(agentId, rel);
        put(agentId, rel, { ...theirs, pending: true, was: before ? (before.pending ? before.was ?? null : stateOf(before)) : null });
        if (folder.mode !== 'on') { // held: it waits for the folder; fresh: the fresh start puts it on the disk
          if (folder.mode === 'fresh' && announce) void lookAt(agentId, announce);
          return undefined;
        }
        try {
          return await complete(takeOf(folder, new Guard(folder.root, HOME), ctx.from.id, announce ?? (() => {})), rel, false);
        } catch (error) {
          if (waitsForWay(s, error)) return undefined; // it stays pending until its bytes are here (arrived)
          if (before) put(agentId, rel, before); else kv.delete(NS, `${agentId}:${rel}`); // as it was: it comes again
          recent.delete(agentId); // the next one reads the folder anew
          if (!folders.alive(folder) && announce) void lookAt(agentId, announce); // it went or was replaced: held, or a fresh start
          throw error;
        }
      });
    },
    waits: (key) => {
      const unit = parse(key);
      const known = unit?.rel !== undefined ? entry(unit.agentId, unit.rel) : undefined;
      return known?.pending ? known.sha : undefined;
    },
    arrived: async (key) => {
      const { agentId, rel } = parse(key) ?? {};
      if (!agentId || rel === undefined) return;
      const changed = announce ?? (() => {});
      const first = evaluate(agentId, true);
      await run(first.key || `agent:${agentId}`, async () => {
        const folder = evaluate(agentId, true);
        if (folder.mode === 'on') await finish(takeOf(folder, new Guard(folder.root, HOME), undefined, changed), rel, false, changed);
        else if (folder.mode === 'fresh' && announce) void lookAt(agentId, announce); // the fresh start puts it on the disk
      });
    },
    drop: () => {}, // a removal without what it removed deletes nothing: the file here goes back (wireOf restamps it)
    emit: () => {},
    refresh: async (changed) => {
      let agents: Array<{ id: string }> = [];
      try { agents = s.org.list(); } catch { agents = []; }
      await Promise.all(agents.map(({ id }) => lookAt(id, changed)));
    },
    listen: (changed) => {
      announce = changed;
      listening = true;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const again = () => { // who is at home where, and this device's rules, may have changed
        recent.clear();
        timer ??= unref(setTimeout(() => {
          timer = undefined;
          let agents: Array<{ id: string }> = [];
          try { agents = s.org.list(); } catch { agents = []; }
          for (const { id } of agents) void lookAt(id, changed);
        }, REFRESH_MS));
      };
      const moved = onMoved(s.db, (ids) => {
        if (!ids.length) return;
        for (const [from] of ids) unfollow(from);
        again();
      });
      const offs = [moved, s.bus.on('agent.upserted', again), s.bus.on('agentCore.changed', again), s.bus.on('settings.updated', again)];
      again();
      return () => {
        for (const off of offs) off();
        if (timer) clearTimeout(timer);
        listening = false;
        announce = undefined;
        for (const entry of watches.values()) { entry.handle?.close(); if (entry.timer) clearTimeout(entry.timer); }
        watches.clear();
      };
    },
  };
}
