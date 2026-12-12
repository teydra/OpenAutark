// 12.12.2026 (Google's public scope URLs came back as ".../auth/hidden" in fetched page text): the link mask hides the token behind a
// sign-in path word ("/auth/<token>"), and a public name of lowercase words joined by dots or dashes is not a token.
//  - public names after /auth/, /login/ … ("calendar.events.readonly", "calendar.calendarlist.readonly", "create-events-for-users") pass byte for byte;
//  - a real opaque token behind the same words (digit or capital, or one long lowercase run) is still hidden;
//  - a "Bearer <token>" line and a secret query value are still hidden.
// Owns: these assertions. Never: a real address or a real credential – invented values only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { maskLinksInText } from '../../../src/shared/secrets/secret-names.ts';

const PUBLIC = [
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/calendar.events.readonly',
  'https://www.googleapis.com/auth/calendar.calendarlist.readonly',
  'https://www.googleapis.com/auth/calendar.settings.readonly',
  'https://example.invalid/auth/create-events-for-users',
  'https://example.invalid/docs/workspace/calendar/api/guides/overview-of-everything-here',
];

test('public scope names and long docs paths pass through unchanged', () => {
  for (const url of PUBLIC) {
    assert.equal(maskLinksInText(url), url, url);
    assert.equal(maskLinksInText(`Scopes: ${url}, and more.`), `Scopes: ${url}, and more.`, url);
  }
});

test('an opaque token behind a sign-in path word is still hidden', () => {
  for (const token of ['Qm4xT8vLk2ZrN7wBc5Hd', 'abcdefghijklmnopqrstuvwxyz', 'a1b2c3d4e5f6a7b8c9d0']) {
    const out = maskLinksInText(`https://example.invalid/auth/${token}`);
    assert.equal(out, 'https://example.invalid/auth/hidden', token);
    assert.ok(!out.includes(token));
  }
  assert.equal(maskLinksInText('https://example.invalid/magic-link#Qm4xT8vLk2ZrN7wBc5Hd'), 'https://example.invalid/magic-link#hidden');
});

test('a secret query value is still hidden next to a public scope name', () => {
  const out = maskLinksInText('https://example.invalid/auth/calendar.events?access_token=Qm4xT8vLk2ZrN7wBc5Hd&x=1');
  assert.equal(out, 'https://example.invalid/auth/calendar.events?access_token=hidden&x=1');
});