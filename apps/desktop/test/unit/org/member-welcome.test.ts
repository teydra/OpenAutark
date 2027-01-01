// B-078 (D15): the personal manager is the agent from the manager template – a department head in mode manager beside
// it is never taken for it; when an employee joins, that personal manager gets one wake to offer a personal agent
// for them (org/member-welcome.ts), once per person, without hiring anyone itself.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { managerAgent } from '../../../src/shared/text/manager-chat.ts';
import { Org } from '../../../src/runtime/org/service.ts';
import { canWelcome, welcomeMember } from '../../../src/runtime/org/member-welcome.ts';
import { PeopleService, type PeopleDeps } from '../../../src/runtime/people/service.ts';
import { WakeQueueImpl } from '../../../src/runtime/wakes/queue.ts';
import { clock, memoryDb, recordingBus, RESOURCES } from '../store/helpers.ts';

function setup() {
  const db = memoryDb();
  const time = clock();
  const org = new Org({ db, bus: recordingBus().bus, clock: time, templatesDir: path.join(RESOURCES, 'agents') });
  const wakes = new WakeQueueImpl({ db, clock: time });
  return { db, time, org, wakes, s: { db, org, wakes, clock: time } };
}

test('managerAgent: the manager template wins over an older department head in mode manager', () => {
  const { org } = setup();
  const head = org.create({ template: 'head', name: 'Paula', role: 'Head of programming', createdBy: HUMAN_ID });
  const seed = org.create({ template: 'manager', name: 'Konrad', createdBy: HUMAN_ID });
  assert.equal(head.mode, 'manager');
  assert.equal(head.managerId, undefined, 'the head reports to the person');
  assert.equal(managerAgent(org.list())?.id, seed.id);
  org.archive(seed.id);
  assert.equal(managerAgent(org.list())?.id, head.id, 'without the seed a manager-mode root still answers');
});

test('welcomeMember: one wake for the personal manager per person, in its own voice; nothing without a manager', () => {
  const { org, wakes, s } = setup();
  assert.equal(canWelcome(s), true);
  assert.equal(canWelcome({ tasks: {} }), false, 'a narrower service view welcomes nobody');
  assert.equal(welcomeMember(s, { id: 'per_anna', label: 'Anna Berg · Designer' }), false, 'no agent yet');
  const seed = org.ensureSeed()!;
  assert.equal(welcomeMember(s, { id: 'per_anna', label: 'Anna Berg · Designer' }), true);
  assert.equal(welcomeMember(s, { id: 'per_anna', label: 'Anna Berg · Designer' }), false, 'a second device of hers: no second wake');
  const [wake] = wakes.list(seed.id);
  assert.equal(wakes.list(seed.id).length, 1);
  assert.equal(wake.reason, 'event');
  assert.deepEqual(wake.origin, { source: 'people', label: 'Someone joined' }, 'no person in the origin');
  assert.match(wake.note!, /^Anna Berg · Designer \(per_anna\) just joined our organisation\. A personal agent of their own is there for them when they want one: I offer it to Anna Berg in one line/);
  assert.match(wake.note!, /set it up when they say yes, as the head-of-staff skill shows\. I also offer to show them everything Autark can do \(skill tour\) – by call only when app\.status says that a live call can start now, else in writing\. These are two questions: a yes to the tour sets up no agent\. They are the first person here beside the CEO, so I also ask the CEO, once and in one line, whether they want a company calendar/);
  assert.equal(org.list().length, 1, 'nobody hired by the app');
  assert.equal(welcomeMember(s, { id: 'per_ben', label: 'Ben' }), true, 'another person gets their own wake');
  assert.match(wakes.list(seed.id).find((row) => row.note!.startsWith('Ben '))!.note!, /a yes to the tour sets up no agent\.$/, 'the company calendar is asked about once, with the first person');
});

test('someone invited earlier is welcomed with their first device, by phone, PC or a gift, never again', () => {
  const { db, time, org, wakes, s } = setup();
  const seed = org.ensureSeed()!;
  const quiet = () => undefined;
  const people = new PeopleService({
    db, clock: time, bus: recordingBus().bus, log: { debug: quiet, info: quiet, warn: quiet, error: quiet } as unknown as PeopleDeps['log'],
    settings: { get: () => ({}) } as unknown as PeopleDeps['settings'], services: () => s as unknown as ReturnType<PeopleDeps['services']>,
  });
  people.ensureOwner();
  const anna = people.save({ name: 'Anna Berg' }), ben = people.save({ name: 'Ben' });
  assert.equal(wakes.list(seed.id).length, 0, 'an invitation alone is no arrival');
  people.joinedWith(anna.id, { id: 'dev_annaphone001', name: 'Phone' });
  people.joinedWith(anna.id, { id: 'dev_annapc000001', name: 'Laptop' });
  people.setJoined(ben.id, true);
  people.setJoined(ben.id, false);
  people.setJoined(ben.id, true);
  assert.deepEqual(wakes.list(seed.id).map((row) => row.note!.split(' (')[0]).sort(), ['Anna Berg', 'Ben']);

  db.run('DELETE FROM kv WHERE ns = ?', ['member-welcome']);
  people.joinedWith(anna.id, { id: 'dev_annatablet01', name: 'Tablet' });
  assert.equal(wakes.list(seed.id).length, 2, 'who was in before this note existed is not new');
});
