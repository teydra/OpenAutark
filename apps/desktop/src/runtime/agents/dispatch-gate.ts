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
// plan is used up until when and how much work waits (root/status.ts), and the windows hear it from here (08.12.2026
// "Working forever": a first task stood as "<agent> has it" with nothing said while its model server was gone,
// since the band asked its own, weaker question – is a model listed?): waits() says why an agent's due work stands here,
// the `open` list of agent.activity carries it (rpc/handlers/org.ts openWorkOf), `changed` has it sent. The one listener: an account upserted or removed,
// the models updated, or the one timer at the moment the first account is free again by itself (turnAccountFreeAt) – every
// held agent that can run then is handed back to the dispatcher at once (it pumps it and fires the split lanes).
// A services record without accounts or a catalog (a test harness, a runtime still building) never holds.
// The cost lock (accounts/paid-lock.ts, main 0.3.27): while paid use is off, a pay-per-use key or a plan past its included
// quota is no account here, as in the pool – the turn would only be refused – so the agent is held; switching paid use on
// (settings.updated) and a new reading that shows included quota again (account.upserted) end that wait. It replaces the
// paid-on hooks main gave the chat redelivery, the task watcher's retry wakes and the split holds, which all wait here now.
// Owns: the held agents, why they wait, that listener and timer. Never: claims or changes a wake, routes, writes into a chat, or polls.

import type { RuntimeServices } from '../contracts.ts';
import { engineFor } from '../accounts/candidates.ts';
import type { HeldWork } from '../../shared/api/events.ts';
import { keyRefused, type Account, type ModelInfo } from '../../shared/model/providers.ts';
import { turnAccountFreeAt, turnAccountUsable } from '../accounts/failure.ts';
import { allApplicablePlansExhausted, paidAllowed, paidCause } from '../accounts/paid-lock.ts';
import { isChatModel } from '../../shared/model/models-uses.ts';
import { companyPlansOnly } from '../routing/company-plans.ts';
import { accountsReason, backAt, LIMITED_MESSAGE, NO_MODEL_MESSAGE, pausedOnly } from '../routing/unfit.ts';
import { DueTimer } from '../people/due-timer.ts';
import type { Timers } from '../flow/timers.ts';
import { realTimers } from '../flow/timers.ts';

declare module '../contracts.ts' {
  interface Dispatcher {
    /** Einfach-Runde 2 point 3: could routing take an account for `agentId` now (dispatch-gate.ts)? A split part that met an outage waits only while it cannot. */
    accountsUsable?(agentId: string): boolean;
    /** 08.12.2026: why `agentId`'s due work waits at the gate now; undefined: none of it does. */
    heldWork?(agentId: string): HeldWork | undefined;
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

/** Why routing could take nothing of `read`, in the router's words (routing/unfit.ts). */
function whyNot(s: RuntimeServices, read: Reading, now: number): string {
  const connected = read.models.filter((model) => model.available);
  return accountsReason({ accounts: { list: () => read.accounts }, settings: s.settings }, connected, now) ?? (connected.length ? LIMITED_MESSAGE : NO_MODEL_MESSAGE);
}

export class AccountGate {
  private readonly services: () => RuntimeServices;
  private readonly open: (agentIds: string[]) => void;
  private readonly timer: DueTimer;
  private readonly held = new Set<string>();
  private offs: Array<() => void> = [];
  private readonly changed: () => void;
  private telling = false;

  /** `open`: these held agents can run now (the dispatcher pumps them and fires the split lanes); `changed`: what waits, or why, may have changed. */
  constructor(services: () => RuntimeServices, open: (agentIds: string[]) => void, timers: Timers = realTimers, changed: () => void = () => undefined) {
    this.services = services;
    this.open = open;
    this.changed = changed;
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
    let exhausted: boolean | undefined;
    const plansExhausted = () => {
      try {
        const scope = companyPlansOnly(s, s.org.get(agentId) ?? { id: agentId, name: agentId }, true);
        // Before claiming a wake there is no RouteRequest. Consider the broad chat set here; routing and send
        // still have to prove exhaustion for the actual turn, even when this coarse readiness gate opens.
        return allApplicablePlansExhausted(scope.accounts.list(), read.models, now, isChatModel);
      } catch { return false; }
    };
    return turnAccountUsable(read.accounts, now, read.models, (account, model) =>
      free || paidCause(account, now, model, !account.prepaidOnly || !(exhausted ??= plansExhausted())) === undefined);
  }

  /** May `agentId` start a turn now? False holds it: its wakes stay due, and it is handed back once an account can run it. */
  allows(agentId: string): boolean {
    if (this.usable(agentId)) return true;
    if (!this.held.has(agentId)) {
      this.held.add(agentId);
      this.services().log.info('work held: no account can run a turn', { agentId });
    }
    this.arm();
    this.tell();
    return false;
  }

  /** Why `agentId`'s due work waits here, on which tasks, and when an account is free again by itself; undefined: nothing of it waits. */
  waits(agentId: string): HeldWork | undefined {
    if (!this.held.has(agentId) || this.usable(agentId)) return undefined;
    const s = this.services();
    const read = reading(s, agentId);
    const now = s.clock.now();
    const due = read ? s.wakes.list(agentId).filter((wake) => wake.claimedAt === undefined && wake.dueAt <= now) : [];
    if (!read || !due.length) return undefined;
    const taskIds = [...new Set(due.flatMap((wake) => (wake.taskId ? [wake.taskId] : [])))];
    const until = turnAccountFreeAt(read.accounts, now, read.models);
    const paid = turnAccountUsable(read.accounts, now, read.models); // an account could run it: only the cost lock keeps it
    const why = paid ? 'Only paid use could run a model, and it is switched off.' : whyNot(s, read, now);
    // 09.12.2026 (task 3.4.32): a model is connected and its account only pauses for a few minutes after an error – slow or busy, not "no model" (the router's own PAUSED test).
    const connected = read.models.filter((model) => model.available);
    const busy = !paid && connected.length > 0 && pausedOnly(backAt({ accounts: { list: () => read.accounts } }, connected, now), now);
    // 09.12.2026: no model is connected because a server on this PC (Ollama …) does not answer – "not running", the person starts it (accounts/failure.ts 'unreachable')
    const stopped = !paid && !connected.length ? read.accounts.find((account) => account.enabled && account.state === 'unreachable') : undefined;
    // 10.12.2026 (task 24.4.82): nothing frees an account by itself and a provider refused a key – the line says so and offers a new one
    const refused = !paid && until === undefined ? read.accounts.find((account) => account.enabled && keyRefused(account) && engineFor(account.provider)) : undefined;
    return { why, taskIds, ...(refused ? { keyRefused: { accountId: refused.id, name: refused.label?.trim() || refused.provider, auth: refused.auth as 'api_key' | 'env' } } : {}), ...(until !== undefined ? { until } : {}), ...(paid ? { paid: true as const } : {}), ...(busy ? { busy: true as const } : {}), ...(stopped ? { notRunning: stopped.label?.trim() || stopped.provider } : {}) };
  }

  /** Says it once, after the caller is through; not after stop(). */
  private tell(): void {
    if (this.telling) return;
    this.telling = true;
    queueMicrotask(() => {
      this.telling = false;
      if (this.offs.length) this.changed();
    });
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
    this.tell();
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
