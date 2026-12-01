// Settings › Calendar wording and checks for the Microsoft and CalDAV rows (ui/settings/calendar-model.ts) and the
// agreement before Outlook connects (calendar-consent.ts): no sign-in without it.
// Owns: those pure texts and checks, and that the rows use them.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CALENDAR_LINKS, connectStep, OUTLOOK_CONSENT, PRIVACY_LINK } from '../../../src/ui/settings/calendar-consent.ts';
import { TERMS_URL } from '../../../src/ui/settings/legal-links.ts';
import { sectionById } from '../../../src/ui/settings/sections.ts';
import { caldavValid, googleView, microsoftHint, microsoftIdValid, removeNote, sourceKind } from '../../../src/ui/settings/calendar-model.ts';

test('every kind names itself; a removal says what stays untouched', () => {
  assert.equal(sourceKind({ kind: 'microsoft', writable: true }), 'Outlook / Microsoft 365');
  assert.equal(sourceKind({ kind: 'caldav', writable: false }), 'CalDAV');
  assert.equal(sourceKind({ kind: 'ics', writable: false }), 'Link · read only');
  assert.match(removeNote('microsoft'), /Nothing is deleted in Outlook\./);
  assert.match(removeNote('google'), /Nothing is deleted in Google\./);
  assert.match(removeNote('caldav'), /Nothing is deleted in the CalDAV account\./);
  assert.match(removeNote('ics'), /stays as it is/);
});

test('the Microsoft row says what connecting allows, is honest while no app is known, and shows the failure', () => {
  assert.equal(microsoftHint(googleView({ configured: true })), OUTLOOK_CONSENT.hint);
  assert.equal(microsoftHint(googleView(undefined)), "Needs a Microsoft app – add one under “Use your own Microsoft app”, or add Outlook's published ICS link above");
  assert.equal(microsoftHint(googleView({ configured: true, waiting: true })), 'Finish signing in in your browser');
  assert.equal(microsoftHint(googleView({ configured: true, error: 'Sign-in was cancelled.' })), 'Sign-in was cancelled.');
});

test('Outlook starts no sign-in before the person agreed; Google connects as before', () => {
  assert.equal(connectStep('microsoft'), undefined);
  assert.equal(connectStep('microsoft', false), undefined);
  assert.deepEqual(connectStep('microsoft', true), { method: 'calendar.connectMicrosoft', params: { agreed: true }, failed: 'Could not connect Outlook / Microsoft 365' });
  assert.deepEqual(connectStep('google'), { method: 'calendar.connectGoogle', params: {}, failed: 'Could not connect Google Calendar' });
});

test('the agreement names every thing Autark and its agents may do, and links privacy and terms', () => {
  const said = OUTLOOK_CONSENT.body.join(' ');
  for (const words of [/Autark and your agents/, /read your calendar/, /create, change and cancel meetings/, /answer invitations/, /AI provider you connected/]) assert.match(said, words);
  assert.equal(OUTLOOK_CONSENT.agree, 'Agree and connect');
  const { before, link, after } = OUTLOOK_CONSENT.accept;
  assert.equal(`${before}${link}${after}`, 'By choosing Agree and connect you accept the Terms.');
  assert.deepEqual(CALENDAR_LINKS.map((one) => [one.label, one.url]), [['Privacy', 'https://openautark.com/privacy/#calendars'], ['Terms', 'https://openautark.com/terms/']]);
  assert.equal(PRIVACY_LINK.url, 'https://openautark.com/privacy/#calendars');
  assert.equal(TERMS_URL, 'https://openautark.com/terms/');
});

test('Settings › About links the Terms, and the search finds it', () => {
  const about = readFileSync(new URL('../../../src/ui/settings/AboutPage.tsx', import.meta.url), 'utf8');
  assert.match(about, /import \{ TERMS_URL \} from '\.\/legal-links\.ts';/);
  assert.match(about, /<a href=\{TERMS_URL\} target="_blank" rel="noopener noreferrer">Terms<\/a>/);
  assert.ok(sectionById('about').keywords.includes('terms'));
});

test('the calendar settings connect only through that step: the dialog\'s "Agree and connect" is the one place that agrees', () => {
  const source = (name: string) => readFileSync(new URL(`../../../src/ui/settings/${name}`, import.meta.url), 'utf8');
  const rows = source('calendar-sources.tsx');
  assert.ok(!/rpc\.call\('calendar\.connect(Microsoft|Google)'/.test(rows), 'no sign-in call beside the step');
  assert.equal(rows.match(/connect\('microsoft', true\)/g)?.length, 1);
  assert.match(rows, /<OutlookConsent open=\{asking\} onCancel=\{\(\) => setAsking\(false\)\} onAgree=\{\(\) => \{ setAsking\(false\); connect\('microsoft', true\); \}\} \/>/);
  assert.match(rows, /<CalendarLinks \/>/);
  const dialog = source('calendar-consent-dialog.tsx');
  assert.match(dialog, /<External url=\{PRIVACY_LINK\.url\} label=\{PRIVACY_LINK\.label\} \/>/);
  assert.match(dialog, /\{accept\.before\}<External url=\{TERMS_URL\} label=\{accept\.link\} \/>\{accept\.after\}/);
  assert.ok(dialog.indexOf('{accept.before}') < dialog.indexOf('<DialogActions>'), 'said above the buttons');
  assert.match(dialog, /onClick=\{props\.onAgree\}>\{OUTLOOK_CONSENT\.agree\}/);
  assert.match(dialog, /onClose=\{props\.onCancel\}/);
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
