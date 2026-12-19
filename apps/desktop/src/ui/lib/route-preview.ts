// The model routing takes now for an agent as it is, its own pin included (routing.preview: router rules only, no model call):
// the agent page's Model row (team/Profile.tsx) and the first run's last card (onboarding/AboutCard.tsx).
// Owns: that one call as a hook. Never: picks, stores or guesses a model.

import { useEffect, useState } from 'preact/hooks';
import type { RouteDecision } from '../../shared/model/providers.ts';
import { rpc } from './rpc.ts';
import { can } from './session.ts';

/**
 * The route of `agentId`'s next turn (`conversationId`: in that chat). Undefined until it answers, when it fails and where
 * this connection may not ask. `again`: values on whose change it asks anew.
 */
export function useRoutePreview(agentId: string | null | undefined, conversationId: string | undefined, again: readonly unknown[] = []): RouteDecision | undefined {
  const key = agentId ? `${agentId} ${conversationId ?? ''}` : '';
  const allowed = can('routing.preview');
  const [answer, setAnswer] = useState<{ key: string; route: RouteDecision } | undefined>();
  useEffect(() => {
    if (!agentId || !allowed) return;
    let alive = true;
    rpc.call('routing.preview', { agentId, ...(conversationId ? { conversationId } : {}) })
      .then((route) => { if (alive) setAnswer({ key, route }); })
      .catch(() => { if (alive) setAnswer(undefined); }); // no route now: the answer from before is not true any more
    return () => { alive = false; };
  }, [key, allowed, ...again]);
  // an answer for another agent or chat is never shown
  return answer?.key === key ? answer.route : undefined;
}
