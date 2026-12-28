// Umzug 21.11.2026 (owner: an agent lives on one PC at a time): what this PC does when an
// agent's PC changes – whoever changed it (agents.update device, the person in the app, a synced agents row).
// 17.12.2026 (owner): nothing moves an agent by itself – not a PC out of reach, not a quit; it stays on its PC and its wakes wait there.
// - It left this PC: its work here stops at once like the person's Stop – the main-lane turn and its call in flight are
//   cut (review M5), except the agent's own agents.update device call, whose turn ends right after it returns – with a
//   continue-wake, and its parts stop (dispatcher.leave); then its wakes go to its new PC (which first takes what this one
//   has new) – sync/wakes.ts handOver holds them while the agent is `leaving`.
//   Its parts that had not ended stop with their reason first, and the hand-over answer carries its split groups, parts and
//   result texts (splits/handover.ts; 11.12.2026), which the new PC writes when it arrives – a group id still works there – and
//   which of the person's lines are finished (context/orders.ts) and which lines it had read (move-reads.ts). What of it names
//   lines of a chat (where a part stays, the finished and the read lines) means nothing before those lines are here, so the
//   new PC first takes what the old one has new. Without them it takes only the notes and the hand-over stays owed: the old
//   PC keeps its rows, so it can answer again.
//   Part 2: its browser sign-ins and home-project changes still waiting here go to its homes (devices/sync/kinds/homes.ts
//   homesNow); 18.12.2026: its homes stay as set – a PC left out of them is not added back.
// - It came here: its native sessions here are stale (the next turn starts fresh from its chats, tasks and memory – the
//   working context of a session stays on the PC it ran on), and it reads one line – the move line, or, when the PC it came from
//   is out of reach, a line saying so (review L5). When the PC it came from is one of mine and online,
//   this PC asks it once for the hand-over (peer method agents.handover, 'ceo' links – and, Konrad 26.11.2026, an employee's
//   PC the company moved the agent to): that PC answers when its leave is done – the turn ended, the parts stopped – and
//   hands over the notes that still waited for the agent there (review L4). Meanwhile the agent is `arriving` (the
//   dispatcher starts nothing for it, its wakes wait); no answer within HANDOVER_MS or a dropped link: it goes on with what
//   is here (one info line). Then the wakes that waited here run, and its parts are looked at once more: what came for them had
//   to wait too. A hand-over not answered is owed (kv): this PC asks again when that PC is online or its lines have come, also
//   after a restart, until it answers or the agent leaves – its parts' results still come, once.
//   28.12.2026: that PC's lines come before the hand-over says which of them it had answered, and a turn in between did an
//   answered request again. So the first try after that PC came holds the agent as an arrival does – also on to the next try
//   when only the lines were missing –, at most HOLD_MS; later tries hold nothing until that PC was gone and is back.
// - At start the parts of an agent that runs elsewhere stop here (this PC went down before its leave was done).
// - noteMove: the one line an agent reads at the start of its next turn here about where it runs – a repair note of its
//   main thread, read by that turn whatever woke it; a newer line replaces the older one; never a wake of its own.
// - moveRefused: the one reason a move is refused (the tool and the app): that PC of mine cannot be reached now.
// Owns: these reactions, the hand-over request and answer and the move line. Never: otherwise decides
// where an agent runs (its row does), dials a PC that is not online or logs what it did.

import type { RuntimeServices } from '../contracts.ts';
import type { Agent } from '../../shared/model/org.ts';
import { MAIN_THREAD } from '../../shared/model/origin.ts';
import { KvRepo } from '../store/kv.ts';
import { clockText, profileZone } from '../context/time.ts';
import { DevicesRepo } from '../devices/repo.ts';
import type { PeerHandler } from '../devices/rpc-peer.ts';
import type { LinkKind } from '../devices/mesh.ts';
import { homeElsewhere, isCeoPc, linkOf, selfId } from '../devices/sync/home.ts';
import type { DeviceSync } from '../devices/sync/pull.ts';
import { settleHeld } from './held-turns.ts';
import { dropSessions } from './sessions.ts';
import { homesNow } from '../devices/sync/kinds/homes.ts';
import { saveRepairNotes, takeRepairNotes } from './turn-finish.ts';
import { splitsOf, stopForMove, takeSplits, type SplitsWire } from '../splits/handover.ts';
import { placesIn } from '../splits/stay-move.ts';
import { settledOut, takeSettled, type SettledWire } from '../context/orders.ts';
import { arrivedAt, dropMarks, isMovedReadNote, leavingMarks, marksHere, readPages, readsOut, takeReads, type ReadsWire } from './move-reads.ts';

declare module '../contracts.ts' {
  interface Dispatcher {
    /**
     * Umzug 21.11.2026: the agent runs on another PC now – what it runs here stops at once (agents/dispatcher.ts); `ownRun`: the
     * run whose own call moved it, which ends right after that call. False when nothing ran.
     */
    leave?(agentId: string, note: string, ownRun?: string): Promise<boolean>;
  }
}

const NOTE_NS = 'move.note';
/** kv: agent → the PC whose hand-over has not come yet. */
const OWED_NS = 'move.handover';
/** How long a move waits for the stopped work to end (it was cut; a turn that ignores its abort is released by the dispatcher). */
export const LEAVE_WAIT_MS = 30_000;
/** The peer method a PC that just became an agent's PC asks the one it came from (answered when that PC's leave is done). */
export const HANDOVER_METHOD = 'agents.handover';
/** How long the new PC waits for the hand-over's answer before it goes on with what is here (a dead link). */
export const HANDOVER_MS = 60_000;
/** How long the PC it came from waits for the row and its own leave: less than the asker listens, so what it gives up is never lost on a late answer. */
export const SERVE_MS = 50_000;
/** How long it then waits for that PC's new lines; what comes later brings the hand-over with it (askOwed). */
export const LINES_MS = 30_000;
/** The continue-wake's note of a turn a move stopped. */
export const CUT_NOTE = 'My last turn was stopped when I moved to another PC – a call in flight may have been cut; I check what it did and go on.';
/** At most this many waiting notes travel in a hand-over answer, each at most NOTE_CHARS long. */
const NOTES = 6;
const NOTE_CHARS = 4_000;

/** How long an owed hand-over holds the agent at most, from the moment its PC came: as long as one try can last. */
export const HOLD_MS = HANDOVER_MS + 2 * LINES_MS;

interface MoveState {
  /** Agents whose record is still on its way from here. */
  leaving: Set<string>;
  /** Agents that just came here and wait for the hand-over. */
  arriving: Set<string>;
  /** Agents whose hand-over is being asked for. */
  asking: Set<string>;
  /** Agents an owed hand-over holds, with the timer that ends it. */
  held: Map<string, ReturnType<typeof setTimeout>>;
  /** Agent → the PC that was asked for its hand-over since that PC came. */
  tried: Map<string, string>;
  leaves: Map<string, Promise<void>>;
  /** Agents moved by a call of their own → that run. */
  own: Map<string, string>;
  /** How another PC's new rows are taken. */
  pull?: DeviceSync['pull'];
}
const state = new WeakMap<object, MoveState>();
const stateOf = (s: RuntimeServices) => {
  let value = state.get(s);
  if (!value) state.set(s, (value = { leaving: new Set(), arriving: new Set(), asking: new Set(), held: new Map(), tried: new Map(), leaves: new Map(), own: new Map() }));
  return value;
};

/** Whether `agentId`'s record is still on its way from this PC (its wakes wait – sync/wakes.ts). */
export function isLeaving(s: RuntimeServices, agentId: string): boolean {
  return state.get(s)?.leaving.has(agentId) ?? false;
}

/** Whether `agentId` waits here for the PC it came from to hand over: it just came, or that PC is back and owes it (the dispatcher starts nothing for it). */
export function isArriving(s: RuntimeServices, agentId: string): boolean {
  const here = state.get(s);
  return here !== undefined && (here.arriving.has(agentId) || here.held.has(agentId));
}

/** The agent's own call of run `runId` is moving it (agents.update device): that turn ends right after the call. Returns the end of that mark. */
export function movingMyself(s: RuntimeServices, agentId: string, runId: string): () => void {
  const { own } = stateOf(s);
  own.set(agentId, runId);
  return () => { if (own.get(agentId) === runId) own.delete(agentId); };
}

/** The agent's due wakes are announced again: the dispatcher or sync/wakes.ts handOver takes them where it runs now. What was held here (held-turns.ts) goes along: it was this PC's app that kept stopping. */
function announceWakes(s: RuntimeServices, agentId: string): void {
  try {
    for (const wake of s.wakes.held?.() ?? []) if (wake.agentId === agentId) s.wakes.takeUp?.(agentId, { ...wake, source: wake.origin?.source });
    settleHeld(s);
    const wakes = s.wakes.claim(agentId);
    if (wakes.length) s.wakes.release(wakes.map((wake) => wake.id), s.clock.now(), true);
  } catch (error) {
    s.log.warn('wakes not announced again', { agentId, error: String(error) });
  }
}

/** What waited here while the agent was arriving or held goes on. */
function goOn(s: RuntimeServices, agentId: string): void {
  announceWakes(s, agentId);
  s.splits?.pump?.(); // no part of it could start meanwhile, and no lane that ends says so again
}

/** The hold of an owed hand-over is over; true when there was one. */
function unhold(s: RuntimeServices, agentId: string): boolean {
  const { held } = stateOf(s);
  clearTimeout(held.get(agentId));
  return held.delete(agentId);
}
const release = (s: RuntimeServices, agentId: string): void => { if (unhold(s, agentId)) goOn(s, agentId); };

/** Nothing starts for `agentId` until its owed hand-over is here, HOLD_MS at most. */
function hold(s: RuntimeServices, agentId: string): void {
  unhold(s, agentId);
  const timer = setTimeout(() => release(s, agentId), HOLD_MS);
  (timer as { unref?: () => void }).unref?.();
  stateOf(s).held.set(agentId, timer);
}

/** The move line still waiting for `agentId` here (kv). */
const waitingLine = (kv: KvRepo, agentId: string): string | undefined => kv.get<{ arrival?: string }>(NOTE_NS, agentId)?.arrival;

/** The line `agentId` reads at the start of its next turn here; replaces the one still waiting there. */
export function noteMove(s: RuntimeServices, agentId: string, text: string): void {
  try {
    const kv = new KvRepo(s.db);
    const old = waitingLine(kv, agentId);
    const waiting = takeRepairNotes(s, agentId, MAIN_THREAD).filter((note) => note !== old);
    saveRepairNotes(s, agentId, MAIN_THREAD, [...waiting, text]);
    kv.set(NOTE_NS, agentId, { arrival: text }, s.clock.now());
  } catch (error) {
    s.log.warn('move line not kept', { agentId, error: String(error) });
  }
}

const pcName = (s: RuntimeServices, id: string) => new DevicesRepo(s.db).get(id)?.name ?? id;

/** Why `agentId` cannot move to `deviceId` now – one of my PCs that cannot be reached –, else undefined. */
export function moveRefused(s: RuntimeServices, agentId: string, deviceId: string | undefined): string | undefined {
  try {
    if (!deviceId || deviceId === selfId(s.db) || deviceId === homeElsewhere(s, agentId) || !isCeoPc(s.db, deviceId) || s.devices.online(deviceId)) return undefined;
    return `${pcName(s, deviceId)} cannot be reached right now, so it cannot move there – nothing changed.`;
  } catch {
    return undefined;
  }
}

const within = <T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> => new Promise<T>((resolve) => {
  const timer = setTimeout(() => resolve(fallback), ms);
  (timer as { unref?: () => void }).unref?.();
  promise.then(resolve, () => resolve(fallback)).finally(() => clearTimeout(timer));
});

/** The agent now runs on `to`: what it runs here stops, then its wakes go. */
export function leaveHere(s: RuntimeServices, agentId: string, to: string): Promise<void> {
  const { leaving, leaves, own, tried } = stateOf(s);
  leaving.add(agentId);
  unhold(s, agentId); // its wakes are announced when the leave is done
  tried.delete(agentId);
  const ownRun = own.get(agentId);
  const done = (async () => {
    try {
      stopForMove(s, agentId); // its parts that have not ended stop with their reason; the ones that did keep their results for the hand-over
      new KvRepo(s.db).delete(OWED_NS, agentId);
      try { leavingMarks(s, agentId); } catch (error) { s.log.warn('read marks not kept on departure', { agentId, error: String(error) }); }
      const [stopped] = await Promise.all([
        s.dispatcher.leave ? within(s.dispatcher.leave(agentId, CUT_NOTE, ownRun), LEAVE_WAIT_MS, true) : false,
        s.splits?.committed ? within(s.splits.committed(agentId), LEAVE_WAIT_MS, undefined) : undefined, // the result of a part that just ended travels too
      ]);
      await homesNow(s, agentId);
      s.log.info('agent moved away', { agentId, to, stopped });
    } catch (error) {
      s.log.warn('move away incomplete', { agentId, to, error: String(error) });
    } finally {
      leaving.delete(agentId);
      announceWakes(s, agentId);
    }
  })();
  leaves.set(agentId, done);
  void done.finally(() => { if (leaves.get(agentId) === done) leaves.delete(agentId); });
  return done;
}

/** The notes of a hand-over answer that may be kept: strings, at most NOTES of NOTE_CHARS each. */
const notesIn = (answer: unknown): string[] => {
  const notes = (answer as { notes?: unknown } | undefined)?.notes;
  return Array.isArray(notes) ? notes.filter((note): note is string => typeof note === 'string' && note.length > 0).slice(-NOTES).map((note) => note.slice(0, NOTE_CHARS)) : [];
};

/** Asks `from` for the agent's hand-over and keeps what it answers (notes, finished lines, split groups, parts, results): all of it is `here`, only that PC's `lines` are missing, or it did not come. */
async function askHandover(s: RuntimeServices, agentId: string, from: string): Promise<'here' | 'lines' | 'none'> {
  const { arriving, asking, pull } = stateOf(s);
  asking.add(agentId);
  try {
    const answer = await within(s.devices.call(from, HANDOVER_METHOD, { agentId }, undefined, HANDOVER_MS), HANDOVER_MS, undefined);
    if (answer === undefined) s.log.info('hand-over not answered, going on with what is here', { agentId, from });
    const notes = notesIn(answer);
    if (notes.length) saveRepairNotes(s, agentId, MAIN_THREAD, notes);
    const { ok, splits, orders, reads } = (answer ?? {}) as { ok?: unknown; splits?: unknown; orders?: unknown; reads?: unknown };
    if (ok !== true) return 'none';
    // A long tail can hide the only request, or an order already answered during a partition. Fetch the
    // remaining ids before changing any marks. If one page fails, leave the hand-over owed as for an incomplete pull.
    const until = s.clock.now() + LINES_MS;
    const pages = await readPages(reads, async (page) => {
      const ms = until - s.clock.now();
      if (ms <= 0 || homeElsewhere(s, agentId)) return undefined;
      const next = await within(s.devices.call(from, HANDOVER_METHOD, { agentId, page }, undefined, ms), ms, undefined);
      const reply = next as { ok?: unknown; reads?: unknown } | undefined;
      return reply?.ok === true ? reply.reads : undefined;
    }, arriving.has(agentId) ? undefined : arrivedAt(s.db, agentId));
    if (!pages) return 'none';
    if (pull && !await within(pull(from), LINES_MS, false)) {
      s.log.info('the lines of the PC it came from are not all here, its hand-over is asked for again after them', { agentId, from });
      return 'lines';
    }
    if (homeElsewhere(s, agentId)) return 'none'; // it left again meanwhile: its parts must not start here
    const late = !arriving.has(agentId); // an agent that is only held has worked here since it came
    const places = [...placesIn((splits as { stays?: unknown } | null | undefined)?.stays)?.values() ?? []];
    // before the parts: the place of one that stays moves the mark on from here
    takeReads(s, agentId, reads, { late, pages, there: pcName(s, from), placed: new Map(places.map((place) => [place.conversationId, place])) });
    takeSettled(s, agentId, orders); // before the parts: one that starts is shown the open lines
    takeSplits(s, agentId, from, splits, late);
    new KvRepo(s.db).delete(OWED_NS, agentId);
    return 'here';
  } finally {
    asking.delete(agentId);
  }
}

/** The hand-overs still owed here by PCs that are online (only by `peer` when given) are asked for again; the first time since that PC came, the agent waits for it. */
function askOwed(s: RuntimeServices, peer?: string): void {
  const { asking, tried } = stateOf(s);
  try {
    for (const { key: agentId, value: from } of new KvRepo(s.db).list<string>(OWED_NS)) {
      if ((peer !== undefined && from !== peer) || !s.devices.online(from) || asking.has(agentId) || homeElsewhere(s, agentId)) continue;
      if (tried.get(agentId) !== from) { tried.set(agentId, from); hold(s, agentId); }
      void askHandover(s, agentId, from)
        .catch((error: unknown) => { s.log.warn('hand-over not kept', { agentId, from, error: String(error) }); return 'none' as const; })
        .then((came) => { if (came !== 'lines') release(s, agentId); }); // the lines bring the next try (onPulled)
    }
  } catch (error) {
    s.log.warn('owed hand-overs not asked for', { error: String(error) });
  }
}

/** `peer` is gone: its hand-overs hold nobody, and the first try after it is back holds again. */
function peerGone(s: RuntimeServices, peer: string): void {
  const { tried } = stateOf(s);
  for (const [agentId, from] of [...tried]) if (from === peer) { tried.delete(agentId); release(s, agentId); }
}

/** The agent now runs here (it ran on `from`): fresh sessions, the writer's record, one line, the hand-over from `from`, then its originals and wakes. */
export async function arriveHere(s: RuntimeServices, agentId: string, from: string): Promise<void> {
  const { arriving, tried } = stateOf(s);
  tried.delete(agentId);
  try {
    dropSessions(s.db, agentId);
    const kind = linkOf(new DevicesRepo(s.db).get(from))?.kind;
    const ceo = kind === 'ceo';
    // Konrad 24.11.2026: a company agent may move between the company's PC and an employee's PC; its work there stays there.
    const asks = ceo || kind === 'employer';
    const reachable = asks && s.devices.online(from);
    if (asks) {
      new KvRepo(s.db).set(OWED_NS, agentId, from, s.clock.now());
      marksHere(s, agentId, from);
    } else dropMarks(s.db, agentId); // nothing will come: its marks here are all there is
    const since = `Since ${clockText(s.clock.now(), profileZone(s))} I run on ${pcName(s, selfId(s.db))}, moved from ${pcName(s, from)}`;
    const line = (came: boolean) => (came ? `${since}; my chats, tasks and memory are here.`
      : kind && !ceo ? `${since}; what I did on ${pcName(s, from)} stays there.` : `${since}; ${pcName(s, from)} cannot be reached now – what I did there arrives once it is back.`);
    if (ceo || !reachable) noteMove(s, agentId, line(reachable));
    s.log.info('agent moved here', { agentId, from });
    if (reachable) {
      arriving.add(agentId);
      tried.set(agentId, from); // this is the one try it waits for
      const came = await askHandover(s, agentId, from) === 'here';
      if (!ceo) noteMove(s, agentId, line(came));
    }
  } catch (error) {
    s.log.warn('move here incomplete', { agentId, from, error: String(error) });
  } finally {
    arriving.delete(agentId);
    goOn(s, agentId);
  }
}

/** Resolves once `agentId`'s row here says it runs elsewhere, on `to` when given (the watcher has started its leave then), or after `ms`. */
function rowLeft(s: RuntimeServices, agentId: string, to: string | undefined, ms: number): Promise<void> {
  return new Promise<void>((resolve) => {
    const finish = () => { clearTimeout(timer); off(); resolve(); };
    const off = s.bus.on('agent.upserted', (agent) => { if (agent.id === agentId && wentTo(s, agentId, to)) queueMicrotask(finish); });
    const timer = setTimeout(finish, ms);
    (timer as { unref?: () => void }).unref?.();
  });
}

/** Whether the agent runs on another PC now: on `to` when given. */
const wentTo = (s: RuntimeServices, agentId: string, to: string | undefined): boolean => { const home = homeElsewhere(s, agentId); return Boolean(home) && (!to || home === to); };

/**
 * agents.handover from the PC the agent went to: answered when this PC's leave of it is done (its row may still be on its
 * way), with the notes that still waited for the agent here – they leave this PC with the answer (review L4), so only the PC
 * the agent runs on now gets them; any other hears no, and asks again while it is owed one. So does one that no longer
 * listens (too late, given up or gone): nothing leaves this PC then.
 */
export async function serveHandover(s: RuntimeServices, params: unknown, from?: string, signal?: AbortSignal): Promise<{ ok: boolean; notes?: string[]; splits?: SplitsWire; orders?: SettledWire; reads?: ReadsWire[] }> {
  const agentId = (params as { agentId?: unknown } | undefined)?.agentId;
  if (typeof agentId !== 'string' || !s.org.get(agentId)) return { ok: false };
  // Konrad 26.11.2026: an employee's PC asks only for an agent this company moved there
  if (from && linkOf(new DevicesRepo(s.db).get(from))?.kind === 'employee' && s.org.get(agentId)?.deviceId !== from) return { ok: false };
  const left = async () => {
    if (!wentTo(s, agentId, from)) await rowLeft(s, agentId, from, SERVE_MS);
    await state.get(s)?.leaves.get(agentId);
    return true;
  };
  if (!await within(left(), SERVE_MS, false) || signal?.aborted || (from && !s.devices.online(from))) return { ok: false };
  if (!homeElsewhere(s, agentId)) return { ok: true }; // it runs here after all: its notes stay
  if (!wentTo(s, agentId, from)) return { ok: false };
  const link = from ? linkOf(new DevicesRepo(s.db).get(from)) : undefined;
  const person = link?.kind === 'employee' ? link.personId : undefined;
  const page = (params as { page?: unknown }).page;
  const reads = readsOut(s, agentId, person, undefined, page);
  if (page !== undefined) return { ok: true, reads }; // continuations consume no notes
  const kv = new KvRepo(s.db);
  const line = waitingLine(kv, agentId); // this PC's own move line is about this PC: it stays out
  kv.delete(NOTE_NS, agentId);
  const notes = takeRepairNotes(s, agentId, MAIN_THREAD)
    .filter((note) => note !== line && (person === undefined || !isMovedReadNote(note))).slice(-NOTES);
  const splits = splitsOf(s, agentId);
  const orders = settledOut(s, agentId);
  return { ok: true, reads, ...(notes.length ? { notes } : {}), ...(splits ? { splits } : {}), ...(orders ? { orders } : {}) };
}

/**
 * Watches every agent's PC (agent.upserted – a tool, the app, a synced row) and reacts when it left this PC or
 * came here; answers agents.handover on `mesh` (the PCs of the company's CEOs, and an employee's); `sync` brings the other
 * PC's lines (without it they count as here). Returns the off switch.
 */
export function startMoves(s: RuntimeServices, options: { mesh?: { register(method: string, handler: PeerHandler, kinds?: readonly LinkKind[]): void }; sync?: Pick<DeviceSync, 'pull' | 'onPulled'> } = {}): () => void {
  const { sync } = options;
  if (sync) stateOf(s).pull = (peer) => sync.pull(peer);
  const seen = new Map<string, { device: string; here: boolean }>();
  const look = (agent: Agent) => {
    const self = selfId(s.db);
    return { device: agent.deviceId && agent.deviceId !== self ? agent.deviceId : '', here: !homeElsewhere(s, agent.id) };
  };
  try { for (const agent of s.org.list()) seen.set(agent.id, look(agent)); } catch (error) { s.log.warn('agents\' PCs not read', { error: String(error) }); }
  for (const [agentId, { here }] of seen) if (!here) stopForMove(s, agentId); // this PC went down before its leave was done
  const offOnline = s.bus.on('device.upserted', (device) => {
    if (device.self) return;
    if (device.status === 'online') askOwed(s, device.id);
    else peerGone(s, device.id);
  });
  const offPulled = sync?.onPulled((peer) => askOwed(s, peer)); // what waited only for that PC's lines comes now
  askOwed(s);
  const off = s.bus.on('agent.upserted', (agent) => {
    const before = seen.get(agent.id);
    const now = look(agent);
    seen.set(agent.id, now);
    if (!before || before.device === now.device) return; // new, or its PC is the same
    if (!before.here && !now.here) announceWakes(s, agent.id); // from one other PC to another: its waiting wakes go to the new one
    else if (before.here === now.here) return;
    else if (before.here) void leaveHere(s, agent.id, now.device);
    else void arriveHere(s, agent.id, before.device);
  });
  options.mesh?.register(HANDOVER_METHOD, (params, from, signal) => serveHandover(s, params, from, signal), ['ceo', 'coceo', 'employee']); // 26.11.2026: an employee's PC an agent moved to
  return () => { off(); offOnline(); offPulled?.(); for (const agentId of [...stateOf(s).held.keys()]) unhold(s, agentId); };
}
