// The person's own meeting addresses (shared/model/meeting-addresses.ts) and their place in the settings: what is a valid
// list, how one entry changes, which link an ID stands for, and that the settings store refuses the rest.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SettingsStore } from '../../../src/runtime/settings/service.ts';
import { isMeetingUrl } from '../../../src/runtime/calendar/sources/ics.ts';
import { MEETING_ADDRESS_LIMITS, meetingAddress, meetingAddressesProblem, meetingLink, withMeetingAddress } from '../../../src/shared/model/meeting-addresses.ts';
import { clock, recordingBus } from '../store/helpers.ts';

const store = () => new SettingsStore({ bus: recordingBus().bus, clock: clock(), env: { locale: 'de-DE', timezone: 'Europe/Berlin' } });

test('one entry per platform: set, replaced whatever the case, taken out when emptied', () => {
  let list = withMeetingAddress([], 'Teams', ' 123 456 789 ');
  list = withMeetingAddress(list, 'Webex', 'https://acme.webex.com/meet/jo');
  assert.deepEqual(list, [{ name: 'Teams', address: '123 456 789' }, { name: 'Webex', address: 'https://acme.webex.com/meet/jo' }]);
  list = withMeetingAddress(list, 'teams', '987');
  assert.equal(meetingAddress(list, 'TEAMS'), '987');
  assert.equal(list.length, 2);
  assert.deepEqual(withMeetingAddress(list, 'Teams', '  ').map((entry) => entry.name), ['Webex']);
  assert.equal(withMeetingAddress(list, 'Unknown', '').length, 2, 'emptying what is not there changes nothing');
});

test('an ID becomes a link only where it really opens one', () => {
  assert.equal(meetingLink({ name: 'Zoom', address: '123 4567 8901' }), 'https://zoom.us/j/12345678901');
  assert.equal(meetingLink({ name: 'Google Meet', address: 'abc-defg-hij' }), 'https://meet.google.com/abc-defg-hij');
  assert.equal(meetingLink({ name: 'Other', address: 'meet.jit.si/Teydra' }), 'https://meet.jit.si/Teydra');
  assert.equal(meetingLink({ name: 'Teams', address: 'https://teams.microsoft.com/meet/1?p=x' }), 'https://teams.microsoft.com/meet/1?p=x');
  assert.equal(meetingLink({ name: 'Teams', address: '123 456 789 012' }), undefined, 'a Teams ID needs its passcode');
  assert.equal(meetingLink({ name: 'Zoom', address: 'http://zoom.us/j/1' }), undefined);
  assert.equal(meetingLink({ name: 'Other', address: 'javascript:alert(1)' }), undefined);
});

test('the settings keep a valid list, refuse the rest and forget it when cleared', () => {
  const s = store();
  assert.equal(s.get().meetings, undefined);
  const list = [{ name: 'Teams', address: '123 456 789' }];
  s.update({ meetings: { addresses: list } });
  assert.deepEqual(s.get().meetings?.addresses, list);
  for (const bad of [
    'Teams', [{ name: 'Teams' }], [{ name: ' Teams', address: '1' }], [{ name: 'Teams', address: 'a\nb' }], [{ name: 'Teams', address: '1', password: 'x' }],
    [...list, { name: 'TEAMS', address: '2' }], [{ name: 'Teams', address: 'x'.repeat(MEETING_ADDRESS_LIMITS.address + 1) }],
    Array.from({ length: MEETING_ADDRESS_LIMITS.entries + 1 }, (_, n) => ({ name: `P${n}`, address: '1' })),
  ]) {
    assert.ok(meetingAddressesProblem(bad), JSON.stringify(bad).slice(0, 60));
    assert.throws(() => s.update({ meetings: { addresses: bad } } as never), /meetings/);
  }
  assert.deepEqual(s.get().meetings?.addresses, list, 'a refused change leaves the list');
  s.update({ meetings: { addresses: null } } as never);
  assert.equal(s.get().meetings?.addresses, undefined);
});

test('personal Teams and Zoom rooms count as meeting links', () => {
  assert.ok(isMeetingUrl('https://teams.microsoft.com/meet/123456?p=abc'));
  assert.ok(isMeetingUrl('https://zoom.us/my/teydra'));
  assert.ok(!isMeetingUrl('https://zoom.us/pricing'));
});
