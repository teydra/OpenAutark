// Calls rebuilt (DESIGN 07.12.2026 §2.4, owner: "add people/agents by tapping them, or just talk and every AI listens"):
// who is in the call, on the in-call screen. The agents the voice speaks for as big faces (a ring on who speaks now) with
// their Digest line under each ("running tests · 2m", "idle" – tap: their live work page); a long
// press or right click on a face: Send to background, Remove, Show work. The agents in the background as one line
// ("Listening: Cleo, Dan +8 ›") that opens their list with Bring in; the Gate's quiet line under it, and why an agent hung up; people in the call or
// ringing as a line of names. With a call floor the face of the agent who speaks next has a dashed ring.
// Owns: the roster's markup and its menus. Never: changes roles itself (call-live-store.ts setRole).

import { useRef, useState } from 'preact/hooks';
import type { CallAgentState, CallLiveState } from '../../shared/model/call-live.ts';
import { Avatar, AgentAvatar } from '../lib/avatar.tsx';
import { useContextMenu } from '../lib/context-menu.tsx';
import { peopleMap } from '../lib/people.ts';
import { Popover } from '../lib/popover.tsx';
import { go } from '../lib/router.ts';
import { knownAgentMap } from '../lib/store.ts';
import { Icon } from '../lib/ui.tsx';
import { callStops } from './call-stops.ts';
import { StopRun } from '../chat/StopRun.tsx';
import { setRole } from './call-live-store.ts';
import { digestLine, gateLine, hungUpLines, inAgents, listeningAgents, listeningLine, whyLine } from './in-call-model.ts';

/** An agent's face: its own picture when this device knows it, else its initials. */
export function Face(props: { agentId: string; name: string; size: number; working?: boolean }) {
  return knownAgentMap.value.has(props.agentId) || peopleMap.value.has(props.agentId)
    ? <AgentAvatar agentId={props.agentId} size={props.size} working={props.working} />
    : <Avatar name={props.name} seed={props.agentId} size={props.size} working={props.working} agent />;
}

function CallStops({ agent, chatId }: { agent: CallAgentState; chatId: string }) {
  const stops = callStops(agent, chatId);
  if (!stops.length) return null;
  return <div class="call-stops">{stops.map((stop) => (
    <div key={stop.runId}>
      {stop.label && <span>{stop.label}</span>}
      <StopRun runId={stop.runId} name={stop.name} shown={stop.shown} />
    </div>
  ))}</div>;
}

function InFace(props: { state: CallLiveState; agent: CallAgentState; size: number }) {
  const { agent, state } = props;
  const menu = useContextMenu(() => [{ items: [
    { label: 'Send to background', icon: 'arrow-down', onSelect: () => setRole(state.callId, agent.agentId, 'listening') },
    { label: 'Show work', icon: 'terminal-window', onSelect: () => go.work(agent.agentId) },
  ] }, { items: [{ label: 'Remove from call', icon: 'x', danger: true, onSelect: () => setRole(state.callId, agent.agentId, 'out') }] }]);
  const line = digestLine(agent);
  const why = whyLine(agent);
  const next = !agent.speaking && state.floor?.next?.agentId === agent.agentId; // the call floor: brought in to speak next (FloorQueue.tsx)
  return (
    <li class={`call-in${agent.speaking ? ' speaking' : ''}${next ? ' next' : ''}`} data-agent={agent.agentId} {...menu}>
      <span class="call-in-face"><Face agentId={agent.agentId} name={agent.name} size={props.size} working={agent.working} /></span>
      <span class="call-in-name">{agent.name}{agent.agentId === state.lead && <span class="call-lead" title="Picks up first"> · lead</span>}</span>
      <button type="button" class="call-in-doing" title={`What ${agent.name} does now – open the work`} onClick={() => go.work(agent.agentId)}>{line}</button>
      <CallStops agent={agent} chatId={state.conversationId} />
      {why && <span class="call-in-why">{why}</span>}
    </li>
  );
}

/** The faces of the agents in, their lines, the listening line, the Gate's line and the people. */
export function Roster(props: { state: CallLiveState; now: number; compact?: boolean }) {
  const { state } = props;
  const faces = inAgents(state);
  const listening = listeningLine(state);
  const gate = gateLine(state);
  const people = state.people.filter((person) => person.state === 'in' || person.state === 'ringing');
  return (
    <div class="call-roster">
      <ul class="call-in-list" aria-label="In the call" data-count={faces.length}>
        {faces.map((agent) => <InFace key={agent.agentId} state={state} agent={agent} size={props.compact ? 44 : faces.length > 2 ? 56 : 72} />)}
      </ul>
      {people.length > 0 && <p class="call-people">{people.map((person) => `${person.name}${person.state === 'ringing' ? ' (ringing)' : ''}`).join(' · ')}</p>}
      {listening && <ListeningLine state={state} text={listening} />}
      {gate && <p class="call-gate-line" role="status">{gate}</p>}
      {hungUpLines(state, props.now).map((line) => <p key={line} class="call-hung-up" role="status">{line}</p>)}
    </div>
  );
}

/** "Listening: Cleo, Dan +8 ›" and the list of the background agents with Bring in. */
function ListeningLine(props: { state: CallLiveState; text: string }) {
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const agents = listeningAgents(props.state);
  return (
    <>
      <button ref={anchor} type="button" class="call-listening" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span>{props.text}</span><Icon name="caret-right" size={12} />
      </button>
      <Popover anchor={anchor.current} open={open} onClose={() => setOpen(false)} placement="bottom-start" label="Listening in the background" width={300} class="call-listening-list">
        <p class="muted">In the background – they hear the call at their next turn and cost nothing now.</p>
        <ul>
          {agents.map((agent) => (
            <li key={agent.agentId}>
              <Face agentId={agent.agentId} name={agent.name} size={28} />
              <span class="call-listening-name">{agent.name}<span class="muted"> · {digestLine(agent)}</span></span>
              <button type="button" class="button secondary small" onClick={() => setRole(props.state.callId, agent.agentId, 'in')}>Bring in</button>
              <CallStops agent={agent} chatId={props.state.conversationId} />
            </li>
          ))}
        </ul>
      </Popover>
    </>
  );
}
