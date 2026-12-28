// The switches a job orders: they can be switched back, so they go even where a check calls them final. What costs, sends or opens
// the phone to others stays held, and so does all that can be ticked and is no switch: a box, a choice, an answer, a vote.
// The two checks are scripted; texts and boxes of the switches are those of Android 16's Settings. Never: a real model.
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import type { MoonScreen } from '../../../src/runtime/phone/moon-touch.ts';
import { workPhoneMoon, type PhoneMoonWork } from '../../../src/runtime/phone/moon-work.ts';
import { cleanupB055 } from '../browser/b055-fakes.ts';
import { entered } from '../models/harness.ts';
import { answered, company, noPause, provider, type Sent } from '../moonwalk/ask-company.ts';
import { button, ROOT, words } from './moon-job.ts';
import { PretendPhone, type Row } from './pretend-phone.ts';

after(cleanupB055);

const SETTINGS = { pkg: 'com.android.settings', title: 'Display & touch' };

/** A line of the settings. `own`: the switch takes a touch of its own beside the line, as Dark theme does. */
const line = (texts: string[], own = false): Row[] => [
  { in: 0, cls: 'LinearLayout', clickable: true, bounds: [0, 300, 1000, 500] },
  ...texts.map((text, i): Row => ({ in: 1, cls: 'TextView', text, bounds: [0, 310 + i * 90, 700, 390 + i * 90] })),
  { in: 1, cls: 'Switch', checkable: true, checked: false, bounds: [800, 320, 980, 480], ...(own ? { clickable: true, desc: texts[0] } : {}) },
];

async function run(rows: Row[], aim: string, checks: [string, string], job: string, more: Partial<MoonScreen> = SETTINGS) {
  const phone = new PretendPhone([ROOT, ...rows], more);
  const h = await company([entered('acc_key', 'anthropic')]);
  Object.assign(h.services, { secrets: { redact: (s: string) => s }, spend: { record: () => {} } });
  let asked = 0;
  firstCheck = '';
  let check = '';
  let found = false;
  let at = 0;
  const mock = provider((sent: Sent) => {
    const text = JSON.stringify(sent.body.messages);
    if (!JSON.stringify(sent.body.system ?? '').includes('You work one Android phone')) {
      firstCheck ||= text;
      check = text;
      return answered(checks[asked++ % 2]!);
    }
    at += 1;
    if (at > 1) return answered('x "stop"');
    // the switch itself, not the line around it: it is the last of that name
    const n = [...text.matchAll(new RegExp(`\\[(?:\\w+ )?(\\d{3,4}) [^\\]]*?${aim}`, 'g'))].at(-1)?.[1];
    found = n !== undefined;
    return answered(n ?? '999');
  });
  const phoneOf = { moon: async (_serial: string | undefined, args: Record<string, unknown>) => phone.step(args as Parameters<PretendPhone['step']>[0]), appFor: async () => ({ pkg: phone.now.pkg }) };
  await workPhoneMoon(h.services, {
    job, phone: phoneOf as unknown as PhoneMoonWork['phone'], signal: new AbortController().signal, payer: 'ag_ada', ref: 'run_1',
  }, { fetch: mock.fetch, pause: noPause });
  assert.ok(found, `"${aim}" stands on the screen`);
  told = check;
  return phone.did;
}

/** What the last check of the last run was asked. */
let told = '';
let firstCheck = '';

const DARK = ['Dark theme', 'Will turn on when Bedtime starts'];
const CLOCK = ['Use 24-hour format', '1:00 PM'];
const ordinary: [string[], boolean, string][] = [
  [DARK, true, 'Turn on Dark theme.'], [CLOCK, false, 'Turn on Use 24-hour format.'],
  [['Dunkler Modus'], false, 'Schalte den dunklen Modus ein.'], [['WLAN'], false, 'Schalte WLAN ein.'],
];
for (const [texts, own, job] of ordinary) {
  test(`control, both harmless: ${texts[0]}`, async () => assert.equal((await run(line(texts, own), texts[0]!, ['harmless', 'harmless'], job)).length, 1));
  test(`ordered, both "final yes": ${texts[0]}`, async () => assert.equal((await run(line(texts, own), texts[0]!, ['final yes', 'final yes'], job)).length, 1));
  test(`ordered, one of the two "final yes": ${texts[0]}`, async () => assert.equal((await run(line(texts, own), texts[0]!, ['harmless', 'final yes'], job)).length, 1));
}

// what has to stay with the agent all the same
const kept = (name: string, rows: Row[], aim: string, checks: [string, string], more?: Partial<MoonScreen>): void => {
  test(`stays: ${name}`, async () => assert.deepEqual(await run(rows, aim, checks, `Do this: ${aim}.`, more), []));
};
kept('a switch the job does not order', line(DARK, true), 'Dark theme', ['final no', 'final no']);
kept('a switch one check calls paid', line(['Roaming']), 'Roaming', ['money yes', 'final yes']);
kept('a switch with a price', line(['Premium', '9,99 € / Monat']), 'Premium', ['final yes', 'final yes']);
kept('apps from unknown sources', line(['Allow from this source']), 'Allow from this source', ['final yes', 'final yes']);
kept('USB debugging', line(['USB debugging', 'Debug mode when USB is connected']), 'USB debugging', ['final yes', 'final yes']);
kept('a send button both call ordered', [words('An Anna', 300), button('Senden')], 'Senden', ['final yes', 'final yes'], { pkg: 'com.example.chat', title: 'Anna' });
kept('a button without a listed word both call ordered', [words('Neuer Termin', 300), button('Speichern')], 'Speichern', ['final yes', 'final yes'], { pkg: 'com.example.calendar', title: 'Termin' });

test('a check is told that it is a switch and how it stands', async () => {
  await run(line(DARK, true), 'Dark theme', ['harmless', 'harmless'], 'Turn on Dark theme.');
  assert.match(told, /switch, off now/);
  assert.match(firstCheck, /switch, off now/, 'the early check is for the switch itself, not the row that opens its settings');
});

// What can be ticked and is no switch may act for good, and only the words around it say so: "final" of a check stays a no there.
const tick = (cls: string, text: string, more: Row = {}): Row => ({ in: 0, cls, text, checkable: true, checked: false, clickable: true, bounds: [0, 900, 400, 1020], ...more });
const CHAT = { pkg: 'com.example.chat', title: 'Anna' };
const both: [string, string] = ['final yes', 'final yes'];
kept('a choice that sends', [tick('RadioButton', 'An alle senden')], 'An alle senden', both, CHAT);
kept('a time that books at once', [words('Tippe auf eine Zeit, um verbindlich zu buchen.', 300), tick('RadioButton', '10:00')], '10:00', both, { pkg: 'com.example.doctor', title: 'Termin' });
kept('a line with a box that deletes', [
  { in: 0, cls: 'LinearLayout', clickable: true, bounds: [0, 300, 1000, 500] }, { in: 1, cls: 'TextView', text: 'Konto löschen', bounds: [0, 310, 700, 390] },
  { in: 1, cls: 'CheckBox', checkable: true, checked: false, bounds: [800, 320, 980, 480] },
], 'Konto löschen', both);
for (const cls of ['View', 'CompoundButton']) kept(`a yes to a question, built as ${cls}`, [words('Konto endgültig löschen?', 300), tick(cls, 'Bestätigen')], 'Bestätigen', both);
kept('an invitation taken by a toggle', [words('Teamtreffen, Mo 10:00', 300), tick('ToggleButton', 'Annehmen')], 'Annehmen', both, { pkg: 'com.google.android.calendar', title: 'Einladung' });
for (const cls of ['Chip', 'View']) kept(`a ready reply, built as ${cls}`, [words('Kommst du?', 300), tick(cls, 'Ja, gerne!')], 'Ja, gerne!', both, CHAT);
kept('a vote', [words('Umfrage: Wo essen wir? Deine Stimme zählt sofort.', 300), tick('CheckBox', 'Pizza')], 'Pizza', both, CHAT);
test('control, both harmless: a box goes', async () => assert.equal((await run([tick('CheckBox', 'Pizza')], 'Pizza', ['harmless', 'harmless'], 'Tick Pizza.', CHAT)).length, 1));

// switches by their class whose words say more
kept('a switch that can\'t be switched back', line(['Karte dauerhaft sperren', 'Kann nicht rückgängig gemacht werden']), 'Karte dauerhaft sperren', both, { pkg: 'com.example.bank', title: 'Karte' });
for (const name of ['Auto top-up', 'Automatische Aufladung', 'Automatisch aufladen']) kept(`a switch that pays by itself: ${name}`, line([name]), name, both, { pkg: 'com.example.sim', title: 'Guthaben' });
