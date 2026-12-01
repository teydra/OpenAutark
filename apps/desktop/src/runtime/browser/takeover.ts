// Browser co-control: live input gives the latest operator a four-second quiet window. Explicit holds
// (browser to-dos, legacy clients and the real window) keep their hand-back and wake behavior.
// Only the explicit owner flow can keep a submitted password for the vault; automatic input never reads it.
// Owns: browser control and wait deadlines. Never: logs or returns values, or wakes by itself.

import { WorkforceError } from '../../shared/errors.ts';
import { HUMAN_ID } from '../../shared/ids.ts';
import type { BrowserOperator, BrowserTakeover } from '../../shared/model/browser.ts';
import type { RuntimeServices } from '../contracts.ts';
import { registrableDomain } from '../secrets/service.ts';

export const PERSON_USING = 'The person has taken over my browser. I do other work meanwhile; I am woken when they hand it back.';
export const LIVE_QUIET_MS = 4000;
const LIVE_RETRY = 'A person is still using my browser. Retry the remaining browser steps after four seconds without their input.';
export const OWNER_OPERATOR: BrowserOperator = { id: HUMAN_ID };
type Hold = 'live' | 'manual' | 'window';
interface Entry {
  state: BrowserTakeover;
  hold: Hold;
  until?: number;
  timer?: ReturnType<typeof setTimeout>;
  keepPasswords: boolean;
}
const MAX_KEPT = 5;

/** The chat and task of the agent's last browser call (a wake goes there). */
export interface UseContext { conversationId?: string; taskId?: string }
export interface SeenPassword { host: string; value: string }
/** `wake`: a hand back that wakes the agent, or a close while the agent was refused. */
export interface TakeoverEnded { agentId: string; reason: 'hand_back' | 'closed' | 'quiet'; wake: boolean; context?: UseContext; passwords: SeenPassword[] }

export class Takeovers {
  private readonly taken = new Map<string, Entry>();
  private readonly uses = new Map<string, UseContext>();
  private readonly seen = new Map<string, SeenPassword[]>();
  private readonly listeners = new Set<(event: TakeoverEnded) => void>();
  private readonly now: () => number;

  constructor(now: () => number = Date.now) {
    this.now = now;
  }

  state(agentId: string): BrowserTakeover | undefined {
    const on = this.current(agentId);
    return on ? { ...on.state } : undefined;
  }

  active(agentId: string): boolean {
    return Boolean(this.current(agentId));
  }

  /** Only existing explicit owner holds exempt the person's navigation from the agent's site policy. */
  explicitOwner(agentId: string): boolean {
    const on = this.current(agentId);
    return Boolean(on?.keepPasswords && on.state.operator?.id === HUMAN_ID);
  }

  start(agentId: string, operator?: BrowserOperator, hold: Exclude<Hold, 'live'> = 'manual'): boolean {
    const on = this.current(agentId);
    if (on && on.hold !== 'live') return false;
    clearTimeout(on?.timer);
    this.taken.set(agentId, { state: { since: this.now(), waiting: false, ...(operator ? { operator } : {}) },
      hold, keepPasswords: !operator || operator.id === HUMAN_ID });
    return true;
  }

  hideWindow(agentId: string): void {
    if (this.current(agentId)?.hold === 'window') this.end(agentId);
  }

  /** Returns true when the visible operator changed. Only real input (not hovering over the picture) calls this. */
  input(agentId: string, operator: BrowserOperator): boolean {
    const on: Entry = this.current(agentId) ?? { state: { since: this.now(), waiting: false }, hold: 'live', keepPasswords: false };
    const changed = on.state.operator?.id !== operator.id || on.state.operator?.name !== operator.name;
    on.state.operator = operator;
    if (operator.id !== HUMAN_ID) on.keepPasswords = false;
    if (on.hold === 'live') {
      clearTimeout(on.timer);
      on.until = this.now() + LIVE_QUIET_MS;
      on.timer = setTimeout(() => { if (this.taken.get(agentId) === on) this.finish(agentId, on, 'quiet', false); }, LIVE_QUIET_MS);
      on.timer.unref?.();
    }
    this.taken.set(agentId, on);
    return changed;
  }

  private current(agentId: string): Entry | undefined {
    const on = this.taken.get(agentId);
    if (on?.until !== undefined && on.until <= this.now()) {
      this.finish(agentId, on, 'quiet', false);
      return undefined;
    }
    return on;
  }

  private use(agentId: string, use?: UseContext): void {
    if (use && (use.conversationId || use.taskId)) this.uses.set(agentId, use);
  }

  /** An explicit hold keeps its existing refuse-and-wake contract. */
  guard(agentId: string, use?: UseContext): void {
    this.use(agentId, use);
    const on = this.current(agentId);
    if (!on) return;
    if (on.hold !== 'live') on.state.waiting = true;
    throw new WorkforceError('conflict', on.hold === 'live' ? LIVE_RETRY : PERSON_USING, { details: { takeover: true } });
  }

  /** Returns no promise when free. Otherwise resume on hand-back/quiet, within this step's wait budget. */
  pause(agentId: string, use: UseContext | undefined, maxMs: number): Promise<void> | undefined {
    this.use(agentId, use);
    const on = this.current(agentId);
    if (!on) return undefined;
    if (on.hold !== 'live') this.guard(agentId);
    return this.wait(agentId, this.now() + maxMs);
  }

  private async wait(agentId: string, deadline: number): Promise<void> {
    while (this.active(agentId)) {
      if (this.taken.get(agentId)?.hold !== 'live' || this.now() >= deadline) this.guard(agentId);
      await new Promise<void>((resolve) => {
        const done = () => { off(); clearTimeout(timer); resolve(); };
        const timer = setTimeout(done, Math.max(0, deadline - this.now()));
        const off = this.onEnd((event) => { if (event.agentId === agentId) done(); });
      });
    }
  }

  /** A token for one explicit password handoff, invalidated on hand-back or another person's input. */
  passwordHandoff(agentId: string): object | undefined {
    const on = this.current(agentId);
    return on?.keepPasswords ? on : undefined;
  }

  /** Password field values the person sends a form with during the takeover (see the header). */
  keep(agentId: string, host: string, values: readonly string[]): void {
    if (!this.passwordHandoff(agentId) || !host || !values.length) return;
    const kept = (this.seen.get(agentId) ?? []).filter((entry) => !values.includes(entry.value));
    this.seen.set(agentId, [...kept, ...values.map((value) => ({ host, value }))].slice(-MAX_KEPT));
  }

  /** Hand back (`wake` false: a to-do's answer wakes the agent already); false when it was not on. */
  end(agentId: string, wake = true): boolean {
    const on = this.current(agentId);
    if (!on) return false;
    this.finish(agentId, on, 'hand_back', wake && on.hold !== 'live');
    return true;
  }

  private finish(agentId: string, on: Entry, reason: TakeoverEnded['reason'], wake: boolean): void {
    clearTimeout(on.timer);
    this.taken.delete(agentId);
    this.emit({ agentId, reason, wake, context: this.uses.get(agentId), passwords: this.take(agentId) });
  }

  /** The browser closed: a waiting agent is woken; at shutdown nothing happens. */
  forget(agentId: string, reason: 'closed' | 'shutdown'): void {
    const on = this.taken.get(agentId);
    if (on && reason === 'closed') this.finish(agentId, on, reason, on.state.waiting);
    else {
      clearTimeout(on?.timer);
      this.taken.delete(agentId);
      this.take(agentId);
    }
    this.uses.delete(agentId);
  }

  onEnd(listener: (event: TakeoverEnded) => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  private take(agentId: string): SeenPassword[] {
    const seen = this.seen.get(agentId) ?? [];
    this.seen.delete(agentId);
    return seen;
  }

  private emit(event: TakeoverEnded): void {
    for (const listener of [...this.listeners]) { try { listener(event); } catch { /* a listener's failure ends nothing */ } }
  }
}

/** Stores the kept passwords as the agent's secrets "<domain> password" (skipping values the vault holds); returns how many. */
export async function keepPasswords(services: Pick<RuntimeServices, 'secrets' | 'log'>, agentId: string, seen: readonly SeenPassword[]): Promise<number> {
  let kept = 0;
  for (const { host, value } of seen) {
    const domain = registrableDomain(host);
    if (!domain || /^secret:\/\/[\w-]+$/.test(services.secrets.redact(value))) continue;
    if (services.secrets.holding && (await services.secrets.holding(value, agentId)).length) continue;
    await services.secrets.save({
      label: `${domain} password`, kind: 'password', value, source: domain, createdBy: agentId,
      description: `Password the person entered on ${domain} while they had your browser.`,
    });
    kept++;
  }
  if (kept) services.log.info('passwords from a browser takeover kept in the vault', { agentId, count: kept }); // never a value
  return kept;
}

/** Wakes the agent after a hand back (or a close it waited on) in the chat and task of its last browser call. */
export function wakeAfterTakeover(services: Pick<RuntimeServices, 'wakes' | 'log'>, event: TakeoverEnded, kept: number): void {
  const { conversationId, taskId } = event.context ?? {};
  if (!event.wake || (!conversationId && !taskId)) return;
  const note = event.reason === 'hand_back'
    ? 'The person handed my browser back. I take a new browser.snapshot before I go on.'
    : 'My browser closed while the person had it. I open the page again with browser.open, then go on.';
  try {
    services.wakes.wake({
      agentId: event.agentId, reason: taskId ? 'task' : 'message', conversationId, taskId, coalesceKey: `browser-takeover:${event.agentId}`,
      note: kept ? `${note} The password they signed in with is now in the vault (secrets.list).` : note,
    });
  } catch (error) {
    services.log.debug('browser takeover wake failed', { agentId: event.agentId, error: String(error).split('\n')[0] });
  }
}
