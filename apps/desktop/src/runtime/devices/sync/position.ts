// Where this device is in another one's change list (pull.ts), kept per device in kv: the place, that list's id, what is
// asked for again by its key, and whether the first run through it is still going on.
// Owns: that record, what a pull starts with and goes on with after each answer. Never: asks another device or writes what it sent (pull.ts, apply.ts).

import type { FilePage } from './after-files.ts';
import { SHORT } from './agent-setup.ts';
import { withdrawnAt } from './employee.ts';
import type { Entry } from './feed.ts';
import { PLAN_PERSON } from './plan-person.ts';
import { plansToAsk, wordOf } from '../../accounts/only-me.ts';
import type { Db } from '../../db/database.ts';
import type { UserEntry } from '../../numbers/types.ts';
import type { KvRepo } from '../../store/kv.ts';
import type { ChatsPlace } from './chats-first.ts';
import { CALLS_CLEARED, CLEARED_LIST } from './kinds/calls-cleared.ts';
import type { Peer, Wire } from './kinds/kind.ts';
import type { LackingCards } from './lacking-cards.ts';
import type { Page } from './serve.ts';

/** kv: where this device is in another's list (by its mesh id), with overflow under cards/<peer>/<id> and retry/<peer>/<batch>. */
export const POSITION_NS = 'sync.pos';

/**
 * `ownRow`: that PC was asked once for its own devices row by its key (3.1.25 follow-up). Up to 0.3.75 a CEO's PC left a
 * member's row out when its agents switch had changed, and its position went past it – that PC never sends it again by itself.
 * `cleared`: that PC was asked once for the calls the person took out of their list (1.1.33), `terms`: once for who accepted
 * the terms. An app from before these kinds passed over their lines, and its position went past them.
 * `deviceUse`: ask once for the person's own device note, withheld by serve.ts from older clients.
 * `back`: a CEO's PC read a member's list from the start once with the app that takes a to-do off when they took it back
 * (3.1.55). One before it refused those removals, also from a member's PC that had the new app already.
 * `agentSetup`: asked this CEO for the agents received without settings while a member.
 * `planTurn`: after a change of person ask for plans left on other PCs, even ones whose last change was made here.
 * `plans`: another PC of the same person was asked once for the plans whose choice an older app passed over (only-me.ts).
 * `partial`: a scan on either PC was still outstanding; reaching the last ordinary row is not a completed load.
 * `scan`: batches of file keys that arrived during a local scan (after-files.ts).
 * `chats`: how far that PC's chats are here, which go ahead of this position (chats-first.ts). `others`: a round through them
 * has ended and the other lines have the next answer (chats-run.ts), so they move on however much is written meanwhile –
 * kept here, as a link may break after every answer, until a run has started with them (othersNext).
 * `batches`: the numbers of the batches in which more to ask for again waits (afterPage).
 */
export interface Position { partial?: true; scan?: [head: number, tail: number]; after: number; epoch: string; retry: Array<[string, string]>; first: boolean; batches?: [head: number, tail: number]; ownRow?: true; cleared?: true; terms?: true; back?: true; deviceUse?: true; plans?: true; planTurn?: number; agentSetup?: boolean; chats?: ChatsPlace; others?: true }

/**
 * A run starts with the other lines, and their turn is used up: when that answer never comes, the run after it starts with
 * the chats again. Written into what is saved: the marks positionOf set are saved with an answer only.
 */
export function othersNext(kv: KvRepo, peer: string, at: number): void {
  const saved = kv.get<Position>(POSITION_NS, peer);
  if (saved?.others) kv.set(POSITION_NS, peer, { ...saved, others: undefined } satisfies Position, at);
}

/** Whether what waits to be asked for again of `peer`'s PC still is. */
const stillAsked = (own: UserEntry | undefined, peer: Peer) => ([kind]: readonly [string, string]): boolean =>
  // A page waiting at a change of role can still name agents from that one-time request (agentSetup).
  kind !== 'agents' || own?.role !== 'ceo' || peer.user.role !== 'member';

/**
 * What a pull from `peer` starts with. One an older app saved asks by key, along with the rest, for what that app passed
 * over, the terms for each of `people` (the users' ids); the marks are saved with the answer, so a call that fails asks
 * again. One request takes a page of them, the rest waits for the next (pull.ts). `own`: whose PC this is.
 */
export function positionOf(kv: KvRepo, peer: Peer, people: readonly string[], own: UserEntry | undefined, db: Db): Position {
  const saved: Position = kv.get<Position>(POSITION_NS, peer.id) ??
    { after: 0, epoch: '', retry: [], first: true, ownRow: true, cleared: true, terms: true, back: true, deviceUse: true, plans: true };
  const asks: Position['retry'] = [];
  // A role change normally restarts the other CEO's list (serve.ts epochFor). Ask by key too:
  // an earlier app can already be past those rows, or this PC itself made their last change.
  const agentSetup = own?.role === 'ceo' && peer.user.role === 'ceo';
  if (agentSetup && !saved.agentSetup && saved.epoch) {
    for (const { id } of db.all<{ id: string }>("SELECT id FROM feed WHERE kind = 'agents' AND h GLOB ?", [SHORT + '*'])) asks.push(['agents', id]);
  }
  const turn = kv.get<number>(PLAN_PERSON, 'turn');
  if (turn && saved.planTurn !== turn && own && peer.user.role === 'ceo') {
    if (own.role === 'ceo') {
      for (const line of db.all<Entry>("SELECT * FROM feed WHERE kind = 'accounts' AND gone = 1")) {
        if (withdrawnAt(db, line) !== undefined) asks.push(['accounts', line.id]);
      }
    }
    for (const row of db.all<{ id: string; h: string }>("SELECT id, h FROM feed WHERE kind = 'accounts' AND l < 0")) {
      const holder = wordOf(row.h)?.ref;
      if (holder ? holder === own.ref && own.n === peer.user.n : own.role === 'ceo') asks.push(['accounts', row.id]);
    }
  }
  if (!saved.ownRow && peer.user.role !== 'ceo') asks.push(['devices', String(peer.device.n)]);
  if (!saved.cleared) asks.push([CALLS_CLEARED, CLEARED_LIST]); // another person's PC, or one without the unit, answers nothing for it
  if (!saved.terms) for (const ref of people) asks.push(['terms', ref]);
  if (!saved.plans && peer.user.n === own?.n) for (const id of plansToAsk(db)) asks.push(['accounts', id]);
  if (!saved.deviceUse && own?.role === 'ceo' && peer.user.role === 'ceo') asks.push(['settings', 'profile.deviceUse']);
  const again = !saved.back && own?.role === 'ceo' && peer.user.role !== 'ceo';
  return { ...saved, agentSetup, ...(turn ? { planTurn: turn } : {}), ...(again ? { after: 0 } : {}), ownRow: true, cleared: true, terms: true, back: true, deviceUse: true, plans: true, retry: [...asks, ...saved.retry.filter(stillAsked(own, peer))] };
}

/** Never advance past a row without also saving every card we still need, including those beyond the next request. */
export function savePage(db: Db, was: Position, page: Page, failed: Position['retry'], options: {
  kv: KvRepo; at: number; most: number; lacking: LackingCards; own: UserEntry | undefined; from: Peer; chatsFirst?: boolean; scanning: boolean; held: Wire[]; files: FilePage;
}): { next: Position; done: boolean } {
  const { kv, at, most, lacking, own, from, chatsFirst } = options;
  return db.tx(() => {
    const result = afterPage(was, options.files.ordinary, failed, {
      kv, at, most, lacking, chatsFirst: chatsFirst || options.files.batch, peer: from.id, samePerson: own?.n === from.user.n, still: stillAsked(own, from),
    });
    options.files.save(result.next, at, most, options.held, failed);
    if (result.next.scan || options.scanning || page.scanning) result.next.partial = true;
    else if (result.done) delete result.next.partial; // a scan can uncover more than one page: wait for all of them
    kv.set(POSITION_NS, from.id, result.next, at);
    return result;
  });
}

/** The failed and skipped lines have first claim on the next request. When they do not all fit (including a link to
 *  the rest of a long note), take one earlier batch first and keep the overflow in request-sized batches, in order.
 *  An answer with chats leaves the place in the list as it is, and what was asked for by key comes with the ordinary
 *  lines: all of it is asked for again, and what the chats add waits behind it. Even an ordinary answer to such
 *  a request (no chat missing or an older app) must leave the keys held back for the next request (`deferred`).
 *  Called in the same transaction that saves the position and any cards a row names. */
export function afterPage(was: Position, page: Page, failed: Position['retry'], options: {
  kv: KvRepo; peer: string; at: number; most: number; lacking: LackingCards; samePerson: boolean; chatsFirst?: boolean; still?: ReturnType<typeof stillAsked>;
}): { next: Position; done: boolean } {
  const { kv, peer, at, most, lacking, samePerson, still = () => true } = options;
  const chats = page.chats || undefined; // null: an ordinary answer, no chat is missing
  const skipped = (Array.isArray(page.skipped) ? page.skipped : []).filter(Array.isArray).map(([kind, key]) => [String(kind), String(key)] as [string, string]);
  const keyOf = (index: number) => `retry/${encodeURIComponent(peer)}/${index}`;
  let [head, tail] = was.batches ?? [0, 0];
  const deferred = !!chats || (!!options.chatsFirst && was.retry.length > 0);
  const pending = deferred ? [...was.retry] : was.retry.slice(most); // what the request did not hold: asks made once (positionOf), a restart with a smaller request size
  for (let took = false; !deferred && head < tail && !(took && pending.length); took = true) { // a batch with nothing to ask any more gives its turn to the next
    const key = keyOf(head++);
    pending.push(...(kv.get<Position['retry']>(POSITION_NS, key) ?? []).filter(still));
    kv.delete(POSITION_NS, key);
  }
  const fresh = new Map([...failed, ...skipped].map((pair) => [JSON.stringify(pair), pair] as const));
  const lines = [...new Map([...pending.map((pair) => [JSON.stringify(pair), pair] as const), ...fresh]).values()];
  // Queue missing cards with the other retries before paging. Even a full page of permanent failures must give them a turn.
  const cards = lacking.next(page.rows, lines, most, at, samePerson);
  lines.push(...cards.retry);
  for (let i = most; i < lines.length; i += most) kv.set(POSITION_NS, keyOf(tail++), lines.slice(i, i + most), at);
  const next: Position = {
    ...was, retry: lines.slice(0, most),
    ...(chats ? { chats, others: chats.next ? undefined : true } : { chats: was.chats?.epoch === page.epoch ? was.chats : undefined, others: deferred ? true : undefined, after: page.next, epoch: page.epoch, first: was.first && page.more }),
  };
  if (head < tail) next.batches = [head, tail]; else delete next.batches;
  if (deferred) return { next, done: false };

  // Make progress through earlier batches (even cards that have since arrived). Repeated failures alone must back off.
  const progressed = cards.retry.length > 0 || cards.drained || (pending.length > 0 && !failed.length && !skipped.length);
  // A full request can leave no room to move along the feed. A continuation with a new offset is progress;
  // every requested line coming straight back as failed/skipped is not, even when there are newer lines behind it.
  const stuck = was.retry.length > 0 && was.retry.every((pair) => fresh.has(JSON.stringify(pair)));
  return { next, done: (!page.more || stuck) && page.next === was.after && page.epoch === was.epoch && !progressed };
}
