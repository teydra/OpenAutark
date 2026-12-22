// The app's own once-only tasks that came twice with a move (22.12.2026): an agent's face and voice (org/own-face.ts), the photo
// and the logo (org/picture-task.ts), the tasks from Autark (texts/tasks.ts). Until 2.1.101 the PC an agent moved to did not know
// that it had them and made them again. At every start, before any is given or taken up, the second ones are closed: the first
// one counts – open, done, or closed by the person, whose no then holds for the second too.
// Owns: which of two such tasks goes. Never: makes or reopens one, closes the first, or touches a task of an agent that lives on another PC.

import { SYSTEM_ID } from '../../shared/ids.ts';
import { ORIGINS } from '../../shared/model/origin.ts';
import { isFinished, type Task } from '../../shared/model/tasks.ts';
import type { RuntimeServices } from '../contracts.ts';
import { homeElsewhere } from '../devices/sync/home.ts';
import { needsFace, needsVoice } from '../org/own-face.ts';
import { FEED_ORIGIN } from '../texts/tasks.ts';
import { SECOND_ONE, TaskRepo } from './repo.ts';

/** Closes the second ones of the agents that live on this PC, without a word to anyone; how many. Never throws. */
export function endSecondOnes(s: Pick<RuntimeServices, 'tasks' | 'org' | 'db' | 'log'>): number {
  let ended = 0;
  try {
    const repo = new TaskRepo(s.db);
    const titles = new Set<string>();
    const second = [
      ...s.org.list().flatMap((agent) => {
        const own = repo.onceOnly(ORIGINS.faceAndVoice, agent.id);
        return own.slice(own[0]?.status === 'done' && (needsFace(agent) || needsVoice(agent)) ? 2 : 1); // its face was lost since: the one after it is wanted
      }),
      ...repo.onceOnly(ORIGINS.pictures, SYSTEM_ID).slice(1),
      ...repo.onceOnly(FEED_ORIGIN, SYSTEM_ID).filter((task) => titles.size === titles.add(task.title).size),
    ];
    const here = (task: Task) => task.assigneeKind === 'agent' && !!task.assigneeId && !homeElsewhere(s, task.assigneeId);
    for (const task of second) {
      if (isFinished(task.status) || !here(task)) continue;
      s.tasks.finish(task.id, { status: 'dropped', summary: SECOND_ONE, quiet: true }, SYSTEM_ID);
      ended++;
    }
  } catch (error) { s.log.warn('second ones of the once-only tasks not closed', { error: String(error) }); }
  if (ended) s.log.info('second ones of the once-only tasks closed', { tasks: ended });
  return ended;
}
