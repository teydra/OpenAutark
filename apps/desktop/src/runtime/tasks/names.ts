// Words about a task for notes, lines and the agents' task texts: the names a note uses
// (namesFor – the owner's profile name, a colleague's, an agent's) and what a wait waits on (waitWords).
// Owns: those small reads. Never: wakes anyone or writes a task.

import { HUMAN_ID, SYSTEM_ID } from '../../shared/ids.ts';
import { externalMemberLabel, isPluginAuthor } from '../../shared/model/external-contacts.ts';
import { isPersonId } from '../../shared/model/people.ts';
import type { Task } from '../../shared/model/tasks.ts';
import { excerpt } from '../../shared/text/chat-names.ts';
import type { RuntimeServices } from '../contracts.ts';

export interface NoteNames { nameOf(id: string): string; zone: string }

/** What a waiting task waits on, in words ("Felix", "2 tasks", "something outside"). */
export function waitWords(task: Pick<Task, 'waitingOn'>, names: Pick<NoteNames, 'nameOf'>): string {
  const wait = task.waitingOn;
  if (!wait) return 'nothing';
  if (wait.on === 'who' || wait.on === 'paused') return wait.who ? names.nameOf(wait.who) : 'someone'; // a pause: who stopped it
  if (wait.on === 'task') return `${wait.ids?.length ?? 0} task${wait.ids?.length === 1 ? '' : 's'}`;
  return 'something outside';
}

/** The name of id X in a task's lines and notes: the one reading. */
export function nameOf(s: Partial<Pick<RuntimeServices, 'org' | 'settings' | 'people'>>, id: string): string {
  if (id === HUMAN_ID) { try { return s.settings?.get().profile.name?.trim() || 'the person'; } catch { return 'the person'; } }
  if (id === SYSTEM_ID) return 'Autark';
  if (isPersonId(id)) return s.people?.nameOf(id) ?? 'a colleague';
  return s.org?.get(id)?.name ?? externalMemberLabel(id) ?? id;
}

/** A task's title in a person's notice. One a plugin made stands behind the plugin's name: a notice is only words, and these are the plugin's. */
export function noticeTitle(task: Pick<Task, 'title' | 'createdBy'>): string {
  const title = excerpt(task.title, 80);
  return isPluginAuthor(task.createdBy) ? `${externalMemberLabel(task.createdBy)}: ${title}` : title;
}

/** The names and the time zone a note is written with. */
export function namesFor(s: Pick<RuntimeServices, 'org' | 'settings'> & Partial<Pick<RuntimeServices, 'people'>>, zone: string): NoteNames {
  return { zone, nameOf: (id: string) => nameOf(s, id) };
}
