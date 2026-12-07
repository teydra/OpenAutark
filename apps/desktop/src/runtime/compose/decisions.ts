// Composition of the decision hub: a connection on the decision protocol when there is one (decision/systemone.ts); for the
// task router's picks then the ChatGPT plan's lean call (engines/lean-codex.ts: a strong model, no tool or instruction of
// Codex's, the task's pictures and documents), while the Decisions use stands on automatic and the plan has quota; then a
// cheap connected model with structured output (decision/llm-fallback.ts over decision/engine-runner.ts), routed like any
// helper call (the Decisions use of settings.json's Models section, routing.decision; 'auto' = nothing picked yet). With no
// model connected every answer is "no answer" and callers use their own rules.
// Owns: this wiring. Never: calls models itself or reads secrets.

import type { RuntimeServices } from '../contracts.ts';
import { DecisionHub } from '../decision/service.ts';
import { LlmDecisionBackend } from '../decision/llm-fallback.ts';
import { SystemOneBackend } from '../decision/systemone.ts';
import { createEngineRunner } from '../decision/engine-runner.ts';
import { leanReady, leanRunner } from '../engines/lean-codex.ts';
import { USE_AUTO, useValue } from '../../shared/model/models-uses.ts';

export function createDecisionHub(services: () => RuntimeServices): DecisionHub {
  const s = services;
  const runner = createEngineRunner({
    get engines() { return s().engines; },
    get router() { return s().router; },
    get accounts() { return s().accounts; },
    get catalog() { return s().catalog; },
    get paths() { return s().paths; },
    get clock() { return s().clock; },
    get notifications() { return s().notifications; }, // a helper call that finds a plan signed out: the one sign-in to-do
    get log() { return s().log; }, // B-089: the runner's own line when another way answered a helper call
    get settings() { return s().settings; }, // 30.11.2026: whether a helper call may cost money (accounts/paid-lock.ts)
  } as Parameters<typeof createEngineRunner>[0]);
  return new DecisionHub({
    backends: [
      new SystemOneBackend({ services: s, now: () => s().clock.now() }), // a connection on the decision protocol, when there is one
      // The same question and schema as the way below, on another runner. Only the router's picks here, and beside it the
      // company picture's digest – the two jobs the owner asked the lean call for: its endpoint is undocumented, so it
      // serves no other decision until the router's replay test shows that it holds.
      new LlmDecisionBackend(leanRunner(s), (request) => request?.purpose === 'route' && useValue(s().settings.get().routing, 'decision') === USE_AUTO && leanReady(s()), () => s().clock.now(), 'codex-lean'),
      new LlmDecisionBackend(runner, () => s().catalog.list().some((model) => model.available), () => s().clock.now()),
    ],
    redact: (text) => s().secrets.redact(text),
    log: s().log,
  });
}
