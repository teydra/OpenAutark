// Where this device is in another one's change list (pull.ts), kept per device in kv: the place, that list's id, what is
// asked for again by its key, and whether the first run through it is still going on.
// Owns: that record, and what a pull starts with. Never: asks another device or writes what it sent (pull.ts, apply.ts).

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
import type { Peer } from './kinds/kind.ts';
import type { Page } from './serve.ts';

/** kv: where this device is in another's list (by its mesh id), and what another has of this one (by its number). */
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
 * `chats`: how far that PC's chats are here, which go ahead of this position (chats-first.ts). `others`: a round through them
 * has ended and the other lines have the next answer (chats-run.ts), so they move on however much is written meanwhile –
 * kept here, as a link may break after every answer, until a run has started with them (othersNext).
 */
export interface Position { after: number; epoch: string; retry: Array<[string, string]>; first: boolean; ownRow?: true; cleared?: true; terms?: true; back?: true; deviceUse?: true; plans?: true; planTurn?: number; agentSetup?: boolean; chats?: ChatsPlace; others?: true }

/**
 * A run starts with the other lines, and their turn is used up: when that answer never comes, the run after it starts with
 * the chats again. Written into what is saved: the marks positionOf set are saved with an answer only.
 */
export function othersNext(kv: KvRepo, peer: string, at: number): void {
  const saved = kv.get<Position>(POSITION_NS, peer);
  if (saved?.others) kv.set(POSITION_NS, peer, { ...saved, others: undefined } satisfies Position, at);
}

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
  // A page waiting at a change of role can still name agents from that one-time request.
  const retry = own?.role === 'ceo' && peer.user.role === 'member' ? saved.retry.filter(([kind]) => kind !== 'agents') : saved.retry;
  return { ...saved, agentSetup, ...(turn ? { planTurn: turn } : {}), ...(again ? { after: 0 } : {}), ownRow: true, cleared: true, terms: true, back: true, deviceUse: true, plans: true, retry: [...asks, ...retry] };
}

/**
 * The position once an answer's lines are written. `failed`: those that did not work here; they are asked for again by
 * their key, like those the other PC could not read. An answer with chats leaves the place in the list as it is.
 */
export function moved(position: Position, page: Page, failed: Position['retry'], pageSize: number): Position {
  const skipped = (Array.isArray(page.skipped) ? page.skipped : []).filter(Array.isArray).map(([kind, key]) => [String(kind), String(key)] as [string, string]);
  const retry = (asked: Position['retry']) => [...asked, ...failed, ...skipped].slice(0, 20 * pageSize);
  if (page.chats) return { ...position, chats: page.chats, others: page.chats.next ? undefined : true, retry: retry(position.retry) }; // what was asked for by key comes with the ordinary lines
  return { ...position, chats: position.chats?.epoch === page.epoch ? position.chats : undefined, others: undefined, after: page.next, epoch: page.epoch, retry: retry(position.retry.slice(pageSize)), first: position.first && page.more };
}
