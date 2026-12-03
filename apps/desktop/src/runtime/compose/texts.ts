// The text feed's wiring (KI-Texte 03.12.2026): the one Standards (the shipped text or a checked newer one from the feed, per
// path) that the prompt set and the skill library ask, and the TextFeed service that looks at GitHub main now and then. The
// service runs only in an installed app (a build from source and a demo with the fake engine never reach the network); the
// Standards are always there – with an empty feed state they give the shipped texts.
// Owns: construction and the two readers' accessor. Never: decides what a text is (texts/), or starts a look by itself – start() is
// called once by compose/services.ts and stop() is a stop step (compose/lifecycle.ts).

import type { Logger, Paths, RuntimeServices } from '../contracts.ts';
import type { PromptTemplates } from '../context/templates.ts';
import { KvRepo } from '../store/kv.ts';
import { Standards } from '../texts/standard.ts';
import { TextFeed } from '../texts/service.ts';
import '../texts/contract.ts'; // RuntimeServices.texts

/** The one Standards of this runtime, on the shipped resources and the company's data folder. */
export function createStandards(s: Pick<RuntimeServices, 'db' | 'clock'>, paths: Pick<Paths, 'resources' | 'data'>, version: string, log: Logger): Standards {
  return new Standards({ resources: paths.resources, data: paths.data, app: version, kv: new KvRepo(s.db), now: () => s.clock.now(), log });
}

/** What the readers ask: the text a newer feed copy brought for `rel` – undefined while the shipped one stands (they read that themselves). */
export function feedText(standards: Standards): (rel: string) => string | undefined {
  return (rel) => {
    const text = standards.get(rel);
    return text?.from === 'feed' ? text.text : undefined;
  };
}

/** The feed service (not started): a texts change makes the prompt set read its prompts again. Absent where nothing may look. */
export function createTextFeed(s: Pick<RuntimeServices, 'clock'>, standards: Standards, prompts: PromptTemplates, options: { version: string; packaged: boolean; fakeEngine?: boolean | undefined }, log: Logger): TextFeed | undefined {
  if (!options.packaged || options.fakeEngine) return undefined;
  return new TextFeed({ standards, app: options.version, now: () => s.clock.now(), log, onChanged: () => prompts.refreshStandards() });
}
