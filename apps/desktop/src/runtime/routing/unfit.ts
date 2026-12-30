// Why a model cannot run now, from its accounts: which plan is used up or paused until when, which is signed out,
// failing or switched off ("Codex used up until 18 Nov 08:26 · Claude Code, Claude Code 2 switched off"), and when the
// first of them is back. F28/F02 (16.11.2026): a fixed sentence read as wrong while plans with quota left were off.
// Owns: these texts and times. Never: routes, or changes state.

import type { RuntimeServices } from '../contracts.ts';
import type { AccountService } from '../contracts/models.ts';
import { keyRefused, type Account, type ModelInfo } from '../../shared/model/providers.ts';
import { excerpt } from '../../shared/text/chat-names.ts';
import { engineFor } from '../accounts/candidates.ts';
import { cleanLabel, holdOf } from '../accounts/plan-hold.ts';
import { LIMIT_COOLDOWN_MS } from '../accounts/failure.ts';
import { includedAgainAt } from '../accounts/paid-lock.ts';
import { profileZone, stampText } from '../context/time.ts';

export const NO_MODEL_MESSAGE = 'No model is connected. Add an account in Settings → Models.';
/** Models are connected, but the company excludes them all (policies.ts excludes). */
export const EXCLUDED_MESSAGE = 'Every connected model is excluded for this company. Add another account in Settings → Models.';
/** Models fit, but every account that could run them is limited: an outage that heals itself. */
export const LIMITED_MESSAGE = 'Every account that can run a suitable model is limited right now.';
/** D8 (B-080): every fitting account only cools for a few minutes after a provider error - no used-up window. */
export const PAUSED_MESSAGE = 'Every account that can run a suitable model is paused for a few minutes after a provider error.';

/** What these helpers read of the services: the account list. */
type AccountList = { accounts: Pick<AccountService, 'list'> };

/**
 * When the models' accounts are back: the earliest moment an enabled one is free again (cooling over, a used-up window
 * reset; with `included`, a plan's included quota back). `limited`: that one waits for a used-up window, not a cooling.
 */
export function backAt(s: AccountList, models: readonly ModelInfo[], now: number, included = false): { until?: number; limited: boolean } {
  let accounts: Account[] = [];
  try { accounts = s.accounts.list().filter((account) => account.enabled); } catch { /* accounts that cannot be read: no time known */ }
  let until: number | undefined;
  let limited = false;
  for (const model of models) {
    for (const account of accounts) {
      if (account.provider !== model.provider || (model.accounts.length && !model.accounts.includes(account.id))) continue;
      const hold = holdOf(account, now, model.model);
      const back = Math.max(hold?.until ?? 0, included ? includedAgainAt(account, now, model.model) ?? 0 : 0);
      if (back <= now || (until !== undefined && back >= until)) continue;
      until = back;
      limited = hold?.limited ?? true;
    }
  }
  return { ...(until !== undefined ? { until } : {}), limited };
}

/** D8: only a short cooling after a provider error - "a few minutes" stays true. */
export function pausedOnly(back: { until?: number; limited: boolean }, now: number): boolean {
  return !back.limited && back.until !== undefined && back.until - now <= LIMIT_COOLDOWN_MS;
}

/** F28: names shown per group of the reason; the rest as "+N". */
const MAX_NAMES = 3;
/** F28: groups in the reason; accounts in further groups count as "+N more". */
const MAX_GROUPS = 4;
const STATE_GROUPS = ['key refused', 'signed out', 'failing', 'not running', 'switched off'] as const;

/**
 * Why nothing runs, from the accounts - soonest first: the enabled accounts of the fitting `models` that wait, then every
 * account with a chat engine that is signed out, failing its check or switched off. An account free for one of the models
 * (left out in this turn) explains nothing. Undefined when no account explains it. `own`: only the accounts that serve
 * these models - why this one cannot run, not what else is off.
 */
export function accountsReason(s: AccountList & Pick<RuntimeServices, 'settings'>, models: readonly ModelInfo[], now: number, own = false): string | undefined {
  let accounts: Account[] = [];
  try { accounts = s.accounts.list().filter((account) => !own || models.some((model) => account.provider === model.provider && (!model.accounts.length || model.accounts.includes(account.id)))); } catch { return undefined; }
  const zone = profileZone(s);
  const timed = new Map<string, { at: number; labels: string[] }>();
  const states = new Map<string, { rank: number; labels: string[] }>();
  for (const account of accounts) {
    if (!engineFor(account.provider)) continue; // media-only accounts run no turn
    const clean = cleanLabel(account.label ?? '', account.email); // read in chats too: never an e-mail address
    const label = excerpt(clean === 'unnamed' ? account.provider : clean, 32);
    const state = !account.enabled || account.state === 'disabled' ? 'switched off' : keyRefused(account) ? 'key refused' : account.state === 'needs_login' ? 'signed out' : account.state === 'error' ? 'failing' : account.state === 'unreachable' ? 'not running' : undefined;
    if (state) {
      const why = state === 'failing' ? account.checkMessage?.replace(/\.$/, '') : undefined;
      const what = why ? `${state}: ${why}` : state;
      const group = states.get(what) ?? { rank: STATE_GROUPS.indexOf(state), labels: [] };
      group.labels.push(label);
      states.set(what, group);
      continue;
    }
    const wait = waitOf(account, models, now);
    if (!wait) continue;
    const key = `${wait.reserve ? 'at its reserve' : wait.used ? 'used up' : 'paused'} until ${stampText(wait.at, zone, now)}`;
    const group = timed.get(key) ?? { at: wait.at, labels: [] };
    group.labels.push(label);
    timed.set(key, group);
  }
  const groups = [
    ...[...timed].sort((a, b) => a[1].at - b[1].at).map(([what, group]) => ({ what, labels: group.labels })),
    ...[...states].sort((a, b) => a[1].rank - b[1].rank).map(([what, group]) => ({ what, labels: group.labels })),
  ];
  if (!groups.length) return undefined;
  const names = (labels: string[]) => `${labels.slice(0, MAX_NAMES).join(', ')}${labels.length > MAX_NAMES ? ` +${labels.length - MAX_NAMES}` : ''}`;
  const shown = groups.slice(0, MAX_GROUPS).map((group) => `${names(group.labels)} ${group.what}`);
  const more = groups.slice(MAX_GROUPS).reduce((sum, group) => sum + group.labels.length, 0);
  return [...shown, ...(more ? [`+${more} more`] : [])].join(' · ');
}

/** When `account` runs one of `models` again; undefined = it is free for one now, or runs none of them. */
function waitOf(account: Account, models: readonly ModelInfo[], now: number): { at: number; used: boolean; reserve?: true } | undefined {
  let wait: { at: number; used: boolean; reserve?: true } | undefined;
  for (const model of models) {
    if (model.provider !== account.provider || (model.accounts.length && !model.accounts.includes(account.id))) continue;
    const hold = holdOf(account, now, model.model);
    if (!hold) return undefined;
    if (wait && hold.until >= wait.at) continue;
    wait = { at: hold.until, used: !pausedOnly(hold, now), reserve: hold.reserve };
  }
  return wait;
}
