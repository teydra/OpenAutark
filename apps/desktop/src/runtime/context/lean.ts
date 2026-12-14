// Whether a turn's model runs on this PC (3.4.77a): its account is a local provider (Ollama, LM Studio, llama.cpp, vLLM) or its
// server is on a loopback address (engines/provider-outage.ts localRuntime) – not the catalog tier, which says what kind of
// model it is. Such a turn gets the short block prompt (prompt-stable.ts blockOptions).
// Owns: that one question. Never: reads a model's name or its catalog tier.

import type { Account } from '../../shared/model/providers.ts';
import { localRuntime } from '../engines/provider-outage.ts';

/** True when the route's account runs its model on this PC (localRuntime); false for no account or one that cannot be read. */
export function runsHere(accounts: { get(id: string): Pick<Account, 'provider' | 'baseUrl'> | undefined }, accountId: string | undefined): boolean {
  if (!accountId) return false;
  try { const account = accounts.get(accountId); return account ? localRuntime(account) : false; } catch { return false; }
}
