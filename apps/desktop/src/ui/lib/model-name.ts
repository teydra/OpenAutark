// A model's short name as the composer's model chip, the working line and the model tag under a message say
// it: the catalog's name (models.list) without the vendor word ("Claude Opus 5.5" → "Opus 5.5", chat/live-text.ts
// shortModelName), else the id's last segment ("codex:gpt-6" → "gpt-6"). F05 (owner 12.11.2026): where it runs –
// the catalog's source ("Codex", "Claude Code", a connection's name; ModelInfo.source) – so the same name from two
// sources reads apart: the agent's "Now" row, a Work card and the activity log's turns. 23.1.47:
// the composer's picker is no such place – one row per model (pickerRows,
// the catalog's copies of one provider model id across accounts and engines), Autark picks the account.
// Owns: the catalog lookups and the picker rows. Never: loads the catalog (the store's loadModels does).

import type { Account, ModelInfo } from '../../shared/model/providers.ts';
import { blockedUntil, inOverage } from '../../shared/model/account-order.ts';
import { accountCharge } from '../../shared/model/charge.ts';
import { quotaResetAt } from '../../shared/model/plan-quota.ts';
import { isUsableState } from '../../shared/model/plan-roles.ts';
import { models } from './store.ts';
import { shortModelName } from '../chat/live-text.ts';
import { resetClock } from './limits.ts';
import { accountChip } from '../settings/providers.ts';

const infoOf = (id: string) => models.value.find((model) => model.id === id || model.model === id);

export function modelShortName(id: string | undefined): string | undefined {
  if (!id) return undefined;
  const info = infoOf(id);
  return (info && shortModelName(info.name ?? '')) || (info?.model ?? id.split(':').pop());
}

/** F05: where a catalog model runs ("Codex", "Claude Code", a connection's name); undefined when the catalog does not say. */
export function modelSource(id: string | undefined): string | undefined {
  return id ? infoOf(id)?.source : undefined;
}

/** F05: a model's name with its source after it – "Opus 5.5 · Claude Code"; the name alone without a known source. */
export function nameWithSource(name: string, id: string | undefined): string {
  const source = modelSource(id);
  return name && source ? `${name} · ${source}` : name;
}

/** 23.1.47: the model a pick names – a stored pick is the provider model id; an older chat's full catalog id reads as its model. */
export function pickedModel(id: string, list: readonly ModelInfo[] = models.value): string {
  return list.find((model) => model.id === id)?.model ?? id;
}

/** One row of the composer's model picker: a model once, whichever accounts and engines run it. */
export interface PickerRow {
  /** The provider model id ("claude-opus-5-5") of a copy that can run – what a pick stores; routing takes the account. */
  model: string;
  name: string;
  /** Its catalog entries, in catalog order (one per account or engine). */
  copies: ModelInfo[];
  /** An older version of its family (models/order.ts). */
  newer: boolean;
  /** Every account of it is turned off: the picker shows it only when searched or picked. */
  off?: boolean;
  /** Why no account can run it now ("Used up until 14:00", or an account's Settings chip: "Sign-in needed" …); undefined when one can. */
  wait?: string;
}

/**
 * 23.1.47: the catalog as picker rows – the copies of one model (the same provider model id, or the same shown name) are one
 * row, at the first copy's place; a model without a name is keyed and shown by its model id. A row waits when no copy can run now, by the router's own account rules
 * (shared/model/account-order.ts; `paidUse` false: no account that bills per use, runtime accounts/paid-lock.ts): the
 * earliest reset of a used-up one, else a sign-in is needed, else paid use is off, else what is wrong with an account that
 * is on, else – every account switched off (`off`: the picker lists it only when searched – 12.12.2026, the person
 * switched it off, five grey rows were noise) – why it is off. An account
 * this connection does not see counts as able to run (a missing reading proves no outage).
 * 12.12.2026 (3.1.263): within current and within older versions, rows that can run come first; a waiting row says an
 * account's Settings chip (settings/providers.ts accountChip), "Unavailable" only when no account tells.
 */
export function pickerRows(list: readonly ModelInfo[], accounts: readonly Account[], now: number, paidUse = true): PickerRow[] {
  const rows: PickerRow[] = [];
  const seen = new Map<string, PickerRow>();
  for (const info of list) {
    const name = shortModelName(info.name ?? '');
    const keys = [`id ${info.model}`, ...(name ? [`name ${name.toLowerCase()}`] : [])];
    let row = keys.map((key) => seen.get(key)).find(Boolean);
    if (!row) rows.push(row = { model: info.model, name: name || info.model, copies: [], newer: Boolean(info.newer) });
    row.copies.push(info);
    for (const key of keys) seen.set(key, row);
  }
  const byId = new Map(accounts.map((account) => [account.id, account]));
  for (const row of rows) {
    let back: number | undefined;
    let signedOut: string | undefined;
    let paidOff = false;
    let broken: string | undefined;
    let offChip: string | undefined;
    const runs = (account: Account | undefined, model: string) => {
      if (!account) return true;
      if (!isUsableState(account)) {
        if (account.enabled) broken ??= accountChip(account, now);
        else offChip ??= accountChip(account, now);
        if (account.enabled && account.state === 'needs_login') signedOut ??= accountChip(account, now);
        return false;
      }
      if (!paidUse && accountCharge(account) === 'paid') { paidOff = true; return false; }
      // a plan on its extra usage costs money too: used up while paid use is off
      const until = blockedUntil(account, now, model) ?? (!paidUse && inOverage(account, now, model) ? quotaResetAt(account.limits, now, model) : undefined);
      if (until !== undefined) back = Math.min(back ?? Infinity, until);
      return until === undefined;
    };
    // every account is asked (no early exit), so the earliest reset is the one named
    const able = row.copies.filter((info) => {
      const can = info.accounts.map((id) => runs(byId.get(id), info.model));
      return info.available && (!can.length || can.includes(true));
    });
    if (able.length) row.model = able[0].model;
    else {
      row.off = row.copies.every((info) => info.accounts.length > 0 && info.accounts.every((id) => byId.get(id)?.enabled === false));
      row.wait = back !== undefined ? `Used up until ${resetClock(back, now)}` : signedOut ?? (paidOff ? 'Paid use is off'
        : (row.off ? offChip : broken) ?? 'Unavailable');
    }
  }
  // stable: the catalog's order stays inside each of the four groups
  return rows.sort((a, b) => Number(a.newer) - Number(b.newer) || Number(Boolean(a.wait)) - Number(Boolean(b.wait)));
}
