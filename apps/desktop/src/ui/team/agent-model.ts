// Choosing an agent's model: 16.12.2026 a pick is asked of the agent (runtime agents/model-ask.ts) – it hears who wants which
// model and decides itself; "Auto" (no start model) is stored as it is.
// Owns: the request a pick sends and the paid-use words. Never: renders or calls the runtime.

import type { ParamsOf } from '../../shared/api/methods.ts';
import type { ModelPolicy } from '../../shared/model/providers.ts';

/** 3.4.60: a model on the "too small" card that only a pay-per-use key runs (paid use is off) – its row's note and the one question. */
export const PAID_DETAIL = 'Billed per use';
export function paidPickConfirm(name: string) {
  return {
    title: 'Billed per use – allow?',
    body: `${name} runs only on a key that is billed per use. Allow paid use? Then every agent may use keys billed per use.`,
    confirmLabel: 'Allow',
  } as const;
}

/** The request a pick sends: `model` '' is Auto (the start model goes). */
export function switchRequest(agentId: string, current: ModelPolicy | undefined, model: string, failed?: string): ParamsOf<'models.setPolicy'> {
  const { pin: _old, pinBy: _by, ...rest } = current ?? {}; // who set it (pinBy) is the runtime's to write
  // `failed`: the "too small" answer the pick was made on – the runtime sets that pick at once
  return { agentId, policy: model ? { ...rest, pin: model } : rest, ...(failed ? { failed } : {}) };
}
