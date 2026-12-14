// Which model a chat would run on with one account alone: the router's own answer for the first message to the person's
// manager, seeing only that account and its models – so a connection test tries the model that will be used, not the
// cheapest one (a key may be allowed small models and refused the one the chat takes).
// Owns: that view. Never: changes anything, or a second copy of the router's choice. Paid use is left out of the view
// (an off switch would leave a key billed per use without any model): whether the test turn may run is the caller's rule
// (accounts/paid-lock.ts).

import type { RuntimeServices } from '../contracts.ts';
import type { Account, Effort, EngineId, ModelInfo } from '../../shared/model/providers.ts';
import type { EngineModel } from '../engines/types.ts';
import { buildModel } from '../models/catalog-merge.ts';
import type { Priors } from '../models/priors.ts';
import { GENERAL_MODE } from '../modes/service.ts';
import { runtimeAgent } from '../decision/engine-runner.ts';
import { managerAgent } from '../../shared/text/manager-chat.ts';
import { RouterImpl } from './router.ts';

export interface ChatModel { id: string; model: string; engine: EngineId; effort: Effort }

/** Catalog entries for what a not yet saved account lists. */
export function listedModels(priors: Priors, account: Account, engine: EngineId, listed: readonly EngineModel[]): ModelInfo[] {
  return listed.filter((model) => !model.hidden)
    .map((model) => ({ ...buildModel({ provider: account.provider, engine, listed: model, priors }), accounts: [account.id], available: true }));
}

/** The router's pick among `models` on `account`; undefined when it would run none of them. */
export async function chatModelFor(s: RuntimeServices, account: Account, own: readonly ModelInfo[]): Promise<ChatModel | undefined> {
  // a test asks what would run if the account worked: a failing account's models count as available here
  const models = own.map((model) => ({ ...model, available: true }));
  try {
    const settings = s.settings.get();
    const view: Partial<Record<keyof RuntimeServices, unknown>> = {
      accounts: { list: () => [account], get: (id: string) => (id === account.id ? account : undefined), candidates: () => [account] },
      catalog: { list: () => [...models], get: (id: string) => models.find((model) => model.id === id), refresh: async () => undefined },
      settings: { get: () => ({ ...settings, routing: { ...settings.routing, allowPaidFallback: true } }) },
    };
    const services = new Proxy(s, { get: (target, key) => (Object.hasOwn(view, key) ? view[key as keyof RuntimeServices] : Reflect.get(target, key)) });
    const manager = managerAgent(s.org.list().filter((agent) => agent.archivedAt === undefined));
    const agent = manager ?? { ...runtimeAgent(s.clock.now()), id: 'ag_test', name: 'Any agent' };
    const route = await new RouterImpl({ services: () => services }).route({ agent, mode: GENERAL_MODE, best: true }); // the best this account runs, not the agent's or company's own
    const model = models.find((entry) => entry.id === route.modelId);
    return model && { id: model.id, model: model.model, engine: model.engine, effort: route.effort };
  } catch { return undefined; }
}
