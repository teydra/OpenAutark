// An agent's own task "Give yourself a face" (3.4.24 faces & voices, Stanislaus 09.12.2026: every agent its own face; 
// one mechanism, the one shared style for every company). ONE function makes it – giveOwnFaceTask – and it has exactly two callers: a hire
// (Org.create, via OrgDeps.hired – first setup, agents.create, duplicate) and the company open (main.ts giveTeamFaceTasks, after
// an update, for every agent that has none yet). The task is the agent's own (made by it, owned by it): it wakes only the agent,
// no line in a chat and no ping to the person. Its key is stable – `face-voice:<agentId>` – so an agent gets it once, however
// often a start runs, and a task the agent finished or the person dropped is not made again. The agent does the work in its own run
// with the agent-portrait skill: a look line (agents.update look) and the portrait (media.image or its engine's image tool).
// A photo the person chose is never replaced (tools/builtin/agent-avatar.ts personPhoto), so such an agent gets no task.
// The task starts in a short wait (FACE_START_MS, staggered for a whole team): a portrait takes minutes, and the person's first chat
// with a new agent must not stand behind it; the follow-up at the end of the wait wakes the agent, which sets the task open.
// The voice half is PR B's (needsVoice, VOICE_STEP): a hook here – the same key, the same task, one more step.
// Owns: when an agent needs the task, its words and its key. Never: draws a portrait, changes an avatar or a look, or wakes
// an agent that lives on another PC.

import type { Agent } from '../../shared/model/org.ts';
import type { RuntimeServices } from '../contracts.ts';
import { homeElsewhere } from '../devices/sync/home.ts';

export type FaceServices = Pick<RuntimeServices, 'tasks' | 'org' | 'db' | 'log' | 'clock'>;

/** How long the task waits before the agent starts, and the step between agents when a whole team gets it (the company open). */
export const FACE_START_MS = 5 * 60_000;
export const FACE_STAGGER_MS = 90_000;

/** The one key of an agent's face-and-voice task (tasks.client_id): never a second task for the same agent. */
export const faceTaskKey = (agentId: string): string => `face-voice:${agentId}`;

/** Its title – the same words for everyone; PR B's voice step makes it "Give yourself a face and a voice". */
export const FACE_TASK_TITLE = 'Give yourself a face';

/** Hook for PR B: whether the agent still needs its own voice (PR A: the voice half is not built, so never). */
export function needsVoice(_agent: Agent): boolean { return false; }

/** The voice step PR B adds to the task's notes ('' in PR A). */
export const VOICE_STEP = '';

/** Whether the agent still needs a face: no portrait image (initials or an emoji stand in). A photo the person chose is an image, so it stays. */
export function needsFace(agent: Agent): boolean { return agent.avatar.kind !== 'image'; }

/** What the task says: the agent's own words to itself. */
export function faceTaskNotes(): string {
  return [
    'This is my own task, made once for me. The person is not asked and hears nothing about it.',
    'It waits a few minutes on purpose, so my first chat is not held up behind it. When the follow-up comes I set it open (tasks.update) and start.',
    'I open the skill agent-portrait and follow it: pick my seeds, read the team look lines (agents.list), write my own look line and set it with agents.update look, make the portrait in the shared style of the skill and set it as my avatar.',
    'No image tool or model yet: I write my look line now and wait ("an image model") until one is connected, then finish the portrait.',
    ...(VOICE_STEP ? [VOICE_STEP] : []),
  ].join('\n');
}

/**
 * Gives `agent` its own task – once. Returns the task id, or undefined when the agent needs nothing (it has a face – a photo of the
 * person's too –, is archived or lives on another PC) or there is no task service yet. A second call returns the first task's id
 * (tasks.create answers a known client id with the task it made).
 */
export function giveOwnFaceTask(s: FaceServices, agent: Agent, startInMs: number = FACE_START_MS): string | undefined {
  if (agent.archivedAt !== undefined || (!needsFace(agent) && !needsVoice(agent))) return undefined;
  try {
    if (homeElsewhere(s, agent.id)) return undefined; // its home PC makes it when that PC runs this version
    const view = s.tasks.create({
      title: FACE_TASK_TITLE, notes: faceTaskNotes(), createdBy: agent.id, assigneeKind: 'agent', assigneeId: agent.id,
      doneWhen: 'agents.list shows my avatar as image and my look line.',
      waitingOn: { on: 'outside', why: 'it starts in a few minutes, so my first chat is not held up', until: s.clock.now() + startInMs },
      origin: { source: 'system', label: 'Face and voice' },
    }, { clientId: faceTaskKey(agent.id) });
    return view.id;
  } catch (error) {
    s.log.warn('face task not made', { agentId: agent.id, error: String(error) });
    return undefined;
  }
}

/** The company open (main.ts): the task for every active agent that needs one (an agent that has one keeps it); how many tasks it came to. */
export function giveTeamFaceTasks(s: FaceServices): number {
  let given = 0;
  for (const agent of s.org.list()) if (giveOwnFaceTask(s, agent, FACE_START_MS + given * FACE_STAGGER_MS)) given++; // one after the other: 20 agents are not 20 image runs at once
  return given;
}
