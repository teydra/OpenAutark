// Settings › Calendar wording and checks for the Microsoft and CalDAV rows (ui/settings/calendar-model.ts).
// Owns: those pure texts and checks only.

import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { caldavValid, googleView, microsoftHint, microsoftIdValid, READ_ONLY_HINT as readOnlyHint, removeNote, showReadOnlyTag, sourceKind } from '../../../src/ui/settings/calendar-model.ts';

test('every kind names itself; a removal says what stays untouched', () => {
  assert.equal(sourceKind({ kind: 'microsoft', writable: true }), 'Outlook / Microsoft 365');
  assert.equal(sourceKind({ kind: 'caldav', writable: false }), 'CalDAV');
  assert.equal(sourceKind({ kind: 'ics', writable: false }), 'Link (ICS)');
  assert.match(removeNote('microsoft'), /Nothing is deleted in Outlook\./);
  assert.match(removeNote('google'), /Nothing is deleted in Google\./);
  assert.match(removeNote('caldav'), /Nothing is deleted in the CalDAV account\./);
  assert.match(removeNote('ics'), /stays as it is/);
});

test('the Microsoft row is honest while no app is known, and shows the failure', () => {
  assert.equal(microsoftHint(googleView(undefined)), "Needs a Microsoft app for Autark (not in this build) or your own below – or add Outlook's published ICS link above.");
  assert.equal(microsoftHint(googleView({ configured: true, waiting: true })), 'Finish signing in in your browser');
  assert.equal(microsoftHint(googleView({ configured: true, error: 'Sign-in was cancelled.' })), 'Sign-in was cancelled.');
});

test('a Microsoft client ID is a GUID; a CalDAV account needs an address, a password and an https server when given', () => {
  assert.ok(microsoftIdValid(' 0b8f6c1e-3d2a-4f5b-9c7d-1a2b3c4d5e6f '));
  assert.ok(!microsoftIdValid('0b8f6c1e3d2a4f5b9c7d1a2b3c4d5e6f') && !microsoftIdValid('1234.apps.googleusercontent.com'));
  assert.ok(caldavValid('me@icloud.com', 'abcd-efgh', ''));
  assert.ok(caldavValid('me', 'x', 'https://cloud.example.com') === false, 'an address of 2 characters');
  assert.ok(caldavValid('mee', 'x', 'https://cloud.example.com/remote.php/dav'));
  assert.ok(!caldavValid('me@icloud.com', '', ''));
  assert.ok(!caldavValid('me@icloud.com', 'x', 'http://cloud.example.com') && !caldavValid('me@icloud.com', 'x', 'cloud'));
});

test('a calendar added by link carries the Read only tag and a hint that names the way out (no final period: one sentence); Google, Microsoft and CalDAV do not', () => {
  assert.equal(showReadOnlyTag({ kind: 'ics' }), true);
  for (const kind of ['google', 'microsoft', 'caldav'] as const) assert.equal(showReadOnlyTag({ kind }), false, kind);
  assert.equal(readOnlyHint, 'Connect Google or Microsoft so the team can add appointments');
});

test('SourceRow shows the tag with the existing state-chip class, only for a link source', () => {
  const source = readFileSync(new URL('../../../src/ui/settings/calendar-sources.tsx', import.meta.url), 'utf8');
  assert.match(source, /showReadOnlyTag\(source\) \? <>.*<span class="state-chip unknown">Read only<\/span>/);
  assert.match(source, /READ_ONLY_HINT/);
});
