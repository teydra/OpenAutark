// The one rule for a lean first turn (3.4.77a, 11.12.2026): a model that runs on this PC gets less text than a cloud model. A
// tester's first job on a fresh Windows profile sent 20.8k prompt tokens (82,900 characters: the standing text 43k, the tool
// schemas 37k); gemma4:12b had read 47 % of it after three minutes, so the person never saw a first answer. That PC read about
// 65 tokens a second: what a local model gets must be what its first job needs, and the rest one tools.call away.
// "Runs on this PC" has one home: engines/provider-outage.ts localRuntime – the turn's account is a local provider (Ollama,
// LM Studio, llama.cpp, vLLM) or its server is on a loopback address (Vera's review 11.12.2026: the catalog tier "local" says what
// kind of model it is, not where it runs – openrouter's gpt-oss-120b is tiered local and runs in the cloud). StallWatch's
// reading line asks the same question (agents/turn-attempt.ts), so a turn that says "a local model reads all of it" is lean.
// What a lean turn holds back (nothing is gone – every part stays reachable):
//   - tools/core-sets.ts LEAN_DEFERRED: the schemas of the task, parts-of-me, hiring, memory and chat tools (tools.call runs them);
//   - tools-meta.ts moreToolsSection: the "More tools" list names the tools by family, without one line of purpose each;
//   - resources/prompts/standard.md: its {{^lean}} parts wait (How my mind works but its one {{#lean}} line, Parts of me,
//     Leading / Doing my part). A split part on a local model still comes back: its return line is in its own "## My part"
//     section (context/split-section.ts), which every part's turn gets, and its last words are gathered by splits/results.ts.
// Owns: the one question "is this turn lean?". Never: reads a model's name or its catalog tier.

import type { Account } from '../../shared/model/providers.ts';
import { localRuntime } from '../engines/provider-outage.ts';

/** True when the route's account runs its model on this PC (localRuntime); false for no account or one that cannot be read. */
export function runsHere(accounts: { get(id: string): Pick<Account, 'provider' | 'baseUrl'> | undefined }, accountId: string | undefined): boolean {
  if (!accountId) return false;
  try { const account = accounts.get(accountId); return account ? localRuntime(account) : false; } catch { return false; }
}
