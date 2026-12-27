// 24.4.82: a new key for a key connection (typed, or a handle secret://<id>). The account keeps its id, so its place
// stays – priority, agents' pinned models, switches – and it is checked at once. A credit-only approval was for the old key.
// 22.12.2026 (2.1.112): and the person's yes to a key (Account.personKey) – agents work on a key without paid use on only when a
// person entered it here themselves. Whoever swaps the key ends it: the yes names the key it was given for.
// 22.12.2026 (3.1.44): both approvals also end when the account's catalog entry gets another value (secrets.save, a sync from
// the person's other PC, an entry deleted and made again): the id is the same, the key is not. A person who writes the value here keeps
// their yes to the key (rpc/handlers/security.ts keepYes); the credits mark is about one organisation at the provider and always starts anew.
// 22.12.2026 (3.1.42): and between two PCs that were apart the approvals go by the key they were given for, not by the newer row (keyWord).
// Owns: swapping the key, the yes to it, whose of two rows is right about them, whether a running turn takes the new one. Never: reads the old key, touches a plan or a key variable, or decides who is a person
// (rpc/handlers/providers.ts).

import { WorkforceError } from '../../shared/errors.ts';
import { enteredKey, keyOf } from '../../shared/model/charge.ts';
import type { Account } from '../../shared/model/providers.ts';
import { keyMismatch } from '../../shared/model/providers-connect.ts';
import type { Row } from '../db/database.ts';
import { connection, handleId } from './connect.ts';

interface KeyDesk {
  env: NodeJS.ProcessEnv;
  secrets: Parameters<typeof connection>[1]['secrets'] & { remove(id: string): void };
  file?: { has(id: string): boolean; setKey(id: string, secretId: string): void };
  get(id: string): Account;
  save(account: Account): Account;
  check(id: string): void;
}

/** What a new key starts without: the credits mark, and what repo.ts reads from it. */
export const UNMARKED = { credits: undefined, prepaidOnly: undefined } as const;

/** The account with the person's yes to the key it runs on now, or without one; the same object when nothing changes. */
export function keyYes(account: Account, yes: boolean): Account {
  const personKey = yes ? keyOf(account) : undefined;
  return personKey === account.personKey ? account : { ...account, personKey };
}

/**
 * 25.12.2026 (6.1.45): whether a turn that began on `began` may take the key its connection holds `now`, renewed while it ran: only at
 * the same address – a changed entry can name another server (provider-file.ts), whose key must never reach the one the turn talks to –
 * only from the same catalog entry or variable – a key put in its place (newKey) may be another organisation's, which cannot read what the
 * turn carries from the first one (OpenAI's encrypted reasoning) – and only with the approval the turn began with (the person's yes, the
 * prepaid mark). Else the turn stays on the key it has.
 */
export function sameUse(began: Account, now: Account | undefined): boolean {
  return now !== undefined && now.provider === began.provider && now.baseUrl === began.baseUrl && now.auth === began.auth && keyOf(now) === keyOf(began)
    && (!enteredKey(began) || enteredKey(now)) && (!began.prepaidOnly || now.prepaidOnly === true);
}

/** The key as the engines read it (compose/services.ts): for a turn that is `running` only while sameUse holds and the key does not name
 *  another maker than the turn's address (somebody changes the value first and the address after it); else undefined – it keeps the one it has. */
export function keyReader(accounts: { get(id: string): Account | undefined; apiKey(id: string): Promise<string | undefined> }) {
  return async (account: Account, running = false): Promise<string | undefined> => {
    if (running && !sameUse(account, accounts.get(account.id))) return undefined;
    const key = await accounts.apiKey(account.id);
    return running && keyMismatch(key, account) ? undefined : key;
  };
}

/** The accounts whose key is the catalog entry `id`, without what was approved for the value it held before; only those that had something. */
export function keySwapped(accounts: readonly Account[], id: string): Account[] {
  return accounts.filter((account) => account.auth === 'api_key' && keyOf(account) === id && (account.credits || account.personKey !== undefined))
    .map((account) => ({ ...account, ...UNMARKED, personKey: undefined }));
}

/**
 * What stays of this PC's own row `here` when a linked PC's newer row `there` for the same key arrives: the mark and the yes of the
 * one that saw more swaps and words about the key (migration 156); at a draw only what both say. Undefined: `there` is right as it
 * is – also on another key, whose approvals it brings itself, and from a PC before 0.3.76-beta.7, which counts nothing.
 */
export function keyWord(here: Row, there: Row): Row | undefined {
  if (typeof there.key_no !== 'number' || there.secret_id !== here.secret_id || there.auth !== here.auth) return undefined;
  const mine = Number(here.key_no);
  if (there.key_no > mine) return undefined;
  if (there.key_no < mine) return { credits: here.credits, person_key: here.person_key, key_no: mine };
  if (there.credits === here.credits && there.person_key === here.person_key) return undefined;
  return { credits: there.credits === here.credits ? here.credits : 0, person_key: there.person_key === here.person_key ? here.person_key : null };
}

export async function newKey(desk: KeyDesk, id: string, apiKey: string): Promise<Account> {
  const account = desk.get(id);
  if (account.auth !== 'api_key' || !apiKey.trim()) throw new WorkforceError('bad_request', 'Only a connection with an API key takes a new key.');
  const { secretId } = await connection({ provider: account.provider, label: account.label, apiKey, baseUrl: account.baseUrl }, { env: desk.env, secrets: desk.secrets });
  const old = account.secretId;
  const inFile = desk.file?.has(id) === true;
  if (inFile) desk.file!.setKey(id, secretId!); // the file says which key; its sync moves the row
  const row = desk.get(id);
  const next = desk.save({ ...row, secretId: inFile ? row.secretId : secretId, state: row.enabled ? 'unknown' : 'disabled', limits: undefined, coolingUntil: undefined, checkMessage: undefined, ...UNMARKED });
  if (!inFile && old && !handleId(old) && old !== secretId) { try { desk.secrets.remove(old); } catch { /* already gone */ } }
  if (next.enabled) desk.check(id);
  return next;
}
