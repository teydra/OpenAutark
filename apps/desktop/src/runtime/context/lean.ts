// The one rule for a lean first turn (3.4.77a, 11.12.2026): a model that runs on this PC – a local provider (Ollama, LM Studio,
// llama.cpp, vLLM) or a model the catalog counts in the tier "local" – gets less text than a cloud model. A tester's first job on a
// fresh Windows profile sent 20.8k prompt tokens (82,900 characters: the standing text 43k, the tool schemas 37k); gemma4:12b
// had read 47 % of it after three minutes, so the person never saw a first answer. That PC read about 65 tokens a second:
// what a local model gets must be what its first job needs, and the rest one tools.call away.
// What a lean turn holds back (nothing is gone – every part stays reachable):
//   - tools/core-sets.ts LEAN_DEFERRED: the schemas of the task, parts-of-me, hiring, memory and chat tools (tools.call runs them);
//   - tools-meta.ts moreToolsSection: the "More tools" list names the tools by family, without one line of purpose each;
//   - resources/prompts/standard.md: its {{^lean}} parts wait (How my mind works, Parts of me, Leading / Doing my part).
// The rule reads only what routing already knows about the model (its catalog entry), never a model's name: the same text for
// every local model, and a cloud model – any tier, any size – gets exactly what it got before.
// Owns: the one question "is this turn lean?". Never: reads an account, a URL or a model name.

import type { ModelInfo } from '../../shared/model/providers.ts';
import { LOCAL_PROVIDERS } from '../engines/http/common.ts';

/** True when the model runs on this PC (its provider is a local server, or the catalog tiers it "local"); false for no entry. */
export function leanModel(info: Pick<ModelInfo, 'provider' | 'tier'> | undefined): boolean {
  return info !== undefined && (info.tier === 'local' || LOCAL_PROVIDERS.has(info.provider));
}

/** The catalog's answer for a model id; false when the catalog cannot say. */
export function leanId(catalog: { get(id: string): Pick<ModelInfo, 'provider' | 'tier'> | undefined }, modelId: string): boolean {
  try { return leanModel(catalog.get(modelId)); } catch { return false; }
}
