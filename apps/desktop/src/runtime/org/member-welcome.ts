// B-078 (D15/D20, owner 06.11.2026: "dass Mitarbeiter praktisch persönlichen Assistent bekommen"): when an employee
// joins the organisation (their first device is accepted, people/service.ts joinedWith), the owner's personal manager gets one wake
// that names them, so that it offers them a personal agent of their own (skill head-of-staff). CEO 22.12.2026: only his
// exists by itself, every other one is made when that person wants it. One wake per person, ever: a marker in kv, and the
// wake coalesces per person while it waits. CEO 30.12.2026: a company of one has no company calendar; the wake about the
// first person beside them also has the manager ask the CEO, once, whether they want one.
// Owns: that wake and its marker. Never: hires an agent itself, wakes for the owner, or puts a person into the origin.

import type { RuntimeServices } from '../contracts.ts';
import { KvRepo } from '../store/kv.ts';
import { managerAgent } from '../../shared/text/manager-chat.ts';

export type WelcomeServices = Pick<RuntimeServices, 'db' | 'org' | 'wakes' | 'clock'>;

const NAMESPACE = 'member-welcome';

const ASK_CALENDAR = ' They are the first person here beside the CEO, so I also ask the CEO, once and in one line, whether they want a company calendar: entries everyone in the company sees. On a yes I ask what goes in first and enter it (calendar.save, company: true); a no I leave at that.';

/** The note the personal manager reads, in its own voice; `first`: nobody joined before them. */
export function welcomeNote(label: string, personId: string, first: boolean): string {
  return `${label} (${personId}) just joined our organisation. A personal agent of their own is there for them when they want one: I offer it to ${label.split(' · ')[0]} in one line that says what it would take off their hands, and set it up when they say yes, as the head-of-staff skill shows. I also offer to show them everything Autark can do (skill tour) – by call only when app.status says that a live call can start now, else in writing. These are two questions: a yes to the tour sets up no agent.${first ? ASK_CALENDAR : ''}`;
}

/** One wake for the owner's personal manager about a person who joined; false when nothing was woken. */
export function welcomeMember(s: WelcomeServices, person: { id: string; label: string }): boolean {
  const kv = new KvRepo(s.db);
  if (kv.get(NAMESPACE, person.id) !== undefined) return false;
  const manager = managerAgent(s.org.list());
  if (!manager) return false;
  s.db.tx(() => {
    s.wakes.wake({
      agentId: manager.id, reason: 'event', coalesceKey: `${NAMESPACE}:${person.id}`,
      origin: { source: 'people', label: 'Someone joined' },
      note: welcomeNote(person.label, person.id, !kv.list(NAMESPACE).length),
    });
    kv.set(NAMESPACE, person.id, { at: s.clock.now(), agentId: manager.id }, s.clock.now());
  });
  return true;
}

/** True when `s` carries what welcomeMember needs (the join flow sees a narrower service view). */
export function canWelcome(s: object | undefined): s is WelcomeServices {
  const v = s as Partial<WelcomeServices> | undefined;
  return Boolean(v?.db && v.org && v.wakes && v.clock);
}
