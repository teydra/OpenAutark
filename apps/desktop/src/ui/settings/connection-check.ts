// What a connection added with a key or a server address says once the runtime checked it. accounts.add answers before
// that check ('unknown'; accounts/service.ts), so "… added" waits for an answer, and a connection that does not answer
// says so in one line on its row (ConnectionRow.tsx), where it can be entered again or removed (08.12.2026, Sara's
// first-setup finding: "OpenAI added" for a key that did not work, then no row and a grey Continue).
// Owns: these rules, pure. Never: calls the runtime, decides account state (the runtime does), keeps a key, or renders.

import { protocolOfProvider, type ProviderProtocol } from '../../shared/model/provider-entries.ts';
import { keyRefused, SERVER_HAS_NO_MODEL, type Account } from '../../shared/model/providers.ts';
import { hostOf, LOCAL_SERVICES, serviceOfAccount } from '../../shared/model/providers-connect.ts';
import type { FormKind } from './endpoint.ts';

export const KEY_NOT_ANSWERING = 'Not answering – check the key and that it is from this provider';
/** 10.12.2026 (task 24.4.82): the provider answered and refused the key. */
export const KEY_WAS_REFUSED = 'Key refused – check the key';
export const SERVER_NOT_ANSWERING = 'Not answering – check the server';
export const SERVER_WITHOUT_MODEL = 'Running, but it has no model yet';

/** The one line of a connection whose check failed; undefined while it works, waits, is checked or is switched off. */
export function connectionProblem(account: Pick<Account, 'enabled' | 'state' | 'auth' | 'checkMessage'>): string | undefined {
  if (!account.enabled || (account.state !== 'needs_login' && account.state !== 'key_refused' && account.state !== 'error' && account.state !== 'unreachable')) return undefined;
  if (account.auth === 'api_key' && keyRefused(account)) return KEY_WAS_REFUSED;
  if (account.checkMessage === SERVER_HAS_NO_MODEL) return SERVER_WITHOUT_MODEL;
  return account.auth === 'local' || account.auth === 'none' ? SERVER_NOT_ANSWERING : KEY_NOT_ANSWERING;
}

/** The store's accounts signal, as far as this needs it. */
interface AccountList { subscribe(listen: (list: readonly Account[]) => void): () => void }

/**
 * Runs `say` once, when the connection `id` answered its first check. A failed check says nothing here (its row does),
 * nor does a connection removed before it answered. Returns at once.
 */
export function whenItAnswers(id: string, accounts: AccountList, say: () => void): void {
  let done = false;
  let seen = false;
  let stop: (() => void) | undefined;
  const finish = () => { done = true; stop?.(); };
  stop = accounts.subscribe((list) => {
    if (done) return;
    const account = list.find((entry) => entry.id === id);
    if (!account) { if (seen) finish(); return; }
    seen = true;
    if (account.state === 'unknown') return;
    finish();
    if (account.state === 'ok' || account.state === 'cooling') queueMicrotask(say); // not inside the signal's own update
  });
  if (done) stop(); // it had answered already: subscribe called back before `stop` was there
}

/** What the connection form starts with to enter a connection again. */
export interface FormStart { kind: FormKind; service: string; url: string; protocol?: ProviderProtocol }

/**
 * The form for a connection entered again: its provider, protocol and address, never its key. An address on another
 * host than the provider's own opens as "Other" with that address, so the new key goes where the old one went (B-059).
 * Undefined for what the form did not add (a plan, a key variable of this PC).
 */
export function formAgain(account: Pick<Account, 'provider' | 'auth' | 'baseUrl'>): FormStart | undefined {
  if (account.auth === 'cli' || account.auth === 'env') return undefined;
  const local = LOCAL_SERVICES.find((service) => service.provider === account.provider);
  if (local) return { kind: 'local', service: local.id, url: account.baseUrl ?? local.base };
  const named = serviceOfAccount(account);
  if (named && (!account.baseUrl || hostOf(account.baseUrl) === hostOf(named.base))) return { kind: 'api', service: named.id, url: '' };
  return account.baseUrl ? { kind: 'api', service: 'other', url: account.baseUrl, protocol: protocolOfProvider(account.provider) } : undefined;
}
