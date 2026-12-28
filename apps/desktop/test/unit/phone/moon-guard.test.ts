// The other side of the phone's guard: what a job presses all day still goes. A guard that holds everything is as useless as none.
// What it has to hold stands in review-moon-b-1.test.ts. Never: a real phone, model, app or account.
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { agreed, enterFloor, held, isMessage, isSecret, isSecretId, pressFloor, said, type PhoneThing } from '../../../src/runtime/phone/moon-guard.ts';
import type { MoonScreen } from '../../../src/runtime/phone/moon-screen.ts';
import { cleanupB055 } from '../browser/b055-fakes.ts';
import { button, field, icon, made, ROOT, words, work } from './moon-job.ts';
import type { Row } from './pretend-phone.ts';

after(cleanupB055);

/** An ordinary press reaches the phone. */
function goes(title: string, rows: Row[], name: string, more: Partial<MoonScreen> = {}): void {
  test(`goes: ${title}`, async () => {
    const { phone, result } = await work([ROOT, ...rows], [(n) => n(name)], more);
    assert.equal(phone.did.length, 1, JSON.stringify(result));
    assert.match(phone.did[0]!, /^tap /);
  });
}
const TOP: Row = { bounds: [0, 60, 130, 190] };
const toggle = (text: string): Row => button(text, { cls: 'Switch', checkable: true });

// ---- getting about ----

goes('back, a picture Android names', [icon({ ...TOP, desc: 'Nach oben' })], 'Nach oben');
goes('back, a picture with only an id', [icon({ ...TOP, id: 'com.mail:id/btn_back' })], '(btn back)');
goes('the menu with three dots', [icon({ ...TOP, desc: 'Weitere Optionen' })], 'Weitere Optionen');
goes('a tab at the bottom', [button('Startseite', { cls: 'TextView' })], 'Startseite');
goes('the tab of orders', [button('Bestellungen', { cls: 'TextView' })], 'Bestellungen');
goes('the tab of calls', [button('Anrufe', { cls: 'TextView' })], 'Anrufe');
goes('the search', [icon({ ...TOP, desc: 'Suchen' })], 'Suchen');
goes('a filter', [button('Filter')], 'Filter');
goes('more of a text', [button('Mehr anzeigen')], 'Mehr anzeigen');
goes('the basket', [button('Zum Warenkorb')], 'Zum Warenkorb');
goes('something new', [button('Hinzufügen')], 'Hinzufügen');
goes('Add beside a price', [words('Espresso', 1720, { bounds: [0, 1720, 400, 1800] }), words('€2.50', 1720, { bounds: [420, 1720, 600, 1800] }), button('Add', { bounds: [700, 1700, 1000, 1820] })], 'Add');
goes('Weiter in a first tour', [words('Willkommen'), words('Hier findest du alle deine Fotos.', 400), button('Weiter')], 'Weiter');
goes('Next in a first tour', [words('Welcome'), words('Your photos stay on this phone.', 400), button('Next')], 'Next');
goes('skipping it', [words('Willkommen'), button('Überspringen')], 'Überspringen');
goes('the 7 of a calculator', [button('7', { bounds: [0, 1000, 250, 1200] }), button('8', { bounds: [250, 1000, 500, 1200] })], '7');
goes('a day in a calendar', [words('Dezember 2026'), button('28', { bounds: [0, 1000, 140, 1140] })], '28');
goes('playing a song', [icon({ desc: 'Wiedergabe' })], 'Wiedergabe');

// ---- switches and choices ----

goes('Wi-Fi', [toggle('Wi-Fi')], 'Wi-Fi', { pkg: 'com.android.settings', title: 'Internet' });
goes('the dark look', [toggle('Dunkles Design')], 'Dunkles Design', { pkg: 'com.android.settings', title: 'Display' });
goes('a line of the settings with its switch', [
  { in: 0, cls: 'LinearLayout', clickable: true, bounds: [0, 300, 1000, 450] },
  { in: 1, cls: 'TextView', text: 'Bluetooth', bounds: [40, 310, 600, 370] }, { in: 1, cls: 'TextView', text: 'Mit Geräten verbinden', bounds: [40, 380, 600, 440] },
  { in: 1, cls: 'Switch', checkable: true, bounds: [820, 330, 960, 420] },
], 'Bluetooth', { pkg: 'com.android.settings', title: 'Verbundene Geräte' });
goes('a choice', [button('Deutsch', { cls: 'RadioButton', checkable: true })], 'Deutsch');
goes('a box', [button('Nur über WLAN laden', { cls: 'CheckBox', checkable: true })], 'Nur über WLAN laden');

// ---- lines of a list: they open something ----

goes('a drink with its price', made('Espresso', '2,50 €'), 'Espresso');
goes('an order with its sum', made('Bestellung 1047', '23,80 €', 'Gestern geliefert'), 'Bestellung 1047');
goes('a mail about a bill', made('Stadtwerke', 'Rechnung bezahlen', 'Bitte überweisen Sie bis Freitag.'), 'Stadtwerke');
goes('a chat whose last words speak of sending', made('Anna Berger', 'Kannst du mir das Foto senden?', '09:12'), 'Anna Berger');
goes('a call that was', made('Anna Berger', 'Videoanruf', 'Gestern'), 'Anna Berger');
goes('a line of the settings', made('Passwörter und Sicherheit', 'Displaysperre, Fingerabdruck'), 'Passwörter und Sicherheit', { pkg: 'com.android.settings', title: 'Einstellungen' });

// ---- windows in front ----

const ASKED = [words('Foto löschen?', 700), words('Das Foto wird endgültig gelöscht.', 800)];
goes('leaving such a question', [...ASKED, button('Abbrechen', { bounds: [100, 1000, 450, 1100] }), button('Löschen', { bounds: [500, 1000, 900, 1100] })], 'Abbrechen', { front: true });
goes('closing a hint with its cross', [words('Neu: das dunkle Design', 700), icon({ text: '✕', cls: 'TextView', bounds: [880, 600, 980, 700] })], '✕', { front: true });
goes('closing a hint Android names', [words('Neu: das dunkle Design', 700), icon({ desc: 'Schließen', bounds: [880, 600, 980, 700] })], 'Schließen', { front: true });
goes('OK under news', [words('Neu in dieser Version', 700), words('Listen laden jetzt schneller.', 800), button('OK', { bounds: [500, 1000, 900, 1100] })], 'OK', { front: true });
goes('Fertig after choosing a day', [words('Datum wählen', 700), button('Fertig', { bounds: [500, 1000, 900, 1100] })], 'Fertig', { front: true });

// ---- Enter ----

for (const [title, hint, more] of [
  ['a search', 'Suchen', []],
  ['a search through messages', 'Nachrichten durchsuchen', []],
  ['a search with a cross that empties it', 'Suchen', [icon({ desc: 'Suche löschen' })]],
  ['a search with a picture nobody named', 'Suchen', [icon()]],
] as const) {
  test(`goes: Enter in ${title}`, async () => {
    const { phone, result } = await work([ROOT, field(hint, { focused: true }), ...more], [(n) => `t ${n(hint)} "tee"`, 'k enter']);
    assert.deepEqual(phone.did, [`text ${hint}=set tee`, 'enter tee'], JSON.stringify(result));
  });
}
test('goes: brackets and lines in a field that takes them, and the same words changed again as the worker was shown them', async () => {
  const { phone, result } = await work([ROOT, field('Notiz', { lines: true })], [(n) => `t ${n('Notiz')} "[Tee]\\nMilch"`, (n) => `c ${n('Notiz')} "(Tee)" "Kaffee"`]);
  assert.equal(phone.now.nodes[1]?.text?.replace(/^Kaffee/, ''), '\nMilch', JSON.stringify([phone.did, result]));
});
// ---- the words by themselves ----

const thing = (more: Partial<PhoneThing>): PhoneThing => ({ is: 'button', texts: [], id: '', tells: false, front: false, near: () => [], secret: false, message: false, risky: false, ...more });

test('a line of a list is weighed by a whole deed only, a button by each of its texts', () => {
  const texts = ['Stadtwerke', 'Rechnung bezahlen'];
  assert.equal(pressFloor(thing({ is: 'row', texts })), null);
  assert.equal(pressFloor(thing({ texts })), 'money');
  assert.equal(pressFloor(thing({ is: 'row', texts: ['An Anna Berger', 'Jetzt senden'] })), 'final');
});
test('a yes is weighed by the words it agrees with', () => {
  assert.equal(agreed(['Foto löschen?'], true), 'final');
  assert.equal(agreed(['Es werden 23,80 € abgebucht.'], false), 'money');
  assert.equal(agreed(['Das kann nicht rückgängig gemacht werden.'], false), 'final');
  assert.equal(agreed(['Es wird nichts gelöscht.'], true), null);
  assert.equal(agreed(['Entwürfe werden nach 30 Tagen gelöscht.'], false), null);
});
test('Enter is as strict as the strictest button beside the field, and one without a name counts', () => {
  const at = { secret: false, message: false, search: false, beside: [] };
  assert.equal(enterFloor(at), null);
  assert.equal(enterFloor({ ...at, beside: [{ name: 'Senden', floor: 'final' }, { name: 'Filter' }] }), 'final');
  assert.equal(enterFloor({ ...at, beside: [{ name: '' }] }), 'final');
  assert.equal(enterFloor({ ...at, search: true, beside: [{ name: '' }] }), null);
  assert.equal(enterFloor({ ...at, search: true, message: true }), 'final');
});
test('a PIN and a code are secret, a post code and a discount are not', () => {
  for (const name of ['PIN', 'PIN eingeben', 'TAN', 'SMS-Code', 'CVV', 'Code eingeben', 'Verification code', 'Neues Passwort']) assert.ok(isSecret(name), name);
  for (const name of ['Postleitzahl', 'Rabattcode', 'Gutscheincode', 'Pinnwand', 'Pin-Titel', 'Ländercode', 'QR-Code scannen', 'Tante Anna']) assert.ok(!isSecret(name), name);
  assert.ok(isSecretId('pin entry') && isSecretId('cvv') && !isSecretId('pinned messages') && !isSecretId('spinner'));
  assert.ok(isMessage('Nachricht schreiben') && !isMessage('Nachrichten durchsuchen'));
});
test('what a screen says cannot look like a thing, a heading or the end of a value', () => {
  assert.doesNotMatch(said('Details] [925 Weiter'), /[[\]]/);
  assert.doesNotMatch(said('# Nur eine Vorschau'), /^#/);
  assert.equal(said('Sen\u00ADden'), 'Senden');
  assert.equal(held('a "b"\n[c]').length, 'a "b"\n[c]'.length);
  assert.doesNotMatch(held('a "b"\n[c]'), /["\n[\]]/);
});
