// Owns: the calendar editor's advertised capabilities. Never: provider calls.

import assert from 'node:assert/strict';
import test from 'node:test';
import { eventRights, type SourceCalendar } from '../../../src/shared/model/calendar.ts';

const calendar = { id: 'test', name: 'Autark test', access: 'owner', writable: true } satisfies SourceCalendar;
const entry = { sourceId: 'source', seriesId: 'series', kind: 'event' as const };

test('Outlook cannot advertise a delete because Graph accepts it even with a stale version', () => {
  const rights = eventRights(entry, { kind: 'microsoft' }, calendar);
  assert.equal(rights.edit, true);
  assert.equal(rights.remove, false);
  assert.match(rights.reason ?? '', /Outlook/);
});

test('Google offers edits to one date, not the whole series; delete may name either', () => {
  const rights = eventRights(entry, { kind: 'google' }, calendar);
  assert.deepEqual(rights.scopes, ['this']);
  assert.deepEqual(rights.removeScopes, ['this', 'all']);
});

test('invitations offer RSVP only; calendar links never offer Save', () => {
  const invitation = { ...entry, meeting: { response: 'invited' as const } };
  const invited = eventRights(invitation, { kind: 'microsoft' }, calendar);
  assert.deepEqual([invited.edit, invited.remove, invited.reply], [false, false, true]);
  const feed = eventRights(invitation, { kind: 'ics' }, calendar);
  assert.deepEqual([feed.edit, feed.remove, feed.reply], [false, false, false]);
});
