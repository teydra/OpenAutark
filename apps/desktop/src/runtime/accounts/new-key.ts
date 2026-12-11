// 24.4.82: a new key for a key connection (typed, or a handle secret://<id>). The account keeps its id, so its place
// stays – priority, agents' pinned models, switches – and it is checked at once. A credit-only approval was for the old key.
// Owns: swapping the key. Never: reads the old key, or touches a plan or a key variable.

import { WorkforceError } from '../../shared/errors.ts';
import type { Account } from '../../shared/model/providers.ts';
import { connection, handleId } from './connect.ts';

interface KeyDesk {
  env: NodeJS.ProcessEnv;
  secrets: Parameters<typeof connection>[1]['secrets'] & { remove(id: string): void };
  file?: { has(id: string): boolean; setKey(id: string, secretId: string): void };
  credit: { revoke(id: string): void };
  get(id: string): Account;
  save(account: Account): Account;
  check(id: string): void;
}

export async function newKey(desk: KeyDesk, id: string, apiKey: string): Promise<Account> {
  const account = desk.get(id);
  if (account.auth !== 'api_key' || !apiKey.trim()) throw new WorkforceError('bad_request', 'Only a connection with an API key takes a new key.');
  const { secretId } = await connection({ provider: account.provider, label: account.label, apiKey, baseUrl: account.baseUrl }, { env: desk.env, secrets: desk.secrets });
  if (account.prepaidOnly) desk.credit.revoke(id);
  const old = account.secretId;
  const inFile = desk.file?.has(id) === true;
  if (inFile) desk.file!.setKey(id, secretId!); // the file says which key; its sync moves the row
  const row = desk.get(id);
  const next = desk.save({ ...row, secretId: inFile ? row.secretId : secretId, state: row.enabled ? 'unknown' : 'disabled', limits: undefined, coolingUntil: undefined, checkMessage: undefined });
  if (!inFile && old && !handleId(old) && old !== secretId) { try { desk.secrets.remove(old); } catch { /* already gone */ } }
  if (next.enabled) desk.check(id);
  return next;
}
