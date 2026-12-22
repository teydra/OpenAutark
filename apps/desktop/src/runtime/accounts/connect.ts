// What a new key or server connection stores (split from service.ts): the checked server URL, the
// API key handed to the vault (only its secret id is kept), a handle `secret://<id>` of an entry of the catalog
// (kept as that handle: the entry stays the person's and removing the account leaves it) or – PR5 – the name of the
// environment variable that holds the key (env-keys.ts).
// Owns: the checks accounts.add runs for API keys, servers and environment keys, and the handle form.
// Never: keeps a key value – the vault stores a typed key, an environment key is never stored.

import { DECISION_PROVIDER, type Account, type ProviderId } from '../../shared/model/providers.ts';
import { keyMismatch } from '../../shared/model/providers-connect.ts';
import type { SecretInfo } from '../../shared/model/security.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { endpointFor, LOCAL_PROVIDERS } from '../engines/http/common.ts';
import { envKeyProblem } from './env-keys.ts';

export interface SecretPort {
  save(input: { label: string; kind: SecretInfo['kind']; value: string; hint?: string }): Promise<{ id: string }>;
  /** In-process only (HTTP engines). `as`: the agent a call is made for – its use of the entry is judged like any tool's (a refusal throws); absent: the app's own read. */
  read(id: string, as?: string): Promise<string | undefined>;
  remove(id: string): void;
  /** Konrad #1453: whether the catalog holds this entry now (synchronous; absent: not known, nothing is passed over). */
  has?(id: string): boolean;
  /** Hears every catalog change; `swapped`: that entry holds another value now (new-key.ts keySwapped). */
  observe?(listener: (id: string, swapped?: boolean) => void): () => void;
}

export interface ConnectionInput { provider: ProviderId; label: string; apiKey?: string; baseUrl?: string; envVar?: string }

export type Connection = Pick<Account, 'auth' | 'baseUrl' | 'secretId' | 'envVar' | 'detected'>;

const HANDLE = /^secret:\/\/([A-Za-z0-9_-]+)$/;

/** The catalog id of a `secret://<id>` handle; undefined for anything else (a typed key, a plain stored id). */
export function handleId(value: string | undefined): string | undefined {
  return value ? HANDLE.exec(value.trim())?.[1] : undefined;
}

/** The vault id behind an account's `secretId` – its own key's id, or the catalog entry its handle names. */
export const vaultId = (secretId: string): string => handleId(secretId) ?? secretId;

/** The value a handle stands for, or the clear error when no entry holds one. */
export async function handleValue(handle: string, secrets: Pick<SecretPort, 'read'>, as?: string): Promise<string> {
  const value = await secrets.read(vaultId(handle), as);
  if (!value) throw new WorkforceError('bad_request', `No stored value for ${handle.trim()}. Check the handle with the secrets list.`);
  return value;
}

/** 3.4.66: a key that names its maker never goes to another named service (shared/model/providers-connect.ts keyMismatch). */
export function mustFit(key: string | undefined, target: Pick<Account, 'provider' | 'baseUrl'>): void {
  const problem = keyMismatch(key, target);
  if (problem) throw new WorkforceError('bad_request', problem);
}

/** What a card or Payment entry named as a model key is told – for anyone, in any mode. */
export const NOT_A_KEY = 'That secret is a card or payment entry, not an API key. Pick the API key instead.';

/**
 * `SecretPort.read` over the vault's `use`: the app's own read (no `as`) gets the value or undefined; a read made for an agent (`as`)
 * is judged by the vault like web.fetch's or shell.exec's handle – a refusal (Secure mode: card data) is thrown, never turned into "no value".
 * `isCard(id)`: card data (security/policy.ts isPayment) is refused first, with `keyRefused` – a turn or check marks the account like a refused key.
 */
export function vaultReader(use: (id: string, agentId: string) => Promise<string>, ownId: string, isCard: (id: string) => boolean): SecretPort['read'] {
  return async (id, as) => {
    if (isCard(id)) throw new WorkforceError('bad_request', NOT_A_KEY, { details: { keyRefused: true } }); // 11.12.2026 (follow-up to #596): the one place – card data is no model key, for anyone, in any mode; before the read, outside the try, so nothing is read and nothing swallows it
    try { return await use(id, as ?? ownId); }
    catch (error) { if (as && error instanceof WorkforceError && error.code === 'forbidden') throw error; return undefined; }
  };
}

/** Checks a key, server or environment-key connection; a typed key goes to the vault first, a handle stays a handle. `as`: the agent that adds it (see SecretPort.read). */
export async function connection(input: ConnectionInput, deps: { env: NodeJS.ProcessEnv; secrets: Pick<SecretPort, 'save' | 'read'>; as?: string }): Promise<Connection> {
  const { provider } = input;
  if (input.envVar !== undefined) {
    if (input.apiKey || input.baseUrl) throw new WorkforceError('bad_request', 'Use either the key from the environment or your own key and server.');
    const problem = envKeyProblem(provider, input.envVar, deps.env);
    if (problem) throw new WorkforceError('bad_request', problem);
    return { auth: 'env', envVar: input.envVar, detected: true }; // found on this PC; its provider's own endpoint only
  }
  const local = LOCAL_PROVIDERS.has(provider);
  let baseUrl = input.baseUrl?.trim() || undefined;
  if (baseUrl || provider === 'compatible' || provider === DECISION_PROVIDER || local) {
    try {
      const checked = endpointFor({ provider, baseUrl });
      if (local && baseUrl) baseUrl = checked; // 11.12.2026: a server on this PC is stored as endpointFor reads it (a root as its /v1) – the address a detected server has (adoption.ts compares them)
    } catch (error) { throw new WorkforceError('bad_request', error instanceof Error ? error.message : 'Enter a valid server URL.'); }
  }
  if (!local && provider !== 'compatible' && provider !== DECISION_PROVIDER && !input.apiKey) throw new WorkforceError('bad_request', 'Enter an API key for this connection.');
  if (!input.apiKey) return { auth: local ? 'local' : 'none', baseUrl, detected: false };
  if (handleId(input.apiKey)) {
    mustFit(await handleValue(input.apiKey, deps.secrets, deps.as), input);
    return { auth: local ? 'local' : 'api_key', baseUrl, secretId: input.apiKey.trim(), detected: false };
  }
  const key = input.apiKey.trim().slice(0, 4096);
  mustFit(key, input);
  const secret = await deps.secrets.save({ label: `${input.label} key`, kind: 'api_key', value: key, hint: key.length > 8 ? key.slice(-4) : undefined });
  return { auth: local ? 'local' : 'api_key', baseUrl, secretId: secret.id, detected: false };
}
