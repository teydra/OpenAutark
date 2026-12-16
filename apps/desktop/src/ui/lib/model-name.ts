// A model's short name as the working line and an agent's profile say
// it: the catalog's name (models.list) without the vendor word ("Claude Opus 5.5" → "Opus 5.5", model-fit.ts
// shortModelName), else the id's last segment ("codex:gpt-6" → "gpt-6"). F05 (owner 12.11.2026): where it runs –
// the catalog's source ("Codex", "Claude Code", a connection's name; ModelInfo.source) – so the same name from two
// sources reads apart: the agent's "Now" row, a Work card and the activity log's turns.
// Owns: catalog labels. Never: loads the catalog.

import type { ModelInfo } from '../../shared/model/providers.ts';
import { models } from './store.ts';
import { shortModelName } from './model-fit.ts';

/** The catalog entry for a model id: the exact connection id, else the model name when every entry of that name is the same provider's model. */
export function modelEntry(id: string, list: readonly ModelInfo[]): ModelInfo | undefined {
  const exact = list.find((info) => info.id === id);
  if (exact) return exact;
  if (id.includes(':')) return undefined; // a missing connection id can also be another account's literal model name
  const copies = list.filter((info) => info.model === id);
  return copies.length && copies.every((copy) => copy.provider === copies[0].provider) ? copies[0] : undefined;
}

const infoOf = (id: string) => modelEntry(id, models.value);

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
