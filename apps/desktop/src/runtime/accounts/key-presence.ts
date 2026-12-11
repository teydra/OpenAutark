// Konrad #1453 (02.12.2026): an API-key account whose catalog entry is gone (Settings › Secrets, secrets.delete) reads as signed
// out – every route passes over it (candidates.ts isHealthy) instead of spending a failing turn on it, and Settings shows the key
// as missing (ui/settings/api-credits.ts creditsKeyMissing); the entry back (the same id) checks it again. The account service
// matches at its start (an entry deleted while the app was closed, Demo Workshop 02.12.2026) and on every catalog change.
// Owns: which key accounts it marked signed out. Never: reads a key's value, deletes an account.

import type { Logger } from '../contracts.ts';
import { KEY_GONE, type Account } from '../../shared/model/providers.ts';
import { vaultId, type SecretPort } from './connect.ts';

export interface KeyPresenceDeps {
  list(): Account[];
  /** Without `has` (a catalog that cannot tell) nothing is passed over. */
  secrets: Pick<SecretPort, 'has'>;
  save(account: Account): void;
  /** Checks an account again (AccountMonitor.checkNow). */
  check(id: string): void;
  /** Tells the routes and the views that states changed (AccountMonitor.publish). */
  publish(): void;
  now(): number;
  log?: Logger;
}

export class KeyPresence {
  private readonly deps: KeyPresenceDeps;
  /** Key accounts marked signed out because their catalog entry was gone: its return checks them again. */
  private readonly gone = new Set<string>();

  constructor(deps: KeyPresenceDeps) { this.deps = deps; }

  /** Matches every key account with the catalog as it is now. */
  match(): void {
    const { secrets } = this.deps;
    if (!secrets.has) return;
    let changed = false;
    try {
      for (const account of this.deps.list()) {
        if (account.auth !== 'api_key' || !account.secretId) continue;
        const present = secrets.has(vaultId(account.secretId));
        if (!present && account.enabled && account.state !== 'needs_login') {
          this.deps.save({ ...account, state: 'needs_login', checkMessage: KEY_GONE, checkedAt: this.deps.now() });
          this.gone.add(account.id);
          changed = true;
        } else if (present && this.gone.delete(account.id)) this.deps.check(account.id);
      }
    } catch (error) { this.deps.log?.warn('key accounts not matched with the catalog', { error: String(error) }); }
    if (changed) this.deps.publish();
  }
}
