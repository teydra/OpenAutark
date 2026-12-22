// 24.4.82: a new key for a key connection (typed, or a handle secret://<id>). The account keeps its id, so its place
// stays – priority, agents' pinned models, switches – and it is checked at once. A credit-only approval was for the old key.
// 22.12.2026 (2.1.112): and the person's yes to a key (Account.personKey) – agents work on a key without paid use on only when a
// person entered it here themselves. Whoever swaps the key ends it: the yes names the key it was given for.
// 22.12.2026 (3.1.44): both approvals also end when the account's catalog entry gets another value (secrets.save, a sync from
// the person's other PC, an entry deleted and made again): the id is the same, the key is not. A person who writes the value here keeps
// their yes to the key (rpc/handlers/security.ts keepYes); the credits mark is about one organisation at the provider and always starts anew.
// Owns: swapping the key, the yes to it. Never: reads the old key, touches a plan or a key variable, or decides who is a person
// (rpc/handlers/providers.ts).

import { WorkforceError } from '../../shared/errors.ts';
import { keyOf } from '../../shared/model/charge.ts';
import type { Account } from '../../shared/model/providers.ts';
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

/** The accounts whose key is the catalog entry `id`, without what was approved for the value it held before; only those that had something. */
export function keySwapped(accounts: readonly Account[], id: string): Account[] {
  return accounts.filter((account) => account.auth === 'api_key' && keyOf(account) === id && (account.credits || account.personKey !== undefined))
    .map((account) => ({ ...account, ...UNMARKED, personKey: undefined }));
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
