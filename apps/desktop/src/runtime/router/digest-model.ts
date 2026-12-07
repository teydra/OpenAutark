// Who writes the company picture: the ChatGPT plan's small model on the lean call (engines/lean-codex.ts: our text
// only, no tools), else the cheap helper model the decisions use (decision/engine-runner.ts). Never an account that is
// billed per use: the digest runs by itself, so it waits rather than cost money – also where paid fallback is allowed.
// Owns: this order and that rule. Never: the instructions, the input or when it runs (router/digest.ts).

import type { RuntimeServices } from '../contracts.ts';
import { paidCause } from '../accounts/paid-lock.ts';
import { createEngineRunner } from '../decision/engine-runner.ts';
import { leanCodex } from '../engines/lean-codex.ts';
import type { PictureAsk } from './digest.ts';

const LEAN_MS = 90_000;
const HELPER_MS = 180_000;

/** The helper runner on accounts that cost nothing per call. */
export function plansOnlyRunner(s: RuntimeServices) {
  return createEngineRunner({
    engines: s.engines, accounts: s.accounts, catalog: s.catalog, paths: s.paths, clock: s.clock,
    notifications: s.notifications, log: s.log,
    router: {
      route: (request) => s.router.route({
        ...request,
        exclude: [...(request.exclude ?? []), ...s.accounts.list().filter((account) => paidCause(account, s.clock.now()) !== undefined).map((account) => account.id)],
      }),
    } as RuntimeServices['router'],
    settings: { get: () => { const all = s.settings.get(); return { ...all, routing: { ...all.routing, allowPaidFallback: false } }; } },
  });
}

export function pictureModel(s: RuntimeServices): PictureAsk {
  const helper = plansOnlyRunner(s);
  return async ({ system, input, signal }) => {
    const lean = await leanCodex(s, { system, input, tier: 'small', effort: 'low', purpose: 'digest', signal, timeoutMs: LEAN_MS });
    if (lean) return { text: lean.text, model: lean.modelId, inputTokens: lean.usage.inputTokens };
    const answer = await helper({ purpose: 'digest', system, prompt: input, signal, deadlineMs: HELPER_MS });
    return { text: answer.text, model: answer.by, inputTokens: answer.usage?.inputTokens };
  };
}
