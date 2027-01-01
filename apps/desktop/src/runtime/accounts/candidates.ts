// Pure account selection rules for one engine (and model).
// Owns: engine → provider mapping and the candidate pick: every enabled, healthy account of the engine's providers, in
// the one order shared/model/account-order.ts holds (health filter and comparator – also what Settings › Models shows).
// Every signed-in plan of a provider takes turns (owner 09.11.2026: "Die müssen einspringen können …
// es springt das ein, was … Reset früher hat. Auch wenn zwischendurch ein 5-Stunden-Limit erreicht ist, dann, wenn es
// wieder frei ist, dann wird wieder das genommen." – no opt-in, no primary that holds the others back): a 5h limit only
// pauses a plan, a used-up week until its reset. Spill-over to other providers is the router's job
// (across plans the router compares scores). The ACP engine runs the plan CLIs Gemini CLI, Copilot CLI (PR8),
// Kimi Code (B-044) and Grok Build (#28) under the same plan rule. B-058: media-only accounts (ElevenLabs, fal.ai) have no engine
// (engineFor → undefined); their catalog models carry MEDIA_ENGINE as a placeholder, and the candidates of
// that engine include their accounts, so the function resolver finds them (every caller filters by the
// model's provider, so they never serve another provider's model).
// Never: touches the DB or the clock (callers pass `now`).

import { MEDIA_ONLY_PROVIDERS, type Account, type EngineId, type ProviderId } from '../../shared/model/providers.ts';
import { compareAccounts, isHealthy } from '../../shared/model/account-order.ts';
import { hasPools, windowApplies, windowPool, windowScope } from '../../shared/model/plan-quota.ts';
import type { PlanUse } from '../../shared/model/plan-reserve.ts';

export { applicableWindows, blockedUntil, headroom, inOverage, isCooling, isHealthy, weeklyReset } from '../../shared/model/account-order.ts';
export type { PlanUse };

export const ENGINE_PROVIDERS: Record<EngineId, ProviderId[]> = {
  codex: ['codex'],
  claude: ['claude'],
  openai: ['openai'],
  anthropic: ['anthropic'],
  compatible: ['openrouter', 'google', 'xai', 'deepseek', 'groq', 'ollama', 'lmstudio', 'llamacpp', 'vllm', 'compatible'], // B-058: groq; elevenlabs/fal have no chat engine (media adapters only)
  fake: ['compatible'],
  acp: ['gemini-cli', 'antigravity', 'copilot', 'kimi-cli', 'grok-cli'], // plan CLIs on the generic ACP engine (engines/acp/providers.ts)
};

/** B-058: the engine id the catalog models of media-only accounts carry (no turn ever runs on it for them). */
export const MEDIA_ENGINE: EngineId = 'compatible';

/** Which engine runs an account. */
export function engineFor(provider: ProviderId): EngineId | undefined {
  for (const [engine, providers] of Object.entries(ENGINE_PROVIDERS) as Array<[EngineId, ProviderId[]]>) {
    if (engine !== 'fake' && providers.includes(provider)) return engine;
  }
  return undefined;
}

/**
 * The limit a turn on `model` just hit is the model's own (its window, e.g. weekly-opus, is used
 * up and no account-wide one is): only that model waits; the account keeps serving others. On a plan with two pools
 * a plain daily quota still holds the whole account.
 */
export function modelOnlyLimit(account: Account, now: number, model: string): boolean {
  const usedUp = (account.limits?.windows ?? []).filter((window) => window.usedPercent >= 100 && window.resetsAt !== undefined && window.resetsAt > now);
  const pools = hasPools(account.limits);
  const accountWide = (name: string) => !windowScope(name) && !(pools && windowPool(name));
  return usedUp.some((window) => !accountWide(window.name) && windowApplies(window.name, model, account.limits))
    && !usedUp.some((window) => accountWide(window.name));
}

export function selectCandidates(accounts: Account[], engine: EngineId, now: number, model?: string, use?: PlanUse): Account[] {
  const providers = [...(ENGINE_PROVIDERS[engine] ?? []), ...(engine === MEDIA_ENGINE ? MEDIA_ONLY_PROVIDERS : [])];
  const out: Account[] = [];
  for (const provider of providers) {
    // Every enabled account that is signed in (or not checked yet) and not limited for `model` – plans included: one
    // that needs sign-in, cools or has a used-up window steps aside and is back the moment it is free again.
    out.push(...accounts.filter((a) => a.provider === provider && a.enabled && isHealthy(a, now, model, use)));
  }
  return out.sort((a, b) => compareAccounts(a, b, now, model));
}
