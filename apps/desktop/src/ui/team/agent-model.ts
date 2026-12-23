// Choosing an agent's model: 16.12.2026 a pick is asked of the agent (runtime agents/model-ask.ts) – it hears who wants which
// model and decides itself; an agent without a stored pin goes on as before. 19.12.2026 (owner): the profile shows one
// "Model" – the model the agent runs on right now – and no start model, no "Auto", no "last used".
// Owns: the model the profile shows, the choices beside it, the request a pick sends and the paid-use words. Never: renders or calls the runtime.

import type { ParamsOf } from '../../shared/api/methods.ts';
import { modelKey } from '../../shared/model/family.ts';
import type { ModelInfo, ModelPolicy } from '../../shared/model/providers.ts';
import { choiceLabel, isChatModel, modelChoices } from '../lib/model-fit.ts';

/** 3.4.60: a model on the "too small" card that only a pay-per-use key runs (paid use is off) – its row's note and the one question. */
export const PAID_DETAIL = 'Billed per use';
export function paidPickConfirm(name: string) {
  return {
    title: 'Billed per use – allow?',
    body: `${name} runs only on a key that is billed per use. Allow paid use? Then every agent may use keys billed per use.`,
    confirmLabel: 'Allow',
  } as const;
}

/**
 * The model an agent runs on right now (a catalog id): while a turn of its own runs, that turn's model (`now`). Between turns, one
 * with a pin of its own stands on what routing gives its next turn (`next`, a stand-in while the pin cannot run), else on the pin;
 * one without a pin on the model of its last request (`last`) and, if it has never run or another model stands in from now on
 * (`standIn`, 22.12.2026), on the one its next turn would use.
 * Undefined while none of these is known.
 */
export function runningModel(input: { now?: string; pin?: string; last?: string; next?: string; standIn?: boolean }): string | undefined {
  const pinned = input.standIn || (!!input.pin && input.pin !== 'auto');
  return (input.now ?? (pinned ? input.next ?? input.pin : input.last ?? input.next)) || undefined;
}

/** That the model in the row only stands in, and why the chosen one does not run, from the route's reason (runtime routing/router.ts). */
export const standInWhy = (reason: string): string => `Stand-in: ${reason.replace(/ – [^–]* stands in(?=, billed per use|$)/, '')}`;

export interface ModelRow {
  /** The catalog id of the running model – always one of the rows below; '' while nothing is known. */
  value: string;
  options: { value: string; label: string }[];
  more: { label: string; options: { value: string; label: string }[] };
}

/**
 * The profile's one "Model" row: the running model (`running`, a catalog id; `name` its name where the catalog has none) selected, among the
 * models a person may choose – each once, the newest of each family in the list, the older versions folded. The running model is
 * always among them, even when it is older, not available or not a chat model: the row shows what runs.
 */
export function modelRow(list: readonly ModelInfo[], running: string | undefined, name?: string): ModelRow {
  const bare = (id: string) => ({ model: id.slice(id.indexOf(':') + 1) });
  const same = running ? list.filter((model) => model.id === running || modelKey(model) === modelKey(bare(running))) : [];
  const entry = same.find((model) => model.id === running) ?? same.find((model) => model.available) ?? same[0];
  const { current, older } = modelChoices(list.filter((model) => model.id === entry?.id || (model.available && isChatModel(model))), entry?.id);
  const shown = [...current, ...older];
  const option = (model: ModelInfo) => ({ value: model.id, label: choiceLabel(model, shown) });
  // a model the catalog does not list (a connection that is gone): it still stands in the row, by the name its request gave
  const unlisted = running && !entry ? [{ value: running, label: name || bare(running).model }] : [];
  return { value: entry?.id ?? running ?? '', options: [...unlisted, ...current.map(option)], more: { label: 'Older versions', options: older.map(option) } };
}

/** The request a pick sends: `model` '' takes the stored pin away (nothing here offers that any more; an agent may still have none). */
export function switchRequest(agentId: string, current: ModelPolicy | undefined, model: string, failed?: string): ParamsOf<'models.setPolicy'> {
  const { pin: _old, pinBy: _by, ...rest } = current ?? {}; // who set it (pinBy) is the runtime's to write
  // `failed`: the "too small" answer the pick was made on – the runtime sets that pick at once
  return { agentId, policy: model ? { ...rest, pin: model } : rest, ...(failed ? { failed } : {}) };
}
