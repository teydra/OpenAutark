// Owns: composer rows, saved hint matching and read-only account details from the existing catalog.
// Never: infer aliases from labels, choose a route or authorize paid use.
import { catalogNamespace, PROVIDER_NAMES, type Account, type ModelInfo } from '../../shared/model/providers.ts';
import { HINT_ID } from '../../shared/model/model-guide.ts';
import { blockedUntil, inOverage } from '../../shared/model/account-order.ts';
import { accountCharge } from '../../shared/model/charge.ts';
import { quotaResetAt } from '../../shared/model/plan-quota.ts';
import { isUsableState } from '../../shared/model/plan-roles.ts';
import { resetClock } from './limits.ts';
import { shortModelName } from './model-fit.ts';

const identity = (info: ModelInfo) => `${info.provider}:${info.model}`;

/** Exact connection ids win. A legacy bare hint identifies a row only when all matches agree. */
export function pickedModel(id: string, list: readonly ModelInfo[]) {
  const exact = list.find((info) => info.id === id);
  const copies = exact ? [exact] : list.filter((info) => info.model === id);
  if (!copies.length) return undefined;
  const key = identity(copies[0]);
  return copies.every((copy) => identity(copy) === key) ? { key, copies, id } : undefined;
}

export interface PickerRow {
  key: string;
  model: string;
  name: string;
  copies: ModelInfo[];
  newer: boolean;
  details: string[];
  wait?: string;
}

/** Never silently replace a saved connection with a sibling. A multi-copy suggestion must round-trip
 * without guessing a connection or provider. The composer can only suggest a model. */
export function rowHint(row: PickerRow, selected: ReturnType<typeof pickedModel>, catalog: readonly ModelInfo[]) {
  if (selected?.key === row.key) return selected.id;
  const single = row.copies.length === 1;
  const id = single ? row.copies[0].id : row.model;
  if (id === 'auto' || !HINT_ID.test(id)) return undefined;
  if (!single && (catalog.some((copy) => copy.id === id) || pickedModel(id, catalog)?.key !== row.key)) return undefined;
  return id;
}

function billing(account: Account, now: number, model: string): string {
  const charge = accountCharge(account);
  if (charge === 'paid') return 'Billed per use';
  if (inOverage(account, now, model)) return 'Paid extra usage';
  if (account.credits) return account.prepaidOnly ? 'Prepaid credits' : 'Credits · may incur charges';
  return charge === 'free' ? 'Free' : 'Plan';
}

/** Keep catalog order within each section. Require explicit release data on both ends of a newer link. */
export function pickerRows(list: readonly ModelInfo[], accounts: readonly Account[], now: number, paidUse = false, selected?: ReturnType<typeof pickedModel>): PickerRow[] {
  const seen = new Map<string, PickerRow>();
  for (const info of list) {
    const key = identity(info);
    let row = seen.get(key);
    if (!row) {
      row = { key, model: info.model, name: shortModelName(info.name ?? '') || info.model, copies: [], newer: false, details: [] };
      seen.set(key, row);
    }
    row.copies.push(info);
  }
  const rows = [...seen.values()];
  const byId = new Map(accounts.map((account) => [account.id, account]));
  for (const row of rows) {
    let back: number | undefined;
    let signedOut = false;
    let paidOff = false;
    const runs = (account: Account | undefined, model: string) => {
      if (!account) return true; // absent readings cannot establish an outage
      if (!isUsableState(account)) { signedOut ||= account.enabled && account.state === 'needs_login'; return false; }
      if (!paidUse && (accountCharge(account) === 'paid' || (account.credits && !account.prepaidOnly))) { paidOff = true; return false; }
      const until = blockedUntil(account, now, model) ?? (!paidUse && inOverage(account, now, model) ? quotaResetAt(account.limits, now, model) : undefined);
      if (until !== undefined) back = Math.min(back ?? Infinity, until);
      return until === undefined;
    };
    // A sibling's availability must never stand in for the saved connection.
    const exact = selected?.key === row.key ? row.copies.find((copy) => copy.id === selected.id) : undefined;
    if (exact) row.name = shortModelName(exact.name ?? '') || exact.model;
    let able = false;
    for (const info of row.copies) {
      const source = (info === exact ? 'Saved · ' : '') + (info.source || PROVIDER_NAMES[info.provider] || info.provider);
      const relevant = !exact || info === exact;
      const ids = info.accounts.length ? info.accounts : accounts.filter((a) => a.provider === info.provider).map((a) => a.id);
      if (!ids.length) {
        row.details.push(`${source} · Billing unknown`);
        able ||= relevant && info.available;
      }
      for (const id of new Set(ids)) {
        const account = byId.get(id);
        const known = account?.provider === info.provider ? account : undefined;
        const detail = known ? `${known.label} · ${billing(known, now, info.model)}` : 'Billing unknown';
        row.details.push(`${source} · ${detail}`);
        if (relevant && runs(known, info.model) && info.available) able = true;
      }
    }
    if (!able) row.wait = back !== undefined ? `Used up until ${resetClock(back, now)}` : signedOut ? 'Not signed in' : paidOff ? 'Paid use is off' : 'Unavailable';
  }
  // A newer catalog entry may be missing, unavailable or paid-only. Keep alternatives
  // visible unless the catalog points to a usable current row. Never rank their names.
  const current = new Map(rows.filter((row) => !row.wait && !row.copies.some((copy) => copy.newer))
    .flatMap((row) => row.copies.filter((copy) => copy.available).map((copy) => [copy.id, copy] as const)));
  for (const row of rows) {
    row.newer = row.copies.every((copy) => {
      const target = copy.newer && current.get(copy.newer);
      const release = copy.release;
      if (!target || !release || !target.release || catalogNamespace(copy) !== catalogNamespace(target)) return false;
      return typeof release.family === 'string' && release.family.trim() !== '' && release.family === target.release.family &&
        Number.isSafeInteger(release.order) && Number.isSafeInteger(target.release.order) && release.order < target.release.order;
    });
  }
  return rows.sort((a, b) => Number(a.newer) - Number(b.newer));
}

export function visibleRows(rows: PickerRow[], selectedKey: string | undefined, query: string, expanded: boolean) {
  return rows.filter((row) => row.key === selectedKey || ((!row.newer || expanded || query) &&
    (!query || row.copies.some((copy) => [copy.name, copy.model, copy.provider, copy.source].some((text) => text?.toLowerCase().includes(query))))));
}
