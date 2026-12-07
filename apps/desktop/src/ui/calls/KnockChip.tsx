// Calls rebuilt (DESIGN 07.12.2026 §2.6): an agent outside the call asked to join (call.invite on itself) – one chip per
// knocking agent on the in-call screen: its face, "Noel wants to join – “I built that page”", Let in / Not now
// (calls.role in / out). The voice asks the same out loud, but an agent from outside the call's chat comes in only by this
// tap (it then joins the chat) – a "yes" the voice heard does not do it (runtime/calls/live/calls-chat.ts mayJoin).
// Owns: the chip. Never: decides who may knock (the runtime's ring rules).

import { t } from '../lib/i18n.ts';
import type { CallAgentState } from '../../shared/model/call-live.ts';
import { setRole } from './call-live-store.ts';
import { Face } from './Roster.tsx';

export function KnockChip(props: { callId: string; agent: CallAgentState }) {
  const { agent } = props;
  return (
    <div class="call-knock" role="group" aria-label={t('calls.wantsIn', { name: agent.name })}>
      <Face agentId={agent.agentId} name={agent.name} size={28} />
      <span class="call-knock-text">{t('calls.wantsIn', { name: agent.name })}{agent.why ? <> – “{agent.why}”</> : null}</span>
      <span class="call-knock-actions">
        <button type="button" class="button primary small" onClick={() => setRole(props.callId, agent.agentId, 'in')}>{t('calls.letIn')}</button>
        <button type="button" class="button ghost small" onClick={() => setRole(props.callId, agent.agentId, 'out')}>{t('calls.notNow')}</button>
      </span>
    </div>
  );
}
