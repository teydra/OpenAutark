// The people a task may be given to from this connection ("Give to…" in the task menu – task-menu.ts – and a checklist
// point's owner – TaskPlan.tsx): the active people list in the owner's own session only (F-52: never on a phone or a
// colleague's device). Owns: that rule. Never: builds a menu or gives anything.

import type { Person } from '../../shared/model/people.ts';
import { people as peopleList } from '../lib/people.ts';
import { isOwner } from '../lib/session.ts';

const NO_PEOPLE: readonly Person[] = [];

export function recipientPeople(): readonly Person[] {
  return isOwner() ? peopleList.value : NO_PEOPLE;
}
