// Small team pieces: an agent avatar with its real status (rotating ring only while a run of it runs, a small dot while
// the person paused it), the one-line status text, and the tiny muted "AI" after an agent's name in Team (B-041 §8:
// next to the rounded-square avatar, humans and AI are told apart at first sight; a person never gets it).
// Owns: their markup and accessible labels. Never: fakes a working state – "working" comes only from the running runs
// (lib/working.ts).

import type { Agent } from '../../shared/model/org.ts';
import { Avatar } from '../lib/ui.tsx';
import { isWorking, ownRun } from '../lib/working.ts';
import { AGENT_STATUS_LABELS, agentStatusLine, effectiveStatus } from './model.ts';

export function AgentStatusAvatar(props: { agent: Agent; size?: number; onClick?: (event: MouseEvent) => void }) {
  const { agent } = props;
  const status = effectiveStatus(agent, isWorking(agent.id));
  const label = status === 'idle' ? agent.name : `${agent.name} · ${AGENT_STATUS_LABELS[status]}`;
  return (
    <span class={`agent-status-avatar status-${status}`}>
      <Avatar name={agent.name} avatar={agent.avatar} seed={agent.id} size={props.size ?? 30} working={status === 'working'} title={label} onClick={props.onClick} agent />
      {status === 'paused' && <span class="agent-status-dot" aria-hidden="true" />}
    </span>
  );
}

export function agentLine(agent: Agent): string {
  return agentStatusLine(agent, ownRun(agent.id), isWorking(agent.id));
}

/** The tiny muted "AI" after an agent's name (Team lists, the agent and person pages). */
export function AiTag() {
  return <span class="ai-tag" title="AI agent">AI</span>;
}
