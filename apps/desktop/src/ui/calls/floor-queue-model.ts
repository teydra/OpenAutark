// Meetings with AIs F2 (workspace dev/meetings/SIMPLICITY.md; owner 07.12.2026: "everyone sees who speaks and who wants to
// speak"): the call floor's queue as the in-call screen draws it – who is next (brought in, about to speak) and who wants
// to speak, first come first, each with Luna's few words on what it would add. Read from the call's one live state
// (CallLiveState.floor, shared/model/call-floor.ts); who speaks is the face's ring (CallAgentState.speaking), not here.
// Nothing without a floor: a one-agent call or the floor switched off shows exactly what it showed before.
// Owns: this rule. Never: renders, reads stores or the clock, decides turns (runtime/calls/floor).

import type { CallLiveState } from '../../shared/model/call-live.ts';

export interface FloorRow { agentId: string; name: string; about: string }
export interface FloorQueueView {
  /** Brought in and about to speak; "Not now" takes it back. */
  next?: FloorRow;
  /** Waiting, oldest first: "Let speak" or "Not now". */
  wants: FloorRow[];
}

/** The queue to show, or undefined when there is nothing (no floor, nobody next or waiting). */
export function floorQueue(state: Pick<CallLiveState, 'floor' | 'agents'>): FloorQueueView | undefined {
  const floor = state.floor;
  if (!floor) return undefined;
  const name = (agentId: string) => state.agents.find((agent) => agent.agentId === agentId)?.name ?? agentId;
  const speaking = state.agents.find((agent) => agent.speaking)?.agentId;
  const next = floor.next && floor.next.agentId !== speaking ? { agentId: floor.next.agentId, name: name(floor.next.agentId), about: floor.next.about ?? '' } : undefined;
  const wants = floor.queue.filter((bid) => bid.agentId !== speaking).map((bid) => ({ agentId: bid.agentId, name: name(bid.agentId), about: bid.about }));
  if (!next && wants.length === 0) return undefined;
  return { ...(next ? { next } : {}), wants };
}
