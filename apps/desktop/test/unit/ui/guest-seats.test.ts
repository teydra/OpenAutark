// The list of a call's people that browser guests get (ui/meeting/guest-seats.ts).
import test from 'node:test';
import assert from 'node:assert/strict';
import type { CallMember } from '../../../src/shared/model/call.ts';
import { guestRoster, type Seat } from '../../../src/ui/meeting/guest-seats.ts';

const person = (name: string) => ({ kind: 'person', name }) as CallMember;
const agent = (id: string, name: string) => ({ kind: 'agent', id, name }) as CallMember;
const roster = (members: CallMember[], seats: Seat[], ids = new Map<string, string>()) => guestRoster({ id: 'me-id-1', name: 'Ada' }, 'Ada', members, seats, ids, new Set(['a1']));

test('guests reach every device of a person, the host’s second one too: a quiet one could be the only one they had', () => {
  const people = roster([person('Ada'), person('Bo'), person('Cy')], [
    { line: { name: 'Bo' }, seat: 'bo-pc' }, { line: { name: 'Phone', own: true }, seat: 'ada-phone' }, { line: { name: 'Bo' }, seat: 'bo-phone' },
  ]);
  assert.deepEqual(people.filter((one) => one.media).map(({ id, name }) => [id, name]), [['me-id-1', 'Ada'], ['ada-phone', 'Ada'], ['bo-pc', 'Bo'], ['bo-phone', 'Bo']]);
  assert.deepEqual(people.filter((one) => !one.media).map((one) => one.name), ['Cy']); // in the call, without a line yet
});

test('whoever has a line is on the list: another person with the host’s name, and one the call does not name yet', () => {
  const people = roster([person('Ada')], [{ line: { name: 'Ada' }, seat: 'other-ada' }, { line: { name: 'Di' }, seat: 'di-pc' }]);
  assert.deepEqual(people.map((one) => one.id), ['me-id-1', 'other-ada', 'di-pc']);
});

test('an agent keeps its id with a picture and without', () => {
  const ids = new Map<string, string>();
  const [, before] = roster([agent('a1', 'Kim')], [], ids);
  const picture: Seat = { line: { name: 'PC', agent: 'a1' }, seat: 'line-1' };
  const [, after, ...more] = roster([agent('a1', 'Kim')], [picture], ids);
  assert.deepEqual(after, { ...before, media: true });
  assert.equal(picture.seat, before!.id);
  assert.equal(more.length, 0);
});
