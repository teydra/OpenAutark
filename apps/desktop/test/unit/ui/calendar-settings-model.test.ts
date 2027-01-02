// Settings › Calendar wording and checks for the Microsoft and CalDAV rows (ui/settings/calendar-model.ts).
// Owns: those pure texts and checks only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { caldavValid, microsoftIdValid } from '../../../src/ui/settings/calendar-model.ts';

test('a Microsoft client ID is a GUID; a CalDAV account needs an address, a password and an https server when given', () => {
  assert.ok(microsoftIdValid(' 0b8f6c1e-3d2a-4f5b-9c7d-1a2b3c4d5e6f '));
  assert.ok(!microsoftIdValid('0b8f6c1e3d2a4f5b9c7d1a2b3c4d5e6f') && !microsoftIdValid('1234.apps.googleusercontent.com'));
  assert.ok(caldavValid('me@icloud.com', 'abcd-efgh', ''));
  assert.ok(caldavValid('me', 'x', 'https://cloud.example.com') === false, 'an address of 2 characters');
  assert.ok(caldavValid('mee', 'x', 'https://cloud.example.com/remote.php/dav'));
  assert.ok(!caldavValid('me@icloud.com', '', ''));
  assert.ok(!caldavValid('me@icloud.com', 'x', 'http://cloud.example.com') && !caldavValid('me@icloud.com', 'x', 'cloud'));
});
