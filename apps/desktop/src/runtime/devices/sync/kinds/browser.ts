// An agent's browser sign-ins as a kind of the version-vector sync (identity-sync §3.6, the root browser:<agent> of the one
// file engine; Umzug 21.11.2026, part 2 – share-browser.ts until 02.12.2026): one unit per agent, `browser`, '<agent>' →
// {sha, size, d} of its state – Playwright's storage state (cookies, and per site localStorage and IndexedDB) plus what
// went since (files/cookies.ts) – only between the agent's homes (access.ts, files/roots.ts homePeers; at home on one
// device nothing is read, kept or sent). A Chromium profile's cookie store is bound to its device's OS key, so the state
// travels through the browser itself: read from the agent's open profile right before it closes and at a leave
// (browser/sessions.ts profileHooks, homes.ts homesNow) and kept here sealed with this device's keychain
// (<data>/share/browser-<agent>.bin: what this profile last held – the base of the next comparison). A state that comes
// is pulled into memory by its sha through the one file engine (sync/lane.ts bringBytes; pieces by 'sync.file' op
// 'browser', served only to the agent's homes) and – the kind's write, the cookie merge hook – put into the profile at
// once when it is open, else kept sealed beside it (….in.bin, one waiting state: a second one joins it) and put in before
// the agent's next page here (files/cookies.ts putIn: what I changed here since stays, a sign-out travels and does not
// come back); what the profile holds then is the base, and when it differs from what came it goes back as this device's
// change. `d` is the content's digest (cookies and sites in one order, no removals): only a real change counts, so two
// open profiles never send the same sign-ins back and forth. A state that cannot be put in is tried at the next openings
// and dropped after APPLY_TRIES; until then the profile here is read after it (read). A state larger than the root's
// limit goes without IndexedDB; still larger stays here. A write waits up to APPLY_MS for the put-in, which keeps its
// place ahead of later reads and writes. A browser that does not answer ends its job after ANSWER_MS
// (answered): the agent's next job, and the page of the sync that waits behind it with everything after it, goes on.
// Owns: reading, keeping and applying the states. Never: copies a profile's files, or lets a cookie or a stored value reach
// a log, a prompt, the UI or a device that is not one of the agent's homes (only ids, sizes and error codes are logged).

import { createHash } from 'node:crypto';
import { mkdir, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import type { RuntimeServices } from '../../../contracts.ts';
import { WorkforceError } from '../../../../shared/errors.ts';
import type { ContextLike, StorageStateLike } from '../../../browser/page.ts';
import { profileHooks, type Session } from '../../../browser/sessions.ts';
import { KvRepo } from '../../../store/kv.ts';
import { ROOTS, homePeers, isState, joinRemoved, mergeStates, pieceAsk, pieceOf, putIn, removals, without, writeWhole, type SharedState } from '../../files/index.ts';
import { hashOf } from '../feed.ts';
import { bringBytes } from '../lane.ts';
import { registerHome } from './homes.ts';
import type { Changed, Ctx, Kind, State } from './kind.ts';
import { keyedQueue } from '../../../../shared/serial.ts';
import { SHA256, unref } from '../../basics.ts';

const BROWSER = ROOTS.browser;
const NS = 'sync.browser';
/** A larger state goes without IndexedDB; one still larger stays on its device. */
export const MAX_STATE = BROWSER.maxBytes;
/** How long a closing or leaving browser waits for its state to be read, and an opening browser or a write for a put-in. */
const READ_MS = 8_000;
const APPLY_MS = 20_000;
/** How long the browser has for one answer; far more than a slow PC needs, so it only ends what hangs. */
const ANSWER_MS = 60_000;
/** A state that could not be put in this often is dropped. */
export const APPLY_TRIES = 3;
/** How long the bytes of a state stay unsealed in memory for the next piece another home asks for. */
const SERVE_MS = 30_000;

/** A kept state: the sha of its exact text (what a pull asks for), its size and its content's digest. */
interface Held { sha: string; size: number; d: string }
/** What this device keeps per agent: the profile's base, a state waiting to be put in, and which of them the unit is. */
interface Row { base?: Held; in?: Held & { tries: number }; unit?: 'base' | 'in' }

const within = <T>(promise: Promise<T>, ms: number): Promise<T | undefined> => new Promise<T | undefined>((resolve) => {
  const timer = setTimeout(() => resolve(undefined), ms);
  unref(timer);
  promise.then(resolve, () => resolve(undefined)).finally(() => clearTimeout(timer));
});
/** The browser's answer; an error when none comes in ANSWER_MS, so that a job never holds its agent's queue for good. */
const answered = <T>(promise: Promise<T>): Promise<T> => new Promise<T>((resolve, reject) => {
  const timer = setTimeout(() => reject(new WorkforceError('timeout', 'The browser did not answer.')), ANSWER_MS);
  unref(timer);
  promise.then(resolve, reject).finally(() => clearTimeout(timer));
});
const code = (error: unknown) => (error instanceof WorkforceError ? error.code : 'failed'); // an error text could quote a value
const cookieKey = (cookie: Record<string, unknown>) => `${String(cookie.name)}\n${String(cookie.domain)}\n${String(cookie.path)}\n${JSON.stringify(cookie.partitionKey ?? null)}`;
const byText = <T>(key: (item: T) => string) => (a: T, b: T) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0);

/** The content of a state, whatever its order and without its removals. */
export function digestOf(state: StorageStateLike): string {
  const sites = state.origins.map((origin) => (Array.isArray(origin.localStorage)
    ? { ...origin, localStorage: [...(origin.localStorage as Array<Record<string, unknown>>)].sort(byText((item) => String(item.name))) }
    : origin));
  return hashOf({ cookies: [...state.cookies].sort(byText(cookieKey)), origins: sites.sort(byText((origin) => String(origin.origin))) });
}

const heldOf = (text: string, state: StorageStateLike): Held => ({ sha: createHash('sha256').update(text).digest('hex'), size: Buffer.byteLength(text), d: digestOf(state) });

/** A state as it is kept and travels: with what went from it since `base`. */
const textOf = (base: SharedState | undefined, state: StorageStateLike): string => {
  const removed = removals(base, state);
  return JSON.stringify(removed.cookies.length || removed.keys.length ? { ...state, removed } : state);
};

export function browserKind(s: RuntimeServices): Kind {
  const kv = new KvRepo(s.db);
  /** The agents' profiles open here. */
  const open = new Map<string, Session>();
  /** One job after the other per agent (reads, put-ins, states that come). */
  const line = keyedQueue();
  let announce: Changed | undefined;
  let served: { key: string; bytes: Buffer; at: number } | undefined;

  const file = (agentId: string, incoming = false): string => {
    if (!BROWSER.carries(agentId)) throw new WorkforceError('bad_request', 'Invalid agent id for a browser state.');
    return path.join(s.paths.data, 'share', `browser-${agentId}${incoming ? '.in' : ''}.bin`);
  };
  const row = (agentId: string): Row => kv.get<Row>(NS, agentId) ?? {};
  const keep = (agentId: string, next: Row) => kv.set(NS, agentId, next, s.clock.now());
  const tell = (agentId: string) => announce?.('browser', agentId);

  /** Seals `text` with this device's keychain and writes it whole (a secret: mode 0600). */
  const seal = async (target: string, text: string) => {
    await mkdir(path.dirname(target), { recursive: true });
    await writeWhole(target, await s.host.encrypt(text), { mode: 0o600 });
  };
  const unseal = async (target: string): Promise<string | undefined> => { try { return await s.host.decrypt(await readFile(target)); } catch { return undefined; } };
  const stateIn = async (target: string): Promise<SharedState | undefined> => {
    const text = await unseal(target);
    let state: unknown;
    try { state = text ? JSON.parse(text) : undefined; } catch { state = undefined; }
    return isState(state) ? state : undefined;
  };

  /** What this device keeps for `agentId` goes (it is at home only here now, or here no more). */
  const forget = async (agentId: string) => {
    kv.delete(NS, agentId);
    for (const incoming of [false, true]) await rm(file(agentId, incoming), { force: true }).catch(() => undefined);
  };
  const lonely = () => { for (const { key } of kv.list<Row>(NS, '')) if (!homePeers(s, key).length) void line(key, () => forget(key)).catch(() => undefined); };

  // ---------------------------------------------------------------- the profile

  /** The profile's state now as text, with what went from it since `base`; undefined when there is none or it is too large. */
  const stateText = async (context: ContextLike, base: SharedState | undefined): Promise<{ text: string; state: StorageStateLike } | undefined> => {
    if (!context.storageState) return undefined;
    let state = await answered(context.storageState({ indexedDB: true }));
    let out = textOf(base, state);
    if (out.length > MAX_STATE) { state = await answered(context.storageState()); out = textOf(base, state); }
    return out.length > MAX_STATE ? undefined : { text: out, state };
  };

  /**
   * Reads the open profile's state and keeps it; a changed one is this device's change. While a state that came still waits
   * to be put in (it failed at an opening), nothing is read: what this profile changed since its base stays in it and
   * counts as changed when that state is put in – read before, it would be the base and lose to the older state.
   */
  const read = async (session: Session): Promise<void> => {
    const agentId = session.agentId;
    try {
      if (!homePeers(s, agentId).length || row(agentId).in) return;
      const now = await stateText(session.context, await stateIn(file(agentId)));
      if (!now) { s.log.info('browser state not read', { agentId }); return; }
      const held = heldOf(now.text, now.state);
      const before = row(agentId);
      if (before.base?.d === held.d || before.in) return;
      await seal(file(agentId), now.text);
      keep(agentId, { ...before, base: held, unit: 'base' });
      s.log.info('browser state kept', { agentId, bytes: held.size });
      tell(agentId);
    } catch (error) {
      s.log.info('browser state not kept', { agentId, error: code(error) });
    }
  };

  /** Puts the state that waits here into the open profile; what the profile holds then is the base, and the unit. */
  const apply = async (session: Session): Promise<void> => {
    const agentId = session.agentId;
    if (open.get(agentId) !== session) return; // closed or replaced while this job waited
    const waiting = row(agentId);
    const context = session.context;
    if (!waiting.in || !context.storageState || !context.setStorageState) return;
    const done = async (base: Held | undefined) => {
      keep(agentId, base ? { base, unit: 'base' } : {});
      await rm(file(agentId, true), { force: true }).catch(() => undefined);
      tell(agentId);
    };
    try {
      const incoming = await stateIn(file(agentId, true));
      if (!incoming) { await done(waiting.base); return; }
      const base = await stateIn(file(agentId));
      const next = putIn(await answered(context.storageState({ indexedDB: true })), incoming, base);
      await answered(context.setStorageState(next));
      const text = textOf({ cookies: [], origins: [], removed: joinRemoved(base?.removed, incoming.removed) }, next); // those still gone are carried on
      await seal(file(agentId), text);
      await done(heldOf(text, next));
      s.log.info('browser state put in', { agentId });
    } catch (error) {
      const tries = (waiting.in.tries ?? 0) + 1;
      if (tries >= APPLY_TRIES) await done(waiting.base); else keep(agentId, { ...waiting, in: { ...waiting.in, tries } });
      s.log.info(tries >= APPLY_TRIES ? 'browser state dropped, it could not be put in' : 'browser state not put in', { agentId, tries, error: code(error) });
    }
  };

  // For the runtime's whole life: a browser that closes at shutdown still leaves its state for the next link-up.
  if (s.paths) {
    profileHooks.set(s.paths, {
      opened: async (session) => { open.set(session.agentId, session); await within(line(session.agentId, () => apply(session)), APPLY_MS); },
      closing: async (session) => {
        if (open.get(session.agentId) === session) open.delete(session.agentId);
        await within(line(session.agentId, () => read(session)), READ_MS);
      },
    });
  }

  registerHome(s, 'browser', {
    piece: async (p, from) => {
      const agentId = typeof p.agentId === 'string' ? p.agentId : '';
      if (!BROWSER.carries(agentId) || !homePeers(s, agentId).includes(from)) throw new WorkforceError('forbidden', 'A browser state travels only between the devices its agent is at home on.');
      if (typeof p.sha !== 'string' || typeof p.offset !== 'number') throw new WorkforceError('bad_request', 'Unknown browser state piece.');
      const key = `${agentId}/${p.sha}`;
      if (served?.key !== key || Date.now() - served.at > SERVE_MS) {
        const held = row(agentId);
        const incoming = held.in?.sha === p.sha;
        const text = incoming || held.base?.sha === p.sha ? await unseal(file(agentId, incoming)) : undefined;
        if (!text) throw new WorkforceError('not_found', 'That state is not here.');
        served = { key, bytes: Buffer.from(text, 'utf8'), at: Date.now() };
      }
      return pieceOf(served.bytes, p.offset, pieceAsk(p));
    },
    now: async (agentId) => { // a leave: the open profile's state now
      const session = open.get(agentId);
      if (session) await within(line(agentId, () => read(session)), READ_MS);
    },
  });

  /** A state that won here: pulled, then put into the open profile or kept waiting – 'kept' when what this device holds now is another. */
  const write = async (agentId: string, state: State, ctx: Ctx): Promise<'kept' | undefined> => {
    const sha = String(state.sha ?? '');
    const size = Number(state.size);
    if (!BROWSER.carries(agentId) || !SHA256.test(sha) || !Number.isSafeInteger(size) || size > MAX_STATE) throw new Error('not a browser state');
    const known = row(agentId);
    if (known.base?.sha === sha || known.in?.sha === sha) { // held here already (a waiting state stays the unit until it is put in)
      const held = known.in ?? known.base!;
      keep(agentId, { ...known, unit: known.in ? 'in' : 'base' });
      return held.d !== String(state.d ?? '') ? 'kept' : undefined;
    }
    const peers = [...new Set([ctx.from.id, ...homePeers(s, agentId).filter((peer) => s.devices.online(peer))])];
    const bytes = await bringBytes(s, { kind: 'browser', id: agentId, sha, size, ask: { op: 'browser', agentId, sha }, peers, sealed: true }, MAX_STATE);
    let incoming: unknown;
    try { incoming = JSON.parse(bytes.toString('utf8')); } catch { incoming = undefined; }
    if (!isState(incoming)) throw new Error('that is no browser state');
    const came = incoming;
    const accepted = await line(agentId, async () => {
      if (!homePeers(s, agentId).length) return undefined; // no home here any more while it came: not kept
      const before = row(agentId);
      const waiting = before.in ? await stateIn(file(agentId, true)) : undefined;
      const next = waiting ? { ...mergeStates(without(waiting, came.removed), came), removed: joinRemoved(waiting.removed, came.removed) } : came; // one still waits: both, what went since gone
      const text = waiting ? JSON.stringify(next) : bytes.toString('utf8');
      await seal(file(agentId, true), text);
      keep(agentId, { ...before, in: { ...heldOf(text, next), tries: 0 }, unit: 'in' });
      if (!homePeers(s, agentId).length) { await forget(agentId); return undefined; } // the homes changed while it was kept
      s.log.info('browser state came', { agentId, from: ctx.from.id, bytes: bytes.length });
      return true;
    });
    if (!accepted) return undefined;
    // Only the write stops waiting at APPLY_MS. The put-in owns the queue until it has saved the base or failed.
    const session = open.get(agentId);
    if (session) await within(line(agentId, () => apply(session)), APPLY_MS);
    const now = row(agentId);
    const held = now.unit === 'in' ? now.in : now.base;
    return held && held.d !== String(state.d ?? '') ? 'kept' : undefined;
  };

  return {
    name: 'browser',
    async: true,
    late: true,
    read: (agentId) => {
      const held = row(agentId);
      const unit = held.unit === 'in' ? held.in : held.unit === 'base' ? held.base : undefined;
      return unit ? { sha: unit.sha, size: unit.size, d: unit.d } : undefined;
    },
    compared: (state) => ({ d: state.d }),
    has: (agentId) => Boolean(row(agentId).unit),
    keys: () => kv.list<Row>(NS, '').filter(({ value }) => value?.unit).map(({ key }) => key),
    write,
    drop: () => {}, // a state never leaves another home
    emit: () => {},
    refresh: async (changed) => { lonely(); for (const key of kv.list<Row>(NS, '').map((entry) => entry.key)) changed('browser', key); },
    listen: (changed) => {
      announce = changed;
      const offs = [s.bus.on('agent.upserted', lonely), s.bus.on('agentCore.changed', lonely), s.bus.on('settings.updated', lonely)];
      return () => { for (const off of offs) off(); announce = undefined; };
    },
  };
}
