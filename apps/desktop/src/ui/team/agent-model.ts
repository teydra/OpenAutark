// Choosing an agent's model: a pick is stored as its start model and applies where its context is next rebuilt, or
// ("Now", offered in the chat's model picker) on its next turn, which reads the whole conversation again – so it asks.
// "Auto" (no start model) has only the first way.
// Owns: the request each way sends and the confirm words. Never: renders or calls the runtime.

import type { ParamsOf } from '../../shared/api/methods.ts';
import type { ModelPolicy } from '../../shared/model/providers.ts';

export type SwitchWhen = 'next' | 'now';

export const SWITCH_LABEL: Readonly<Record<SwitchWhen, string>> = { next: 'From next context', now: 'Now' };
export const SWITCH_HINT: Readonly<Record<SwitchWhen, string>> = {
  next: 'It starts its next context on this model',
  now: 'It reads the whole conversation again on this model',
};

/** What "Now" asks before it switches – the app is English only. */
export const SWITCH_NOW_CONFIRM = {
  title: 'Switch model now?',
  body: 'The agent reads the whole conversation again with the new model. That costs more.',
  confirmLabel: 'Switch now',
} as const;

/** 3.4.60: a model on the "too small" card that only a pay-per-use key runs (paid use is off) – its row's note and the one question. */
export const PAID_DETAIL = 'Billed per use';
export function paidPickConfirm(name: string) {
  return {
    title: 'Billed per use – allow?',
    body: `${name} runs only on a key that is billed per use. Allow paid use? Then every agent may use keys billed per use.`,
    confirmLabel: 'Allow',
  } as const;
}

/** The request a pick sends: `model` '' is Auto (the start model goes); "Now" only means something with a model. */
export function switchRequest(agentId: string, current: ModelPolicy | undefined, model: string, when: SwitchWhen): ParamsOf<'models.setPolicy'> {
  const { pin: _old, pinBy: _by, ...rest } = current ?? {}; // who set it (pinBy) is the runtime's to write
  const policy: ModelPolicy = model ? { ...rest, pin: model } : rest;
  return { agentId, policy, ...(model && when === 'now' ? { now: true } : {}) };
}
