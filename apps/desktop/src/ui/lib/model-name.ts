// A model's short name as the composer's model chip, the working line and the model tag under a message say
// it: the catalog's name (models.list) without the vendor word ("Claude Opus 5.5" → "Opus 5.5", model-fit.ts
// shortModelName), else the id's last segment ("codex:gpt-6" → "gpt-6"). F05 (owner 12.11.2026): where it runs –
// the catalog's source ("Codex", "Claude Code", a connection's name; ModelInfo.source) – so the same name from two
// sources reads apart: the agent's "Now" row, a Work card and the activity log's turns. 23.1.47:
// the composer groups copies separately (model-picker.ts).
// Owns: catalog labels and start model lookup. Never: loads the catalog.

import { servesModel, type Account, type ModelInfo } from '../../shared/model/providers.ts';
import { models } from './store.ts';
import { shortModelName } from './model-fit.ts';
import { pickedModel } from './model-picker.ts';

const infoOf = (id: string) => pickedModel(id, models.value)?.copies[0];

export function modelShortName(id: string | undefined): string | undefined {
  if (!id) return undefined;
  const info = infoOf(id);
  return (info && shortModelName(info.name ?? '')) || (info?.model ?? id.split(':').pop());
}

/** F05: where a catalog model runs ("Codex", "Claude Code", a connection's name); undefined when the catalog does not say. */
export function modelSource(id: string | undefined): string | undefined {
  return id ? infoOf(id)?.source : undefined;
}

/** F05: a model's name with its source after it – "Opus 5.5 · Claude Code"; the name alone without a known source. */
export function nameWithSource(name: string, id: string | undefined): string {
  const source = modelSource(id);
  return name && source ? `${name} · ${source}` : name;
}

/**
 * 11.12.2026: the agent's start model (ModelPolicy.pin) as the composer chip may name it: only while some account serves it – the
 * router's own rule (shared servesModel; a pin none of whose accounts is on is plain routing there). Else undefined = "Auto".
 * The catalog's copy is found by id or model id; a pin by a looser name reads as Auto here, never as a model that does not run.
 */
export function startModelId(pin: string | undefined, list: readonly ModelInfo[], accountList: readonly Account[]): string | undefined {
  if (!pin || pin === 'auto') return undefined;
  const served = list.some((model) => (model.id === pin || model.model === pin) && accountList.some((account) => servesModel(account, model)));
  return served ? pin : undefined;
}
