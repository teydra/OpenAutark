// A sign-out becomes work (B-047 D10). accounts/failure.ts reports a plan account agents use that was just found
// signed out (once per sign-out – by an agent turn, by a helper call or, B-091, by the account check itself through
// the account service this one is attached to, watch()); then
// - while another account can still run an agent: ONE task "Sign in to <label> again" for the origin Manager
//   (else any manager, else an agent in computer mode), chat-free (B-054: a task needs no chat; no 1:1, no hidden
//   work chat – the run is on the task, origin system "Account signed out"):
//   accounts.sign_in starts the official CLI sign-in, the agent finishes the page itself, and only a password,
//   2FA code or another check only the person can pass becomes a prepared to-do;
// - with no usable account left (nobody could run that task), no agent to give it to, or after MAX_PER_DAY
//   tasks for the account within a day (a sign-in that keeps failing): a real, chat-free to-do for the person on
//   the Tasks page ("Sign in in Settings › Models"), which the task lifecycle notifies once.
// The work closes itself: an account.upserted that shows the account usable again completes the open task or
// to-do as the system (verified by the account state); the account removed or switched off cancels it.
// 0.3.20 (Konrad #830): a new account is on all the person's PCs, so a sign-out is found on one of them – both the task and the
// to-do name the PC (the notes; the title stays the same, so the other PCs' checks still find the one open work).
// 3.1.167 (09.12.2026): after this PC starts, wakes or is online again, a sign-out it finds waits for the login sync of the
// linked PCs that share the plan – up to SYNC_WAIT_MS, or until each of them sent its claim (devices/sync/apply.ts: all it
// had is here, its newer login among it). A linked PC that refreshed the plan while this one slept brings the login within
// a minute or two; before, each plan got its task and woke an agent for nothing. Then the account is checked once more
// (after the check the login's write queued) and the work is created only while it is still signed out. Without a linked
// PC sharing the plan, and outside that window, the work comes at once as before. The wait is in memory: a restart is a start.
// A linked PC that looks offline still counts for the whole wait (Vera 09.12.2026): right after a wake, offline cannot be told
// from not linked again yet, so filtering by online would end the wait exactly when the login is still on its way.
// State: kv namespace 'relogin', per account { taskId, times } (the open work and the creation times of the day).
// Owns: choosing who does the sign-in, creating and closing that work, the cap, its wait for the login sync after a start or
// wake. Never: types a password, reads
// tokens or CLI homes, starts a sign-in itself (accounts.sign_in does, on the agent's call), creates a second
// open task for the same account (also none beside one a linked CEO PC made – B-091: each PC's check finds the
// sign-out), creates a chat for the work, or throws into the turn that found the sign-out.

import { HUMAN_ID, SYSTEM_ID } from '../../shared/ids.ts';
import { forUnnamedWork, isManager } from '../../shared/model/agent-kind.ts';
import { ORIGINS, type Origin } from '../../shared/model/origin.ts';
import type { Account } from '../../shared/model/providers.ts';
import { restsNow, type Agent } from '../../shared/model/org.ts';
import type { TaskView } from '../../shared/model/tasks.ts';
import type { RuntimeServices } from '../contracts.ts';
import type { ReloginService } from '../contracts/relogin.ts';
import { isUsableState } from '../../shared/model/plan-roles.ts';
import { attachRelogin, turnAccounts } from './failure.ts';
import { cleanLabel } from '../context/setup-facts.ts';
import { severalCeos } from '../company/rules.ts';
import { KvRepo } from '../store/kv.ts';
import { DueTimer } from '../people/due-timer.ts';
import { realTimers, type Timers } from '../flow/timers.ts';
import { planPeers } from '../devices/sync/plan-peers.ts';
import { keptTo } from './only-me.ts';

export const RELOGIN_NS = 'relogin';
/** Sign-in tasks for one account within DAY_MS before the person gets the to-do instead. */
export const MAX_PER_DAY = 3;
const DAY_MS = 24 * 3600_000;
/** 3.1.167: how long after a start, a wake or the net coming back a sign-out waits for the login sync of the linked PCs. */
export const SYNC_WAIT_MS = 3 * 60_000;
const OPEN: ReadonlySet<TaskView['status']> = new Set(['open', 'waiting']);
/** Why the sign-in work exists (both the agent's task and the person's to-do). */
export const RELOGIN_ORIGIN: Origin = { source: ORIGINS.system.source, label: 'Account signed out' };

interface Entry { taskId?: string; times: number[] }

const PROVIDERS: Record<string, string> = { codex: 'Codex', claude: 'Claude Code' };
const providerName = (account: Account): string => PROVIDERS[account.provider] ?? account.provider;
const labelOf = (account: Account): string => cleanLabel(account.label, account.email);
/** Its name and its provider; once where they are the same. */
const fullName = (account: Account): string => (labelOf(account) === providerName(account) ? labelOf(account) : `${labelOf(account)} (${providerName(account)})`);
/** The CEO who keeps the plan to themselves beside other CEOs; undefined: the plan is no secret among those who see the work. */
const keeper = (s: RuntimeServices, account: Account): string | undefined => (s.numbers && severalCeos(s.numbers) ? keptTo(account) : undefined);
/** The plan as the team's work may name it: one a CEO keeps to themselves goes by its provider, as every CEO's PC has the work. */
const inWork = (s: RuntimeServices, account: Account): Account => (keeper(s, account) ? { ...account, label: providerName(account), email: undefined } : account);

export function signInTaskTitle(account: Account): string {
  return `Sign in to ${labelOf(account)} again`;
}

/** 0.3.20 (Konrad #830): the PC that found the sign-out – a login on all the person's PCs is signed out on a PC, so the work names it. */
function pcLine(pc: string | undefined): string {
  return pc ? ` on ${pc}` : '';
}

/** The agent task's notes: what happened and the way through (no procedure beyond the tool and the boundary). `pc`: the PC that found the sign-out. */
export function agentNotes(account: Account, pc?: string): string {
  return [
    `${fullName(account)} was signed out${pcLine(pc)}, so agents cannot use it until it is signed in again.`,
    `accounts.sign_in with account "${account.id}" starts the official ${providerName(account)} sign-in on this PC${pc ? ` (${pc})` : ''}; it opens the sign-in page in this PC's default browser. I finish what I can there myself (screen tools, or a colleague in browser or computer mode).`,
    'I sign it in myself, like any work the person gives me: a stored login from the secrets catalog (by its secret:// handle, never its value), a two-factor code from the authenticator app on the linked phone where the person allowed it. Only a step that really only the person can do becomes a short, prepared to-do for them (tasks.save for the person), saying what I already tried – they can also finish it from their phone in Settings › Models.',
    'This task closes itself as soon as the account works again.',
  ].join('\n');
}

export function humanNotes(account: Account, why: 'no_account' | 'no_agent' | 'capped', pc?: string): string {
  const reason = why === 'no_account' ? 'No other model account can run the team right now, so the agents wait for it.'
    : why === 'capped' ? `The team tried to sign it in again ${MAX_PER_DAY} times today without success.`
      : 'No agent can take over the sign-in right now.';
  return `${fullName(account)} was signed out${pcLine(pc)}. ${reason} Sign in again in Settings › Models${pc ? ` on ${pc}` : ''} – from your phone too; it takes a minute. This to-do closes itself once the account works again.`;
}

/** This PC's name for the work (undefined where the PCs cannot be read). */
function pcName(s: RuntimeServices): string | undefined {
  try { return s.devices.self().name || undefined; } catch { return undefined; }
}

export class Relogin implements ReloginService {
  private readonly services: () => RuntimeServices;
  /** 3.1.167: when this PC last started, woke or came online; the linked PCs whose claim arrived since; the sign-outs waiting for them. */
  private backAt = 0;
  private readonly claims = new Set<string>();
  private readonly held = new Set<string>();
  private readonly timer: DueTimer;

  constructor(deps: { services: () => RuntimeServices; timers?: Timers }) {
    this.services = deps.services;
    this.timer = new DueTimer(deps.timers ?? realTimers, () => this.services().clock.now(), () => this.release());
  }

  signedOut(account: Account): void {
    const s = this.services();
    try {
      if (this.waits(s, account)) {
        if (!this.held.has(account.id)) s.log.info('sign-in work waits for the login sync', { accountId: account.id });
        this.held.add(account.id);
        this.timer.arm(this.backAt + SYNC_WAIT_MS);
        return;
      }
      this.create(s, account);
    } catch (error) {
      s.log.warn('sign-in work not created', { accountId: account.id, error: String(error) });
    }
  }

  /** 3.1.167: all the linked PC `peer` had is here now (main.ts, from the sync's pulls). */
  claimed(peer: string): void {
    this.claims.add(peer);
    if (this.held.size) this.release();
  }

  /** 3.1.167: this PC started, woke or is online again – a sign-out found now waits for the linked PCs' login sync. */
  private back(): void {
    this.backAt = this.services().clock.now();
    this.claims.clear();
    if (this.held.size) this.timer.arm(this.backAt + SYNC_WAIT_MS);
  }

  /** Whether a sign-out of `account` found now waits: within SYNC_WAIT_MS of the start or wake, a linked PC sharing the plan has not sent its claim yet. */
  private waits(s: RuntimeServices, account: Account): boolean {
    if (s.clock.now() >= this.backAt + SYNC_WAIT_MS) return false;
    let peers: string[] = [];
    try { peers = planPeers(s.db, account); } catch { /* no device table: no linked PC */ }
    return peers.some((peer) => !this.claims.has(peer));
  }

  /** The held sign-outs whose wait ended: checked once more (after the check a login that arrived queued), then the work while still signed out. */
  private release(): void {
    const s = this.services();
    for (const id of [...this.held]) {
      const account = s.accounts.get(id);
      if (account && this.waits(s, account)) continue;
      this.held.delete(id);
      if (account) void this.recheck(s, account);
    }
    if (this.held.size) this.timer.arm(this.backAt + SYNC_WAIT_MS); else this.timer.stop();
  }

  private async recheck(s: RuntimeServices, account: Account): Promise<void> {
    try { await s.accounts.checkNow?.(account.id); } catch { /* the check's own failure: the state as it stands decides */ }
    try { this.create(s, s.accounts.get(account.id) ?? account); } catch (error) {
      s.log.warn('sign-in work not created', { accountId: account.id, error: String(error) });
    }
  }

  /**
   * Closes the work when an account becomes usable again, removed or switched off, and attaches this service to the
   * runtime's account service (failure.ts attachRelogin: helper calls report their sign-outs here too); returns the
   * unsubscribe function.
   */
  watch(): () => void {
    const s = this.services();
    this.backAt = s.clock.now(); // the start: what the linked PCs refreshed meanwhile is on its way
    const offs = [
      s.bus.on('account.upserted', (account) => this.settle(account)),
      s.bus.on('account.removed', ({ id }) => { this.held.delete(id); this.cancel(id, 'The account was removed.'); }),
    ];
    try {
      const off = s.host?.onPower((event) => { if (event === 'resume' || event === 'online') this.back(); });
      if (off) offs.push(off);
    } catch { /* a host without power events */ }
    offs.push(() => this.timer.stop());
    if (s.accounts && typeof s.accounts === 'object') offs.push(attachRelogin(s.accounts, this));
    return () => { for (const off of offs.splice(0)) off(); };
  }

  /** The account's open sign-in work, if any (tests and the tool's answer). */
  openWork(accountId: string): TaskView | undefined {
    const s = this.services();
    const id = this.entry(s, accountId)?.taskId;
    const task = id ? s.tasks.get(id) : undefined;
    return task && OPEN.has(task.status) ? task : undefined;
  }

  private create(s: RuntimeServices, account: Account): void {
    // one open sign-in task per account – also one a linked CEO PC made (its monitor finds the same sign-out; tasks travel, this kv not)
    // a plan without its own name in the work: another CEO's may read the same, so only work with its id counts, or a to-do of its own person
    const owner = keeper(s, account);
    const linked = s.db.get(`SELECT 1 FROM tasks WHERE source_label = ? AND title = ? AND status IN (${[...OPEN].map(() => '?').join(', ')})
      ${owner ? "AND (instr(notes, ?) > 0 OR (assignee_kind = 'human' AND coalesce(assignee_id, ?) = ?))" : ''}`,
      [RELOGIN_ORIGIN.label, signInTaskTitle(inWork(s, account)), ...OPEN, ...(owner ? [`"${account.id}"`, HUMAN_ID, owner] : [])]);
    if (this.openWork(account.id) || linked) return;
    // the account's newest state decides: a plan that is only at its limit (cooling) or already signed in again needs no sign-in
    const fresh = s.accounts.get(account.id);
    if (fresh && (fresh.state !== 'needs_login' || fresh.enabled === false)) return;
    const now = s.clock.now();
    const times = (this.entry(s, account.id)?.times ?? []).filter((at) => now - at < DAY_MS);
    // 0.3.19 (owner 23.11.2026): an account at its limit, cooling or running on extra usage is still signed in – it runs the
    // team again at its reset, so it counts; only enabled turn accounts that are signed out or failing do not (before: isHealthy,
    // so at 12:37 a plan at its weekly limit read as "No other model account can run the team" and the person got the to-do)
    const otherUsable = turnAccounts(s.accounts.list()).some((other) => other.id !== account.id && isUsableState(other));
    const agent = otherUsable && times.length < MAX_PER_DAY ? signInAgent(s) : undefined;
    const why = !otherUsable ? 'no_account' : times.length >= MAX_PER_DAY ? 'capped' : 'no_agent';
    const key = `relogin:${account.id}:${now}:${times.length}`; // one task per sign-out (a repeat of the same call finds it)
    const task = agent ? this.agentTask(s, account, agent, key) : this.humanTodo(s, account, why, key);
    this.save(s, account.id, { taskId: task.id, times: [...times, now] });
  }

  private agentTask(s: RuntimeServices, account: Account, agent: Agent, clientId: string): TaskView {
    return s.tasks.create({
      origin: RELOGIN_ORIGIN, title: signInTaskTitle(inWork(s, account)), notes: agentNotes(inWork(s, account), pcName(s)),
      assigneeKind: 'agent', assigneeId: agent.id, priority: 1, createdBy: SYSTEM_ID, clientId,
    });
  }

  private humanTodo(s: RuntimeServices, account: Account, why: 'no_account' | 'no_agent' | 'capped', clientId: string): TaskView {
    // The task lifecycle notifies the person of a new to-do (kind 'todo', naming it) – no second notification.
    return s.tasks.create({
      origin: RELOGIN_ORIGIN, title: signInTaskTitle(inWork(s, account)), notes: humanNotes(inWork(s, account), why, pcName(s)),
      assigneeKind: 'human', ...(keeper(s, account) ? { assigneeId: keeper(s, account) } : {}), createdBy: SYSTEM_ID, clientId,
    });
  }

  private settle(account: Account): void {
    const s = this.services();
    try {
      if (account.enabled === false) { this.held.delete(account.id); this.cancel(account.id, 'The account was switched off.'); return; }
      // signed in again closes the work – also while that plan is at its limit (before: only once it had quota left, so the
      // to-do of a plan signed in again but at its weekly limit stayed open for days)
      if (!isUsableState(account)) return;
      this.held.delete(account.id); // signed in again while it waited for the sync: no work
      const task = this.openWork(account.id);
      if (!task) return;
      s.tasks.finish(task.id, {
        status: 'done', summary: `${labelOf(inWork(s, account))} works again.`,
        evidence: [{ kind: 'check', label: `Account state: ${account.state}` }],
      }, SYSTEM_ID);
      this.save(s, account.id, { times: this.entry(s, account.id)?.times ?? [] });
    } catch (error) {
      s.log.warn('closing the sign-in work failed', { accountId: account.id, error: String(error) });
    }
  }

  private cancel(accountId: string, note: string): void {
    const s = this.services();
    try {
      const task = this.openWork(accountId);
      if (task) s.tasks.finish(task.id, { status: 'dropped', summary: note }, SYSTEM_ID);
      if (task) this.save(s, accountId, { times: this.entry(s, accountId)?.times ?? [] });
    } catch (error) {
      s.log.warn('cancelling the sign-in work failed', { accountId, error: String(error) });
    }
  }

  private entry(s: RuntimeServices, accountId: string): Entry | undefined {
    return new KvRepo(s.db).get<Entry>(RELOGIN_NS, accountId);
  }

  private save(s: RuntimeServices, accountId: string, entry: Entry): void {
    new KvRepo(s.db).set(RELOGIN_NS, accountId, entry, s.clock.now());
  }
}

/** Who signs in: the origin manager (no manager of its own), else any manager (agent-kind.ts), else an agent in computer mode, else the first active agent; a double only when it is the last one. */
export function signInAgent(s: Pick<RuntimeServices, 'org'>): Agent | undefined {
  const all = s.org.list();
  const active = forUnnamedWork(all.filter((agent) => !agent.archivedAt && !restsNow(agent)));
  return active.find((agent) => isManager(agent, all) && !agent.managerId)
    ?? active.find((agent) => isManager(agent, all))
    ?? active.find((agent) => agent.mode === 'computer')
    ?? active[0];
}
