// Einfach-Runde 2 point 3 (30.11.2026): no turn without a usable account – one handler for the whole runtime, one wait.
// The logs of 23.–30.11. counted 413 of 455 "turn failed" (91 %) as "no usable account": company-2's morning round woke 11
// agents at 06:00 on a plan used up until 15:59 and ran 11 failing turns again at 06:02, 06:06, 06:14 and 06:30; one agent
// of company-5 tried a mail 151 times in three days, 30 minutes apart. The dispatcher claimed first and only routing threw;
// four ways then waited (chat redelivery, the task watcher, split holds, the chat-free formula), three with a tracker of
// account changes of their own.
// Owner 30.11.2026: "the runtime does all of it when a subscription is used up, not the chats – the AI keeps running and
// starts again by itself the moment it works again; it never really aborts." So the dispatcher asks this gate before it
// claims an agent's wakes or starts a part on a split lane: could routing take an account now (accounts/failure.ts
// turnAccountUsable with the catalog's models – what the pool takes; a company agent on an employee's PC sees only its
// company's plans, routing/company-plans.ts)? Closed: nothing is claimed – the wakes stay due, the agent is held. No line
// goes to the person (no Paused line, no failed bubble): the wait shows as a status – STATUS.md's engine lines say which
// plan is used up until when and how much work waits (root/status.ts). The one listener: an account upserted or removed,
// the models updated, or the one timer at the moment the first account is free again by itself (turnAccountFreeAt) – every
// held agent that can run then is handed back to the dispatcher at once (it pumps it and fires the split lanes).
// A services record without accounts or a catalog (a test harness, a runtime still building) never holds.
// The cost lock (accounts/paid-lock.ts, main 0.3.27): while paid use is off, a pay-per-use key or a plan past its included
// quota is no account here, as in the pool – the turn would only be refused – so the agent is held; switching paid use on
// (settings.updated) and a new reading that shows included quota again (account.upserted) end that wait. It replaces the
// paid-on hooks main gave the chat redelivery, the task watcher's retry wakes and the split holds, which all wait here now.
// Owns: the held agents, that listener and timer. Never: claims or changes a wake, routes, writes into a chat, or polls.

import type { RuntimeServices } from '../contracts.ts';
import type { Account, ModelInfo } from '../../shared/model/providers.ts';
import { turnAccountFreeAt, turnAccountUsable } from '../accounts/failure.ts';
import { paidAllowed, paidCause } from '../accounts/paid-lock.ts';
import { companyPlansOnly } from '../routing/company-plans.ts';
import { DueTimer } from '../people/due-timer.ts';
import type { Timers } from '../flow/timers.ts';
import { realTimers } from '../flow/timers.ts';

declare module '../contracts.ts' {
  interface Dispatcher {
    /** Einfach-Runde 2 point 3: could routing take an account for `agentId` now (dispatch-gate.ts)? A split part that met an outage waits only while it cannot. */
    accountsUsable?(agentId: string): boolean;
  }
}

interface Reading { accounts: Account[]; models: ModelInfo[] }

/** What routing would see for `agentId`; undefined: no accounts or catalog to read (never hold then). */
function reading(s: RuntimeServices, agentId: string): Reading | undefined {
  if (!s.accounts || !s.catalog) return undefined;
  let models: ModelInfo[];
  try { models = s.catalog.list(); } catch { return undefined; }
  let view: RuntimeServices;
  try { view = companyPlansOnly(s, s.org.get(agentId) ?? { id: agentId, name: agentId }); } catch { return { accounts: [], models }; } // a company agent with no company plan on here
  try { return { accounts: view.accounts.list(), models }; } catch { return undefined; }
}

export class AccountGate {
  private readonly services: () => RuntimeServices;
  private readonly open: (agentIds: string[]) => void;
  private readonly timer: DueTimer;
  private readonly held = new Set<string>();
  private offs: Array<() => void> = [];

  /** `open`: these held agents can run now (the dispatcher pumps them and fires the split lanes). */
  constructor(services: () => RuntimeServices, open: (agentIds: string[]) => void, timers: Timers = realTimers) {
    this.services = services;
    this.open = open;
    this.timer = new DueTimer(timers, () => this.services().clock.now(), () => this.check());
  }

  start(): void {
    if (this.offs.length) return;
    const { bus } = this.services();
    const check = () => this.check();
    this.offs = [bus.on('account.upserted', check), bus.on('account.removed', check), bus.on('models.updated', check), bus.on('settings.updated', check)];
  }

  stop(): void {
    for (const off of this.offs.splice(0)) off();
    this.timer.stop();
    this.held.clear();
  }

  /** Could routing take an account for `agentId` now? */
  usable(agentId: string): boolean {
    const s = this.services();
    const read = reading(s, agentId);
    if (!read) return true;
    const now = s.clock.now();
    const free = paidAllowed(s.settings);
    return turnAccountUsable(read.accounts, now, read.models, (account, model) => free || paidCause(account, now, model) === undefined);
  }

  /** May `agentId` start a turn now? False holds it: its wakes stay due, and it is handed back once an account can run it. */
  allows(agentId: string): boolean {
    if (this.usable(agentId)) return true;
    if (!this.held.has(agentId)) {
      this.held.add(agentId);
      this.services().log.info('work held: no account can run a turn', { agentId });
    }
    this.arm();
    return false;
  }

  /** The one listener: an account or model event, or the timer – whoever of the held can run now goes back to the dispatcher. */
  private check(): void {
    if (!this.held.size) return;
    const ready = [...this.held].filter((id) => this.usable(id));
    for (const id of ready) this.held.delete(id);
    this.arm();
    if (ready.length) {
      this.services().log.info('held work goes on: an account can run a turn', { agents: ready.length });
      this.open(ready);
    }
  }

  /** One timer at the moment the first account of a held agent is free again by itself; none: an event ends the wait. */
  private arm(): void {
    const s = this.services();
    const now = s.clock.now();
    let at: number | undefined;
    for (const id of this.held) {
      const read = reading(s, id);
      const free = read ? turnAccountFreeAt(read.accounts, now, read.models) : undefined;
      if (free !== undefined && (at === undefined || free < at)) at = free;
    }
    this.timer.arm(at === undefined ? undefined : Math.max(at, now));
  }
}
