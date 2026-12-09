// F4 (meetings, PR 2): what the seat reads from Google Meet's page – the state of the visit from a snapshot of the page (German and
// English), the knock only when the button is there and not greyed out, a guest's name or words never moving the state, and the
// actions as trusted mouse and keyboard events. Snapshots follow the probe's screenshots (prejoin, knock, in the meeting) and Meet's
// English wording; names, codes and people are made up.
// Owns: these checks. Never: a browser or a real Meet page (the live check runs there).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { askToJoin, continueAsGuest, leaveCall, meetSnapshotScript, meetState, onMeet, readMeet, typeName, type MeetControl, type MeetPage, type MeetSnapshot } from '../../../src/runtime/calls/meet/meet-dom.ts';

const ctl = (label: string, x = 100, y = 100, disabled = false): MeetControl => ({ label, x, y, disabled });
const snap = (text: string, controls: MeetControl[], field: MeetSnapshot['field'] = null, url = 'https://meet.google.com/abc-defg-hij'): MeetSnapshot => ({ url, text, controls, field });

const BAR_EN = [ctl('Turn off microphone'), ctl('Turn on camera'), ctl('More options'), ctl('Leave call', 640, 620)];
const BAR_DE = [ctl('Mikrofon ausschalten'), ctl('Kamera einschalten'), ctl('Weitere Optionen'), ctl('Anruf verlassen', 640, 620)];
const MEETING_EN = [...BAR_EN, ctl('Present now'), ctl('Raise hand'), ctl('Send a reaction'), ctl('Chat with everyone')];
const MEETING_DE = [...BAR_DE, ctl('Jetzt präsentieren'), ctl('Hand heben'), ctl('Reaktion senden'), ctl('Chat mit allen')];

const STATES: Array<[string, string, MeetSnapshot]> = [
  ['prejoin', 'en', snap('Meet What\'s your name? Your name 0/60 Ready to join? Ask to join Other ways to join', [ctl('Ask to join', 410, 396), ctl('Other ways to join')], { x: 400, y: 318 })],
  ['prejoin', 'de', snap('Meet Ihr Name 0/60 Teilnahme erbitten Weitere Möglichkeiten zur Teilnahme', [ctl('Teilnahme erbitten', 410, 396), ctl('Weitere Möglichkeiten zur Teilnahme')], { x: 400, y: 318 })],
  ['lobby', 'en', snap('Please wait until a meeting host brings you into the call', BAR_EN)],
  ['lobby', 'de', snap('Bitte warten Sie, bis Sie vom Organisator der Besprechung in den Anruf eingelassen werden Kamera nicht gefunden', BAR_DE)],
  ['denied', 'en', snap('You can\'t join this video call Someone in the call denied your request to join Return to home screen Submit feedback', [ctl('Return to home screen'), ctl('Submit feedback')])],
  ['denied', 'de', snap('Du kannst nicht an diesem Anruf teilnehmen Deine Anfrage wurde abgelehnt Zurück zum Startbildschirm', [ctl('Zurück zum Startbildschirm')])],
  ['in-call', 'en', snap('12:34 | abc-defg-hij 3', MEETING_EN)],
  ['in-call', 'de', snap('17:34 | qub-trqx-rrz 3 Teydra Lab Autark test', MEETING_DE)],
  ['ended', 'en', snap('You left the meeting Rejoin Submit feedback', [ctl('Rejoin'), ctl('Submit feedback')])],
  ['ended', 'de', snap('Du hast den Anruf verlassen Wieder teilnehmen', [ctl('Wieder teilnehmen')])],
  ['ended', 'en', snap('You\'ve been removed from the meeting Return to home screen', [ctl('Return to home screen')])],
  ['prejoin', 'de', snap('Meet Kamera nicht gefunden Als Gast fortfahren Oder zum Teilnehmen anmelden Mit Google anmelden', [ctl('Als Gast fortfahren', 998, 226), ctl('Mit Google anmelden', 998, 380)])],
  ['prejoin', 'de', snap('Meet Wie heißen Sie? 15/60 Teilnahme erbitten', [ctl('Ohne Kamera um Teilnahme bitten', 998, 343), ctl('Weitere Möglichkeiten zur Teilnahme')], { x: 998, y: 270 })],
  ['denied', 'de', snap('Sie können nicht an diesem Videoanruf teilnehmen. Zurück zum Startbildschirm Feedback geben Ihre Besprechung ist sicher', [ctl('Zurück zum Startbildschirm')])],
];

test('the five states of a visit are read from the page, in German and English', () => {
  for (const [expected, language, snapshot] of STATES) assert.equal(meetState(snapshot), expected, `${expected} (${language})`);
});

test('a lobby is never taken for the meeting: its bar has a hang-up button but none of a meeting\'s controls; an unknown page waits', () => {
  assert.equal(meetState(snap('', BAR_EN)), 'unknown', 'a hang-up button alone is not "in"');
  assert.equal(meetState(snap('Something new Meet says', [ctl('Hang up')])), 'unknown');
  assert.equal(meetState(snap('', [])), 'unknown');
});

test('a guest\'s name or words in the page never move the state of a seat that is in the meeting', () => {
  const meeting = (text: string) => snap(text, MEETING_EN);
  assert.equal(meetState(meeting('Someone in the call denied your request to join Bitte warten Sie … eingelassen werden You left the meeting')), 'in-call');
  assert.equal(meetState(meeting('The call has ended')), 'in-call');
});

test('the tab must stay on meet.google.com, https', () => {
  assert.equal(onMeet(snap('', [])), true);
  assert.equal(onMeet(snap('', [], null, 'https://example.com/abc')), false);
  assert.equal(onMeet(snap('', [], null, 'http://meet.google.com/abc')), false);
  assert.equal(onMeet(snap('', [], null, 'https://meet.google.com.evil.example/abc')), false);
  assert.equal(onMeet(snap('', [], null, '')), false);
});

function recorder(): MeetPage & { sent: Array<{ method: string; params: Record<string, unknown> }> } {
  const sent: Array<{ method: string; params: Record<string, unknown> }> = [];
  return { sent, eval: async () => undefined, send: async (method, params = {}) => { sent.push({ method, params }); return {}; } };
}

test('the actions are trusted input: a click is move, press, release at the control; the name is selected and typed; a greyed-out button is not clicked', async () => {
  const page = recorder();
  const prejoin = STATES[0]![2];
  assert.equal(await typeName(page, prejoin, 'Ava (AI)'), true);
  assert.deepEqual(page.sent.map((entry) => entry.method), ['Input.dispatchMouseEvent', 'Input.dispatchMouseEvent', 'Input.dispatchMouseEvent', 'Input.insertText']);
  assert.deepEqual(page.sent.slice(1, 3).map((entry) => [entry.params.type, entry.params.clickCount, entry.params.x, entry.params.y]), [['mousePressed', 3, 400, 318], ['mouseReleased', 3, 400, 318]]);
  assert.equal(page.sent[3]!.params.text, 'Ava (AI)');

  page.sent.length = 0;
  assert.equal(await askToJoin(page, snap('', [ctl('Teilnahme erbitten', 410, 396, true)])), false, 'greyed out: no click');
  assert.equal(page.sent.length, 0);
  assert.equal(await askToJoin(page, snap('', [ctl('Weitere Möglichkeiten zur Teilnahme')])), false, '"other ways to join" is not the join button');
  assert.equal(await askToJoin(page, snap('', [ctl('Ohne Kamera um Teilnahme bitten', 998, 343)])), true, 'the knock without a camera (seen live)');
  page.sent.length = 0;
  assert.equal(await askToJoin(page, prejoin), true);
  assert.deepEqual(page.sent.map((entry) => [entry.params.type, entry.params.x, entry.params.y]), [['mouseMoved', 410, 396], ['mousePressed', 410, 396], ['mouseReleased', 410, 396]]);

  page.sent.length = 0;
  assert.equal(await typeName(page, snap('', []), 'x'), false, 'no name field: nothing typed');
  assert.equal(await leaveCall(page, snap('', [ctl('Return to home screen')])), false, 'nothing to leave');
  assert.equal(await leaveCall(page, STATES[6]![2]), true);
  assert.deepEqual(page.sent.map((entry) => [entry.params.x, entry.params.y]), [[640, 620], [640, 620], [640, 620]]);
  assert.ok(page.sent.every((entry) => !/Runtime\.|Target\./.test(entry.method)));
});

test('the snapshot script only reads the page, and readMeet fills what the page leaves out', async () => {
  const script = meetSnapshotScript();
  assert.doesNotThrow(() => new Function(script), 'valid JavaScript');
  assert.ok(!/\.click\(|\.value\s*=|dispatchEvent|\.focus\(/.test(script), 'it changes nothing in the page');
  const page: MeetPage = { eval: async (expression) => { assert.equal(expression, script); return { url: 'https://meet.google.com/x' }; }, send: async () => ({}) };
  assert.deepEqual(await readMeet(page), { url: 'https://meet.google.com/x', text: '', controls: [], field: null });
});

test('the first step for a visitor who is not signed in is clicked once, when it is there', async () => {
  const page = recorder();
  assert.equal(await continueAsGuest(page, snap('', [ctl('Mit Google anmelden', 5, 5)])), false);
  assert.equal(page.sent.length, 0);
  assert.equal(await continueAsGuest(page, snap('', [ctl('Continue as guest', 998, 226)])), true);
  assert.deepEqual(page.sent.map((one) => [one.method, one.params.x, one.params.y]), [['Input.dispatchMouseEvent', 998, 226], ['Input.dispatchMouseEvent', 998, 226], ['Input.dispatchMouseEvent', 998, 226]]);
});
