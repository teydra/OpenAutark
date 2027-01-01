// An agent's own task "Give yourself a face and a voice" (3.4.24 faces & voices, Stanislaus 09.12.2026: every agent its own face and voice;
// one mechanism, the one shared style for every company). ONE function makes it – giveOwnFaceTask – and it has exactly two callers: a hire
// (Org.create, via OrgDeps.hired – first setup, agents.create, duplicate) and the company open (main.ts giveTeamFaceTasks, after
// an update, for every agent that has none yet). The task is the agent's own (made by it, owned by it): it wakes only the agent,
// no line in a chat and no ping to the person. Its key is stable – `face-voice:<agentId>` – so an agent gets it once, however
// often a start runs, and a task the person dropped is not made again; one the agent finished is made once more (once, never again: faceTaskAgainKey) when the company opens and the agent has no face or voice – lost to a stale row, 10.12.2026. The agent does the work in its own run
// with the skill page team/portrait: a look line (agents.update look) and the portrait (media.image or its engine's image tool).
// No step of it needs a shell or a permission (Konrad 10.12.2026: in Secure mode a dice roll in the shell asked the person,
// and their first question waited behind that ask): the app rolls the portrait's dice into the task and picks the voice
// (agents.update voice "auto").
// A photo the person chose is never replaced (tools/builtin/agent-avatar.ts personPhoto): an agent with a photo and a voice gets no task,
// one with a photo and no voice gets the task for its voice only. The voice is the last step of the same skill (agents.update
// voice "auto": the app picks one of this company's calls that no teammate has).
// Initials can be the wish itself (1.1.113, 01.01.2027: every picture was taken away by hand, and the next start made a second task that
// brought them back). Two things say so, and then only the voice is the agent's to set: initials or an emoji put in a picture's place
// (avatar.chosen, kept by org/patch.ts; a stale row leaves no such mark), and the company's switch profile.agentPortraits off
// (Settings › Company) – also for a new hire. A task that is still open follows at once: it asks for the voice only, or is over.
// "Make a new portrait" stays: that is the person asking.
// The task starts in a short wait (FACE_START_MS, staggered for a whole team): a portrait takes minutes, and the person's first chat
// with a new agent must not stand behind it. It is a delayed start (the task's `at`, tasks/due.ts): at that time the task
// is open by itself and the agent is woken – a plain wait left it waiting, and agents read that as "not yet" (10.12.2026).
// A new company's first answer never waits on this: until an agent has finished a first reply (onboarding/first-answer.ts)
// the wait has no time at all; that reply runs the company open's function again (main.ts), which sets it.
// "Make a new portrait" (Settings › agent) is the SAME task, made by the same function with an `again` stamp: a fresh key, no wait.
// Owns: when an agent needs the task, its words and its key. Never: draws a portrait, changes an avatar or a look, or wakes
// an agent that lives on another PC.

import { HUMAN_ID, SYSTEM_ID } from '../../shared/ids.ts';
import { ORIGINS } from '../../shared/model/origin.ts';
import type { Agent } from '../../shared/model/org.ts';
import type { Task } from '../../shared/model/tasks.ts';
import type { RuntimeServices } from '../contracts.ts';
import { homeElsewhere } from '../devices/sync/home.ts';
import { firstAnswered } from '../onboarding/first-answer.ts';
import { TaskRepo } from '../tasks/repo.ts';

export type FaceServices = Pick<RuntimeServices, 'tasks' | 'org' | 'db' | 'log' | 'clock'> & { settings?: Pick<RuntimeServices['settings'], 'get'> };

/** How long the task waits before the agent starts, and the step between agents when a whole team gets it (the company open). */
export const FACE_START_MS = 5 * 60_000;
export const FACE_STAGGER_MS = 90_000;

/** Why the task waits before its start – and how a task from 0.3.44, made without `opens`, is told apart from a wait the agent set. */
export const FACE_WAIT_WHY = 'it starts in a few minutes, so my first chat is not held up';

/**
 * The portrait's dice (team/portrait, step 2): its lists and how many sparks each has. The app rolls them – a model
 * picks the same few by itself, and a shell roll asks the person for permission in Secure mode.
 */
export const PORTRAIT_DICE = { hair: 36, clothing: 32, artefact: 32, vibe: 16, age: 12, build: 12 } as const;

const rollDice = (): string => Object.entries(PORTRAIT_DICE).map(([list, sparks]) => `${list} ${1 + Math.floor(Math.random() * sparks)}`).join(', ');

/** The one key of an agent's face-and-voice task (tasks.client_id): never a second task for the same agent. */
export const faceTaskKey = (agentId: string): string => `face-voice:${agentId}`;

/** The key of the one more task an agent gets when its first is done and it has lost its face or voice since. One fixed key: a drop of it is final, and an agent that cannot make a face is not asked every day. */
export const faceTaskAgainKey = (agentId: string): string => `face-voice:${agentId}:again`;

/** Its title – the same words for everyone: what the agent still needs. */
export const FACE_TASK_TITLE = 'Give yourself a face and a voice';
export const FACE_ONLY_TITLE = 'Give yourself a face';
export const VOICE_ONLY_TITLE = 'Give yourself a voice';

const FACE_DONE = 'agents.list shows my avatar as image and my look line.';

/** The title of the task the person asks for with "Make a new portrait". */
export const NEW_PORTRAIT_TITLE = 'Make a new portrait';

/** The key of one "new portrait" ask: the agent and the moment of the click, so each click is its own task. */
export const newPortraitKey = (agentId: string, now: number): string => `new-portrait:${agentId}:${now}`;

/** Whether the agent still needs a voice: none set yet (a voice the person or an older version set stays). */
export function needsVoice(agent: Agent): boolean { return !agent.voice?.name; }

/**
 * Whether the agent still needs a face: no portrait image (initials or an emoji stand in), and nobody put them there in a picture's
 * place. A photo the person chose is an image, so it stays.
 */
export function needsFace(agent: Agent): boolean { return agent.avatar.kind !== 'image' && agent.avatar.chosen !== true; }

/** The company's switch: whether its agents make a portrait by themselves. On until a person turns it off. */
export function portraitsOn(settings: FaceServices['settings']): boolean { return settings?.get().profile?.agentPortraits !== false; }

/**
 * What the task says: only what the skill cannot know – to open team/portrait – and why this task exists (the skill holds every
 * step: seeds, look line, the portrait, the photo that stays, no image model yet).
 */
export function faceTaskNotes(asked: boolean, agent: Agent, face = needsFace(agent)): string {
  const needs = [...(face ? ['face'] : []), ...(needsVoice(agent) ? ['voice'] : [])].join(' and ');
  const why = asked ? 'The person asked me for a new portrait.' : `I have no ${needs} of my own yet; this task is mine, the person is not asked.`;
  const dice = asked || face ? [`Dice the app rolled for my portrait: ${rollDice()}.`] : [];
  return ['Open team/portrait (knowledge.open team/portrait) and follow it.', why, ...dice].join('\n');
}

/** The words of the agent's own task, for what it still needs. */
function ownWords(agent: Agent, face: boolean): Pick<Task, 'title' | 'notes'> & { doneWhen: string } {
  const notes = faceTaskNotes(false, agent, face);
  if (!needsVoice(agent)) return { title: FACE_ONLY_TITLE, notes, doneWhen: FACE_DONE };
  return face ? { title: FACE_TASK_TITLE, notes, doneWhen: 'agents.list shows my avatar as image, my look line and my voice.' }
    : { title: VOICE_ONLY_TITLE, notes, doneWhen: 'agents.list shows my voice.' };
}

/** An open task of the agent's own follows the company's wish: initials wanted, it asks for the voice alone or is over; portraits wanted again, it asks for both. */
function followWish(s: FaceServices, agent: Agent, own: Task[], face: boolean): void {
  for (const task of own) {
    if (task.status !== 'open' && task.status !== 'waiting') continue;
    const asksFace = task.title === FACE_TASK_TITLE || task.title === FACE_ONLY_TITLE;
    if (face ? task.title !== VOICE_ONLY_TITLE : !asksFace || agent.avatar.kind === 'image') continue; // an image: its own run is at it
    if (face || needsVoice(agent)) s.tasks.update(task.id, ownWords(agent, face), SYSTEM_ID);
    else s.tasks.finish(task.id, { status: 'done', summary: 'Initials are wanted here; no portrait is needed.', quiet: true }, SYSTEM_ID);
  }
}

/**
 * Gives `agent` its own task – once. Returns the task id, or undefined when the agent needs nothing (it has a face – a photo of the
 * person's too –, is archived or lives on another PC) or there is no task service yet. A second call returns the first task's id
 * (tasks.create answers a known client id with the task it made).
 * `again`: the person asked for a new portrait at that moment (Date.now()) – a task of its own under a fresh key, made by the person
 * for the agent, starting now, whatever the agent looks like (a photo of the person's stays: the avatar tool refuses to replace it).
 */
export function giveOwnFaceTask(s: FaceServices, agent: Agent, options: { startInMs?: number; again?: number } = {}): string | undefined {
  const { startInMs = FACE_START_MS, again } = options;
  if (agent.archivedAt !== undefined) return undefined;
  try {
    const face = needsFace(agent) && portraitsOn(s.settings);
    // The agent's own ones, also those it brought from the PC it lived on before: their key stayed there.
    const mine = () => new TaskRepo(s.db).onceOnly(ORIGINS.faceAndVoice, agent.id);
    if (again === undefined && agent.avatar.kind === 'image' && !needsVoice(agent)) return undefined;
    if (homeElsewhere(s, agent.id)) return undefined; // its home PC makes it when that PC runs this version
    const asked = again !== undefined;
    // Before the first answer there is no face task at all: the first-answer callback (main.ts) gives the whole team theirs.
    if (!asked && !firstAnswered(s)) return undefined;
    if (!asked) followWish(s, agent, mine(), face);
    if (!asked && !face && !needsVoice(agent)) return undefined;
    const at = s.clock.now() + startInMs; // staggered, so a whole team does not draw at once
    const input = {
      ...(asked ? { title: NEW_PORTRAIT_TITLE, notes: faceTaskNotes(true, agent), doneWhen: FACE_DONE } : ownWords(agent, face)), createdBy: asked ? HUMAN_ID : agent.id, assigneeKind: 'agent' as const, assigneeId: agent.id,
      ...(asked ? {} : { at, waitingOn: { on: 'outside' as const, why: FACE_WAIT_WHY } }), // the wait opens at its time (tasks/due.ts)
      origin: ORIGINS.faceAndVoice,
    };
    const own = asked ? [] : mine();
    let view: Task = own[0] ?? s.tasks.create(input, { clientId: asked ? newPortraitKey(agent.id, again) : faceTaskKey(agent.id) });
    // 3.4.24 fix: the once-per-agent task is done, yet the agent has no face or voice now (a sync wiped them, 10.12.2026): one new
    // task, once (a fixed key: tasks.create returns the known one afterwards). A task the person dropped stays dropped.
    if (!asked && view.status === 'done') view = own[1] ?? s.tasks.create(input, { clientId: faceTaskAgainKey(agent.id) });
    // A task an older build left waiting without a time gets one.
    if (view.status === 'waiting' && view.waitingOn?.why === FACE_WAIT_WHY && view.at === undefined) s.tasks.update(view.id, { at }, SYSTEM_ID);
    return view.id;
  } catch (error) {
    s.log.warn('face task not made', { agentId: agent.id, error: String(error) });
    return undefined;
  }
}

/** The company open and its first answer (main.ts): the task for every active agent that needs one (an agent that has one keeps it); how many tasks it came to. */
export function giveTeamFaceTasks(s: FaceServices): number {
  let given = 0;
  for (const agent of s.org.list()) if (giveOwnFaceTask(s, agent, { startInMs: FACE_START_MS + given * FACE_STAGGER_MS })) given++; // one after the other: 20 agents are not 20 image runs at once
  return given;
}

/** The switch in Settings › Company works at once: the open tasks follow it, and turned on again it gives the missing ones. */
export function followPortraitSwitch(s: FaceServices & Pick<RuntimeServices, 'bus' | 'settings'>): () => void {
  let on = portraitsOn(s.settings);
  return s.bus.on('settings.updated', () => {
    const now = portraitsOn(s.settings);
    if (now === on) return;
    on = now;
    giveTeamFaceTasks(s);
  });
}
