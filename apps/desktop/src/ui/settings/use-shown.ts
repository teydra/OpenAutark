// The value a model use's select shows in Settings › Models (UseRows.tsx).
// Owns: which choice stands for the model that runs. Never: the choices themselves (runtime/models/uses.ts).

import { USE_AUTO, type UseNow } from '../../shared/model/models-uses.ts';

/**
 * CEO 20.12.2026 (3#5, no "Auto"): the value the select shows – the model that runs. Nothing picked yet and that model is a
 * choice of its own: that choice, and the "nothing picked" entry leaves the list (one name, not two).
 */
export function shownChoice(now: Pick<UseNow, 'stored' | 'modelId' | 'choices'>): { value: string; choices: NonNullable<UseNow['choices']> } {
  const choices = now.choices ?? [];
  const same = now.stored === USE_AUTO && now.modelId ? choices.find((choice) => choice.value === now.modelId) : undefined;
  return same ? { value: same.value, choices: choices.filter((choice) => choice.value !== USE_AUTO) } : { value: now.stored, choices };
}
