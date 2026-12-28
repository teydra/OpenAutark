// Composition of the people of the organisation (F-52, called by compose/network.ts once phone
// access exists): the PeopleService on the database, settings and the runtime's services. B-078 (D5): no phone switch gates people
// any more – a person gets in while their accepted device row and token live.
// Owns: this wiring. Never: behaviour, timers or polling.

import type { RuntimeServices } from '../contracts.ts';
import '../contracts/people.ts';
import { keepEveryoneIn } from '../chat/everyone.ts';
import { PeopleService } from '../people/service.ts';

export function createPeople(s: RuntimeServices): PeopleService {
  const people = new PeopleService({
    db: s.db, clock: s.clock, bus: s.bus, log: s.log, settings: s.settings,
    services: () => s,
  });
  people.ensureOwner();
  s.bus.on('message.created', (message) => { try { people.recordChatChange(message); } catch (error) { s.log.warn('people: chat audit failed', { error: String(error) }); } });
  s.bus.on('numbers.changed', ({ list, n }) => { if (list === 'users') try { people.userListed(n); } catch (error) { s.log.warn('people: colleague not told', { error: String(error) }); } });
  s.people = people;
  keepEveryoneIn(s);
  return people;
}
