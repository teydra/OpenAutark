// Composition of the people of the organisation (F-52, called by compose/network.ts): the PeopleService on the database,
// settings and the runtime's services. A person gets in while a device the owner accepted for them and its token live.
// Owns: this wiring. Never: behaviour, timers or polling.

import type { RuntimeServices } from '../contracts.ts';
import '../contracts/people.ts';
import { PeopleService } from '../people/service.ts';

export function createPeople(s: RuntimeServices): PeopleService {
  const people = new PeopleService({ db: s.db, clock: s.clock, bus: s.bus, log: s.log, settings: s.settings, services: () => s });
  people.ensureOwner();
  s.bus.on('message.created', (message) => { try { people.recordChatChange(message); } catch (error) { s.log.warn('people: chat audit failed', { error: String(error) }); } });
  s.people = people;
  return people;
}
