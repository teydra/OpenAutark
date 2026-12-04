// Small team pieces: an agent avatar with its real status (rotating ring only while a run of it runs, a small dot while
// the person paused it or it stopped with work open), the one-line status text, and the tiny muted "AI" after an agent's name
// in Team (B-041 §8: next to the rounded-square avatar, humans and AI are told apart at first sight; a person never gets it).
// 04.12.2026: the state is one of five words – Working, Not finished, Stuck, Free, Paused (lib/working.ts presenceOfAgent); a
// Not finished agent has an amber dot, a Stuck one a red dot, each with its tooltip (nobody is told of a stuck agent, so the
// tooltip names no lead).
// Owns: their markup and accessible labels. Never: fakes a working state – "working" comes only from the running runs
// (lib/working.ts).

import type { Agent } from '../../shared/model/org.ts';
import { Avatar } from '../lib/ui.tsx';
import { isWorking, ownRun, presenceOfAgent } from '../lib/working.ts';
import { agentStatusLine } from './model.ts';

export function AgentStatusAvatar(props: { agent: Agent; size?: number; onClick?: (event: MouseEvent) => void }) {
  const { agent } = props;
  const shown = presenceOfAgent(agent);
  const label = shown.key === 'idle' ? agent.name : `${agent.name} · ${shown.label}`;
  return (
    <span class={`agent-status-avatar status-${shown.key}`}>
      <Avatar name={agent.name} avatar={agent.avatar} seed={agent.id} size={props.size ?? 30} working={shown.key === 'working'} title={shown.tip ? `${label}. ${shown.tip}` : label} onClick={props.onClick} agent />
      {(shown.key === 'paused' || shown.key === 'open' || shown.key === 'stuck') && <span class="agent-status-dot" aria-hidden="true" />}
    </span>
  );
}

export function agentLine(agent: Agent): string {
  const line = agentStatusLine(agent, ownRun(agent.id), isWorking(agent.id));
  const shown = presenceOfAgent(agent);
  return (shown.key === 'open' || shown.key === 'stuck') && line === agent.role ? shown.label : line; // stopped with work open: the person reads it before the role
}

/** The tiny muted "AI" after an agent's name (Team lists, the agent and person pages). */
export function AiTag() {
  return <span class="ai-tag" title="AI agent">AI</span>;
}
