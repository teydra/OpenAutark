// No turn without a usable account – one handler for the whole runtime, one wait (30.11.2026: 91 % of failed turns were
// "no usable account", run again and again on a plan used up for hours).
// Owner 30.11.2026: "the runtime does all of it when a subscription is used up, not the chats – the AI keeps running and
// starts again by itself the moment it works again; it never really aborts." So the dispatcher asks this gate before it
// claims an agent's wakes or starts a part on a split lane: would the router find a route for it now (routing/router.ts
// choose – its model or one that stands in, the accounts, the cost lock)? Closed: nothing is claimed – the wakes stay due,
// the agent is held. The wait shows as a status that names the model and why (STATUS.md, root/status.ts; the `open` list of
// agent.activity, rpc/handlers/org.ts openWorkOf) – `changed` has it sent – and, since 22.12.2026 (2.1.112), as one calm
// line in the chat where a person waits for the answer (held-line.ts).
// The one listener: an account upserted or removed, the models, the settings or an agent changed, or the one timer at the
// moment the route's error says it goes on – every held agent that can run then is handed back to the dispatcher at once.
// A services record without accounts or a catalog (a test harness, a runtime still building) never holds.
// Owns: the held agents, why they wait, that listener and timer. Never: claims or changes a wake, or polls.

import type { RuntimeServices } from '../contracts.ts';
import { engineFor } from '../accounts/candidates.ts';
import type { HeldWork } from '../../shared/api/events.ts';
import { keyRefused, type Account } from '../../shared/model/providers.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { turnAccountUsable } from '../accounts/failure.ts';
import { paidAllowed, PAID_FALLBACK_OFF } from '../accounts/paid-lock.ts';
import { companyPlansOnly } from '../routing/company-plans.ts';
import { choose } from '../routing/router.ts';
import { backAt, pausedOnly } from '../routing/unfit.ts';
import { GENERAL_MODE } from '../modes/service.ts';
import { MAIN_THREAD } from '../../shared/model/origin.ts';
import { sayHeld } from './held-line.ts';
import { SessionStore } from './sessions.ts';
import { DueTimer } from '../people/due-timer.ts';
import type { Timers } from '../flow/timers.ts';
import { realTimers } from '../flow/timers.ts';

declare module '../contracts.ts' {
  interface Dispatcher {
    /** Would the router find a route for `agentId` now (dispatch-gate.ts)? A split part that met an outage waits only while it would not. */
    accountsUsable?(agentId: string): boolean;
    /** 08.12.2026: why `agentId`'s due work waits at the gate now; undefined: none of it does. */
    heldWork?(agentId: string): HeldWork | undefined;
  }
}

type Waiting = NonNullable<ReturnType<typeof choose>['waiting']>;

/** Why the router would find no route for `agentId` now; undefined: it would, or there is nothing to read (never hold then). */
function blocked(s: RuntimeServices, agentId: string): Waiting | undefined {
  if (!s.accounts || !s.catalog) return undefined;
  try {
    const agent = s.org.get(agentId) ?? ({ id: agentId, name: agentId } as Parameters<typeof choose>[1]['agent']);
    // a catalog not read yet: the router reads it when the turn starts, so any healthy account is enough
    if (!s.catalog.list().length && turnAccountUsable(companyPlansOnly(s, agent).accounts.list(), s.clock.now())) return undefined;
    let on: string | undefined;
    try { on = new SessionStore(s.db).newest(agentId, MAIN_THREAD)?.model; } catch { on = undefined; }
    return choose(s, { agent, mode: GENERAL_MODE, ...(on ? { on } : {}) }).waiting;
  } catch (error) {
    // the router's own refusal (a company agent with no company plan on here) holds it; anything unreadable does not
    return error instanceof WorkforceError ? { error, models: [] } : undefined;
  }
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
    this.offs = [bus.on('account.upserted', check), bus.on('account.removed', check), bus.on('models.updated', check), bus.on('settings.updated', check), bus.on('agent.upserted', check)];
  }

  stop(): void {
    for (const off of this.offs.splice(0)) off();
    this.timer.stop();
    this.held.clear();
  }

  /** Would the router find a route for `agentId` now? */
  usable(agentId: string): boolean {
    return !blocked(this.services(), agentId);
  }

  /** May `agentId` start a turn now? False holds it: its wakes stay due, and it is handed back once it has a route. */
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

  /** Why `agentId`'s due work waits here, on which tasks, and when it goes on by itself; undefined: nothing of it waits. */
  waits(agentId: string): HeldWork | undefined {
    if (!this.held.has(agentId)) return undefined;
    const s = this.services();
    const waiting = blocked(s, agentId);
    if (!waiting) return undefined;
    const now = s.clock.now();
    const due = s.wakes.list(agentId).filter((wake) => wake.claimedAt === undefined && wake.dueAt <= now);
    if (!due.length) return undefined;
    const { error, models } = waiting;
    const taskIds = [...new Set(due.flatMap((wake) => (wake.taskId ? [wake.taskId] : [])))];
    const until = error.retryAfterMs !== undefined ? now + error.retryAfterMs : undefined;
    let accounts: Account[] = [];
    try { accounts = s.accounts.list(); } catch { /* the reason alone */ }
    const paid = !paidAllowed(s.settings) && error.details?.reason === PAID_FALLBACK_OFF;
    const connected = models.filter((model) => model.available);
    // 09.12.2026 (task 3.4.32): an account that only pauses for a few minutes after an error is slow or busy, not "no model"
    const busy = !paid && connected.length > 0 && pausedOnly(backAt({ accounts: { list: () => accounts } }, connected, now), now);
    // no model is connected because a server on this PC (Ollama …) does not answer – "not running", the person starts it
    const stopped = !paid && !connected.length ? accounts.find((account) => account.enabled && account.state === 'unreachable') : undefined;
    // 10.12.2026 (task 24.4.82): nothing frees an account by itself and a provider refused a key – the line says so and offers a new one
    const refused = !paid && until === undefined ? accounts.find((account) => account.enabled && keyRefused(account) && engineFor(account.provider)) : undefined;
    return {
      why: paid ? `Waiting for ${models.find((model) => model.id === error.details?.waitingFor)?.name ?? models[0]?.name ?? 'a model'}: only paid use could run it, and it is switched off.` : error.message, taskIds,
      ...(refused ? { keyRefused: { accountId: refused.id, name: refused.label?.trim() || refused.provider, auth: refused.auth as 'api_key' | 'env' } } : {}),
      ...(until !== undefined ? { until } : {}), ...(paid ? { paid: true as const } : {}), ...(busy ? { busy: true as const } : {}),
      ...(stopped ? { notRunning: stopped.label?.trim() || stopped.provider } : {}),
    };
  }

  /** Says it once, after the caller is through; not after stop(). */
  private tell(): void {
    if (this.telling) return;
    this.telling = true;
    queueMicrotask(() => {
      this.telling = false;
      if (!this.offs.length) return;
      sayHeld(this.services(), [...this.held].flatMap((agentId) => { const held = this.waits(agentId); return held ? [{ agentId, held }] : []; }));
      this.changed();
    });
  }

  /** The one listener: an event or the timer – whoever of the held can run now goes back to the dispatcher. */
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

  /** One timer at the moment the first held agent goes on by itself; none: an event ends the wait. */
  private arm(): void {
    const s = this.services();
    const now = s.clock.now();
    let at: number | undefined;
    for (const id of this.held) {
      const retry = blocked(s, id)?.error.retryAfterMs;
      if (retry !== undefined && (at === undefined || now + retry < at)) at = now + retry;
    }
    this.timer.arm(at);
  }
}
