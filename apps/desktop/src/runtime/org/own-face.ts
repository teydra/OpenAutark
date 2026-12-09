// An agent's own task "Give yourself a face" (3.4.24 faces & voices, Stanislaus 09.12.2026: every agent its own face; 
// one mechanism, the one shared style for every company). ONE function makes it – giveOwnFaceTask – and it has exactly two callers: a hire
// (Org.create, via OrgDeps.hired – first setup, agents.create, duplicate) and the company open (main.ts giveTeamFaceTasks, after
// an update, for every agent that has none yet). The task is the agent's own (made by it, owned by it): it wakes only the agent,
// no line in a chat and no ping to the person. Its key is stable – `face-voice:<agentId>` – so an agent gets it once, however
// often a start runs, and a task the agent finished or the person dropped is not made again. The agent does the work in its own run
// with the agent-portrait skill: a look line (agents.update look) and the portrait (media.image or its engine's image tool).
// A photo the person chose is never replaced (tools/builtin/agent-avatar.ts personPhoto), so such an agent gets no task.
// The voice half is PR B's (needsVoice, VOICE_STEP): a hook here – the same key, the same task, one more step.
// Owns: when an agent needs the task, its words and its key. Never: draws a portrait, changes an avatar or a look, or wakes
// an agent that lives on another PC.

import type { Agent } from '../../shared/model/org.ts';
import type { RuntimeServices } from '../contracts.ts';
import { homeElsewhere } from '../devices/sync/home.ts';

export type FaceServices = Pick<RuntimeServices, 'tasks' | 'org' | 'db' | 'log'>;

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
export function giveOwnFaceTask(s: FaceServices, agent: Agent): string | undefined {
  if (agent.archivedAt !== undefined || (!needsFace(agent) && !needsVoice(agent))) return undefined;
  try {
    if (homeElsewhere(s, agent.id)) return undefined; // its home PC makes it when that PC runs this version
    const view = s.tasks.create({
      title: FACE_TASK_TITLE, notes: faceTaskNotes(), createdBy: agent.id, assigneeKind: 'agent', assigneeId: agent.id,
      doneWhen: 'agents.list shows my avatar as image and my look line.',
      origin: { source: 'system', label: 'Face and voice' },
    }, { clientId: faceTaskKey(agent.id) });
    return view.id;
  } catch (error) {
    s.log.warn('face task not made', { agentId: agent.id, error: String(error) });
    return undefined;
  }
}

/** The company open (main.ts): the task for every active agent that needs one and has none; how many it looked at. */
export function giveTeamFaceTasks(s: FaceServices): number {
  let given = 0;
  for (const agent of s.org.list()) if (giveOwnFaceTask(s, agent)) given++;
  return given;
}
