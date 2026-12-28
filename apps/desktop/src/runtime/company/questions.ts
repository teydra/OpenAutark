// The questions of asks.ts on this PC (28.12.2026): who is asked about now, their lines on the clients, and what Keep and Remove set going.
// Owns: Keep, for a device on hold too (held-view.ts), and which lines go to the clients again. Never: judges a word or signs anything.

import type { Bus } from '../bus.ts';
import type { Clock } from '../contracts.ts';
import type { Db } from '../db/database.ts';
import { DevicesRepo } from '../devices/repo.ts';
import type { Numbers } from '../numbers/types.ts';
import type { Removal } from '../../shared/company/index.ts';
import { asksOf, keepAsked, mayAsk, removeAsked, type Ask, type AskDeps } from './asks.ts';
import { tiesHere } from './heard.ts';
import { keepHeld } from './held-view.ts';
import type { CompanyState } from './state.ts';

export interface QuestionDeps {
  db: Db;
  bus: Bus;
  clock: Clock;
  state: CompanyState;
  /** This device's own key (base64url). */
  selfKey: string;
  numbers(): Numbers | undefined;
  /** The device's line goes to the clients again. */
  show(deviceId: string): void;
  /** A person at this very device says that it was not removed: it goes on here. */
  backHere(): void;
  mergedAway(key: string): boolean;
  /** The device is in the list by a decision made here (index.ts letIn). */
  letIn(key: string): void;
  /** Signed here, dated back on purpose: the device is out as of `at`. */
  takeOut(key: string, at: number): void;
  /** Something changed: the listeners and the linked devices hear it. */
  changed(): void;
}

export class Questions {
  private readonly deps: QuestionDeps;
  /** Who a person was asked about, by the last look (show). */
  private asked = new Map<string, string>();
  constructor(deps: QuestionDeps) { this.deps = deps; }

  private asking(numbers: Numbers): AskDeps {
    const { db, selfKey, clock } = this.deps;
    return { db, numbers, selfKey, now: clock.now(), merged: (key) => this.deps.mergedAway(key) };
  }

  /** Everyone a person is asked about here, by key. */
  all(): Map<string, Ask> {
    const numbers = this.deps.numbers();
    return numbers ? asksOf(this.asking(numbers)) : new Map();
  }

  /** The question about the device with this key; a hold of origin.ts has its own. */
  of(key: string | undefined): Ask | undefined {
    const numbers = this.deps.numbers();
    return numbers && key && !tiesHere(numbers).has(key) && mayAsk(this.asking(numbers), key) ? asksOf(this.asking(numbers)).get(key) : undefined;
  }

  /** Keep, for a device that waits here or that a person is asked about. */
  keep(key: string | undefined): void {
    const { state, letIn, takeOut } = this.deps;
    const numbers = this.deps.numbers();
    const ask = this.of(key);
    keepHeld(numbers, this.deps.selfKey, key, (kept) => {
      if (ask) keepAsked({ ...this.asking(numbers!), bringBack: (one) => this.bringBack(one), takeOut, from: (one) => state.from(one), letIn }, ask);
      else letIn(kept);
      if (state.settle(numbers!)) this.deps.changed();
      this.show();
    }, ask !== undefined);
  }

  /** Remove, before this PC signs that the device is out. */
  leaveOut(key: string): void {
    const ask = this.of(key);
    if (ask) removeAsked(this.asking(this.deps.numbers()!), ask);
  }

  /**
   * The removals a PC showed that is not let in here (its hello, unchecked). It proved nothing, so each counts as told by its signer.
   * Of one that speaks against a removal kept here a person is asked – also on a PC that was taken out itself.
   */
  async hear(values: readonly unknown[]): Promise<void> {
    let news = 0;
    // `words`: none beside it, so it is its signer's own word; once it counts (state.ts settle) what came in with that device waits as for any other
    for (const value of values) news += await this.deps.state.hearContrary([value], { from: (value as Partial<Removal> | null)?.by, words: [] });
    if (news) this.deps.changed();
    this.show();
  }

  /** The line of each device a person is asked about from now on, or no more, goes to the clients again: the row itself did not change. */
  show(): void {
    const numbers = this.deps.numbers();
    if (!numbers) return;
    const asks = new Map([...this.all()].map(([key, ask]) => [key, JSON.stringify(ask)]));
    const moved = [...new Set([...asks.keys(), ...this.asked.keys()])].filter((key) => asks.get(key) !== this.asked.get(key));
    this.asked = asks;
    for (const key of moved) { const ref = numbers.deviceByKey(key)?.ref; if (ref) this.deps.show(ref); }
  }

  /** A device that was out is in the list again by a person's word: its removal is forgotten here, and its row is in use. This very one: its mark goes. */
  private bringBack(key: string): void {
    this.deps.state.forget(key);
    if (key === this.deps.selfKey) return this.deps.backHere();
    const repo = new DevicesRepo(this.deps.db);
    const record = repo.list({ includeRevoked: true }).find((one) => one.publicKey === key && !one.self);
    if (!record) return;
    repo.patch(record.id, { status: 'offline', revokedAt: undefined });
    const n = this.deps.numbers()?.deviceByKey(key)?.n;
    if (n !== undefined) this.deps.bus.emit('numbers.changed', { list: 'devices', n });
    this.deps.show(record.id);
  }
}
