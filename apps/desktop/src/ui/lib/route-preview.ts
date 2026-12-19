// The model routing takes now for an agent (routing.preview: router rules only, no model call) – with nothing chosen in a
// picker, or as the agent is (its own pin included: the agent page's Model row for an agent that has not run yet, the first
// run's last card in onboarding/AboutCard.tsx). 19.12.2026 (owner): there is no "Auto" option – a picker shows a model.
// Owns: that one call as a hook. Never: picks, stores or guesses a model.

import { useEffect, useState } from 'preact/hooks';
import type { RouteDecision } from '../../shared/model/providers.ts';
import { rpc } from './rpc.ts';
import { can } from './session.ts';

/**
 * The route for `agentId` with nothing chosen in the picker (`conversationId`: in that chat). Undefined until it
 * answers, when it fails and where this connection may not ask. `again`: values on whose change it asks anew.
 * `ignorePin` false: what the agent runs on as it is, its own pin included (the first run's last card).
 */
export function useRoutePreview(agentId: string | null | undefined, conversationId: string | undefined, again: readonly unknown[] = [], ignorePin = true): RouteDecision | undefined {
  const key = agentId ? `${agentId} ${conversationId ?? ''}` : '';
  const allowed = can('routing.preview');
  const [answer, setAnswer] = useState<{ key: string; route: RouteDecision } | undefined>();
  useEffect(() => {
    if (!agentId || !allowed) return;
    let alive = true;
    rpc.call('routing.preview', { agentId, ...(conversationId ? { conversationId } : {}), ignorePin })
      .then((route) => { if (alive) setAnswer({ key, route }); })
      .catch(() => undefined);
    return () => { alive = false; };
  }, [key, allowed, ...again]);
  // an answer for another agent or chat is never shown
  return answer?.key === key ? answer.route : undefined;
}
