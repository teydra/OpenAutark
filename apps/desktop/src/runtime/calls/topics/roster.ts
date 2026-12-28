// Who already has this meeting, not who is in the call. A room open to the company
// does not give a member's own agents a view into their employer's meetings.
// Owns: current room and company rights, names and the person ids used by calls.
// Never: enrols anyone, starts an agent, or mistakes permission to ask for admission.

import { HUMAN_ID } from '../../../shared/ids.ts';
import { accessOf, inMeeting } from '../../../shared/model/meeting.ts';
import type { RoomCandidate } from '../../../shared/model/room-topics.ts';
import type { RuntimeServices } from '../../contracts.ts';
import { removedHere } from '../../devices/removed-here.ts';
import { fromEmployer } from '../../devices/sync/employee.ts';
import { isSeat } from '../../devices/sync/home.ts';
import { fromCompany } from '../../devices/sync/own-room.ts';
import { memberHere, userEntries } from '../../numbers/entries.ts';
import { selfNumbers } from '../../numbers/store.ts';
import { PeopleRepo } from '../../people/repo.ts';
import { ownerPersonId } from '../call-row.ts';

export function meetingHere(s: RuntimeServices, conversationId: string, admission = false) {
  const chat = s.chats.get(conversationId);
  if (!chat || chat.archivedAt !== undefined || removedHere(s.db)) return;
  const settings = chat.settings;
  const access = accessOf(settings);
  if (!access || settings.temporary || settings.source || settings.direct || (settings.outsideLink && !admission)
    || (access === 'company' && settings.ownOf)) return;
  const members = s.chats.members(conversationId).filter(m => m.leftAt === undefined);
  const humans = members.filter(m => m.kind === 'human');
  const agents = new Set(members.filter(m => m.kind === 'agent').map(m => m.memberId));
  return {
    access, settings, humans,
    agent: (id: string) => access === 'company' || agents.has(id),
    person: (ref: string) => inMeeting(ref, settings, humans),
  };
}

/** For topic offers and the authorized presence read. Check the caller before
 * assembling candidates. A seat sees a translated membership list in which
 * 'human' means the employee, not the company's first CEO. `admission` is for the door only:
 * a meeting with its own Meet, Teams or Zoom link has one too, but no matching or presence. */
export function roomRoster(s: RuntimeServices, conversationId: string, viewer?: string, use?: { admission: true }): RoomCandidate[] {
  const room = meetingHere(s, conversationId, use?.admission);
  if (!room || (viewer !== undefined && !room.agent(viewer))) return [];
  const seat = memberHere(s.db) || isSeat(s.db);
  if (seat && fromCompany(s.db, conversationId)) return [];
  const eligible = s.org.list().filter(a => a.archivedAt === undefined && a.status !== 'paused'
    && room.agent(a.id) && !fromEmployer(s.db, a.id, true));
  if (viewer !== undefined && !eligible.some(a => a.id === viewer)) return [];
  const out: RoomCandidate[] = eligible.map(({ id, name, role }) => ({ id, kind: 'agent', name, role }));

  const people = new PeopleRepo(s.db);
  const me = ownerPersonId(s);
  // numbers.users() can assign numbers on a read. Never do that for a lookup.
  const profile = s.settings?.get().profile?.name ?? '';
  for (const user of userEntries(s.db, profile, selfNumbers(s.db)?.user)) {
    if (user.kind !== 'human' || user.status !== 'active') continue;
    if (me === 'pc:here' && user.ref === HUMAN_ID) continue;
    const id = 'user:' + user.n;
    if (seat && id !== me) continue; // a meeting of the member's own company
    const ref = seat ? HUMAN_ID : user.ref;
    const person = people.get(ref);
    // An invite gets a number before the person accepts. The owner's record
    // need not exist before their first visit to People.
    if (person ? person.status !== 'active' : ref !== HUMAN_ID) continue;
    if (!room.person(ref) && !(room.access === 'company' && (seat || user.role === 'ceo'))) continue;
    out.push({ id, kind: 'person', name: user.name, role: user.title || user.role });
  }
  // An unnumbered standalone runtime, never an id made from a device label.
  const owner = people.get(HUMAN_ID);
  if (me === 'pc:here' && !seat && (!owner || owner.status === 'active') && (room.access === 'company' || room.person(HUMAN_ID))) {
    out.push({ id: me, kind: 'person', name: profile.trim() || 'CEO', role: 'CEO' });
  }
  return out;
}
