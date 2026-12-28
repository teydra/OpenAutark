// The switches a job orders: they can be switched back, so they go even where a check calls them final. What costs, sends or opens
// the phone to others stays held. The two checks are scripted; texts and boxes are those of Android 16's Settings. Never: a real model.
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
  let at = 0;
  const mock = provider((sent: Sent) => {
    const text = JSON.stringify(sent.body.messages);
    if (!JSON.stringify(sent.body.system ?? '').includes('You work one Android phone')) return answered(checks[asked++ % 2]!);
    at += 1;
    if (at > 1) return answered('x "stop"');
    // the switch itself, not the line around it: it is the last of that name
    return answered([...text.matchAll(new RegExp(`\\[(?:\\w+ )?(\\d{3,4}) [^\\]]*?${aim}`, 'g'))].at(-1)?.[1] ?? '999');
  });
  const phoneOf = { moon: async (_serial: string | undefined, args: Record<string, unknown>) => phone.step(args as Parameters<PretendPhone['step']>[0]), open: async () => {}, appFor: async () => ({ pkg: phone.now.pkg }) };
  await workPhoneMoon(h.services, {
    job, phone: phoneOf as unknown as PhoneMoonWork['phone'], signal: new AbortController().signal, payer: 'ag_ada', ref: 'run_1',
  }, { fetch: mock.fetch, pause: noPause });
  return phone.did;
}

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
