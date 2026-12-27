// A plan's limit readings as a kind of the version-vector sync (identity-sync P6b; owner 22.11.2026: the Codex plan's
// usage stood greyed out on the PC where the agent worked – "es macht ja gar keinen Sinn, dass es ausgegraut ist … das
// kann er direkt abrufen von dem PC"). A limit is the plan's, not a device's: one unit per plan account – its windows,
// resets, paid extra usage and the time it was read (accounts/monitor.ts, each device with its own CLI and login) –, so
// whichever device read it last has the plan's current numbers and every device that shares the plan (access.ts planShared)
// shows them; greyed out ("stale reading") then means no device of the company read the plan lately. The merge rule is in the write: the
// newest reading time wins – an arriving reading's time is turned into this device's clock by the link's measured offset
// (link-quality.ts; a clock behind never loses, one far ahead counts as now) and replaces the one here only when it is
// newer; one read here later stays and travels with this device's next reading (no re-stamp: two clocks' offsets never
// meet exactly, so sending it back could go to and fro).
// Owns: the reading unit and that rule. Never: a login, a token, a state or a cooling time (each device's own), or a
// reading of a plan kept on its device.

import type { RuntimeServices } from '../../../contracts.ts';
import type { Account, AccountLimits, LimitWindow, ResetCredit } from '../../../../shared/model/providers.ts';
import { readsUsage } from '../../../../shared/model/plan-roles.ts';
import { linkQuality } from '../../link-quality.ts';
import type { Kind, State } from './kind.ts';
import { finite } from '../../basics.ts';

/** A reading from a clock ahead of this one by more than this counts as read now (it never stays "newest" for good). */
const AHEAD_MS = 60_000;

/** One reading as it is checked. */
export interface Reading { account: string; limits: AccountLimits }

const short = (value: unknown, max = 200): value is string => typeof value === 'string' && value.length > 0 && value.length <= max;

function windowOf(value: unknown): LimitWindow | undefined {
  const w = value as LimitWindow;
  if (!w || !short(w.name, 64) || !finite(w.windowMinutes) || !finite(w.usedPercent) || (w.resetsAt !== undefined && !finite(w.resetsAt))) return undefined;
  return { name: w.name, windowMinutes: w.windowMinutes, usedPercent: Math.min(100, Math.max(0, w.usedPercent)), ...(w.resetsAt !== undefined ? { resetsAt: w.resetsAt } : {}) };
}

function creditOf(value: unknown): ResetCredit | undefined {
  const c = value as ResetCredit;
  if (!c || !short(c.id) || (c.title !== undefined && !short(c.title)) || (c.expiresAt !== undefined && !finite(c.expiresAt))) return undefined;
  return { id: c.id, ...(c.title !== undefined ? { title: c.title } : {}), ...(c.expiresAt !== undefined ? { expiresAt: c.expiresAt } : {}) };
}

/** The reading as this device stores it, or undefined when anything in it is not a reading. */
export function readingOf(value: unknown, now: number): Reading | undefined {
  const item = value as Reading;
  const limits = item?.limits;
  if (!item || !short(item.account) || !limits || !finite(limits.readAt) || !Array.isArray(limits.windows) || limits.windows.length > 20) return undefined;
  const windows = limits.windows.map(windowOf);
  if (windows.some((w) => !w)) return undefined;
  const { overageUntil } = limits; // 24.12.2026 (3.1.81): dropped until then, so the other devices' cost lock did not know of the extra usage
  if (overageUntil !== undefined && !finite(overageUntil)) return undefined;
  let resets: AccountLimits['resets'];
  if (limits.resets !== undefined) {
    const r = limits.resets;
    if (!r || !finite(r.available) || (r.credits !== undefined && (!Array.isArray(r.credits) || r.credits.length > 20))) return undefined;
    const credits = r.credits?.map(creditOf);
    if (credits?.some((c) => !c)) return undefined;
    resets = { available: Math.max(0, Math.round(r.available)), ...(credits ? { credits: credits as ResetCredit[] } : {}) };
  }
  return { account: item.account, limits: { windows: windows as LimitWindow[], readAt: Math.min(limits.readAt, now + AHEAD_MS), ...(resets ? { resets } : {}), ...(overageUntil !== undefined ? { overageUntil } : {}) } };
}

/** A plan whose readings travel: it has a reading and is a plan (who gets them: plan-peers.ts). */
export const isSharedPlan = (account: Account | undefined): account is Account & { limits: AccountLimits } =>
  Boolean(account?.limits) && readsUsage(account!.provider);

export function readingsKind(s: RuntimeServices): Kind {
  return {
    name: 'readings',
    read: (id) => {
      const account = s.accounts.get(id);
      if (!isSharedPlan(account)) return undefined;
      const { stale: _stale, partial: _partial, ...limits } = account.limits;
      return { limits } as unknown as State;
    },
    has: (id) => Boolean(s.accounts.get(id)),
    keys: () => s.accounts.list().filter(isSharedPlan).map((account) => account.id),
    write: (id, state, ctx) => {
      const account = s.accounts.get(id);
      if (!account || !readsUsage(account.provider)) return; // no such plan here (a twin of one here): nothing to show
      const offset = linkQuality(ctx.from.id)?.offsetMs ?? 0; // that device's clock, NTP-style from the pings
      const read = readingOf({ account: id, limits: state.limits }, ctx.s.clock.now() + offset);
      if (!read) throw new Error('not a reading');
      const limits = { ...read.limits, readAt: read.limits.readAt - offset };
      if ((account.limits?.readAt ?? -Infinity) >= limits.readAt) return; // read here later: it stays
      s.accounts.updateLimits(id, limits);
    },
    drop: () => {}, // a reading is never removed elsewhere
    emit: () => {}, // updateLimits announces the account
    events: [['account.upserted', false]],
  };
}
