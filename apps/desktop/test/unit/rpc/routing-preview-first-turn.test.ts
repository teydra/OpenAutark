// 3.1.223 p10 (Sara, 0.3.54: step 2 said "Your Manager answers with gpt-oss:120b-cloud", the Manager ran on gemma4:12b):
// the footer asks routing.preview, which gave the router no text. The manager mode's category ('manager-planner') stays
// as it is without text (routing/categories.ts resolveCategory), but every real turn has a line, which refines it to 'chat'
// – and the shipped priors rate gemma4 -0.6 for manager-planner, gpt-oss nothing, so the preview named another model
// than the first turn ran on. A preview now asks like a turn that has a line: one category rule, one answer.
// Real router, catalog, shipped priors and the preview handler (ollama with the four models of Sara's PC).
// Owns: these assertions only. Never: a real Ollama.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { HandlerTable, allowedScope, secureScope } from '../../../src/runtime/rpc/table.ts';
import type { HandlerContext } from '../../../src/runtime/rpc/table.ts';
import { register as registerProviders } from '../../../src/runtime/rpc/handlers/providers.ts';
import { selectCandidates } from '../../../src/runtime/accounts/candidates.ts';
import { Priors } from '../../../src/runtime/models/priors.ts';
import type { RpcExtras } from '../../../src/runtime/rpc/extras.ts';
import type { RouteDecision, EngineId } from '../../../src/shared/model/providers.ts';
import type { EngineModel } from '../../../src/runtime/engines/types.ts';
import { account, agent, mode, setup } from '../models/harness.ts';

const MANAGER = 'ag_manager0001';
const shipped = Priors.parse(JSON.parse(readFileSync(new URL('../../../resources/model-priors.json', import.meta.url), 'utf8')));
const listed = (id: string, tools: boolean): EngineModel => ({ model: id, name: id, efforts: ['none'], tools });

async function sarasPc() {
  const h = setup({ priors: shipped });
  h.accounts.upsert(account('acc_ollama', 'ollama', { baseUrl: 'http://127.0.0.1:11434' }), false);
  h.accounts.candidates = (engine: EngineId, name?: string) => selectCandidates(h.accounts.accounts, engine, h.clock.now(), name);
  h.engine('compatible').lists.set('ollama', [listed('gemma3:1b', false), listed('gemma4:12b', true), listed('gpt-oss:120b-cloud', true), listed('llama3.2:3b', true)]);
  await h.catalog.refresh({ force: true });
  const manager = agent(MANAGER, { mode: 'manager' });
  h.agents.set(MANAGER, manager);
  const managerMode = mode('manager-planner', { key: 'manager' });
  const services = h.services as unknown as Record<string, unknown>;
  services.modes = { get: () => managerMode };
  const table = new HandlerTable();
  registerProviders(table);
  const entry = table.get('routing.preview')!;
  assert.ok(allowedScope(entry.rule, { kind: 'owner' }));
  const ctx = { scope: { kind: 'owner' }, services: h.services, extras: {} as RpcExtras, topics: new Set<string>(), signal: new AbortController().signal, secure: secureScope({ kind: 'owner' }) } as unknown as HandlerContext;
  /** What the About card's footer asks (ui/lib/route-preview.ts): the Manager as it is, nothing else. */
  const footer = () => entry.handler({ agentId: MANAGER, ignorePin: false } as never, ctx) as Promise<RouteDecision>;
  /** The Manager's first turn: the start line Autark sends as the person's own (ui/onboarding/first-run.ts). */
  const firstTurn = () => h.router.route({ agent: manager, mode: managerMode, text: 'Ich habe hier gerade meine Firma eingerichtet – lass uns anfangen.' });
  return { footer, firstTurn };
}

test('first setup: the footer names the model the Manager\'s first turn runs on (gemma4:12b, not gpt-oss:120b-cloud)', async () => {
  const { footer, firstTurn } = await sarasPc();
  const turn = await firstTurn();
  assert.equal(turn.modelId, 'ollama:gemma4:12b', turn.reason);
  const preview = await footer();
  assert.deepEqual([preview.modelId, preview.category, preview.effort], [turn.modelId, turn.category, turn.effort], preview.reason);
});
