// "Now open the calendar", said into a running Moonwalk job on a phone: the quick press opens the app where it is sure of it.
// Owns: which apps are asked about, what an answer counts as, and that one order opens one app. Never: a real phone, key or model.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MoonTabPage } from '../../../src/runtime/browser/moon-page.ts';
import type { FetchFn } from '../../../src/runtime/engines/http/common.ts';
import { quickAsker } from '../../../src/runtime/moonwalk/ask-quick.ts';
import { moonwalk } from '../../../src/runtime/moonwalk/job.ts';
import type { MoonAsk } from '../../../src/runtime/moonwalk/types.ts';
import { MoonPhone } from '../../../src/runtime/phone/moon-run.ts';
import { phoneSide } from '../../../src/runtime/phone/moon-work.ts';
import { entered } from '../models/harness.ts';
import { company } from '../moonwalk/ask-company.ts';
import { asDriver, driverOf } from './moon-rig.ts';
import { PretendPhone, type Row } from './pretend-phone.ts';

const APPS = ['Calendar', 'Maps', 'Chat', 'Bank'];
const screen = (...texts: string[]): Row[] => [{ cls: 'FrameLayout' }, ...texts.map((text, i) => ({ in: 0, cls: 'TextView', text, clickable: true, bounds: [0, 100 + i * 200, 1000, 300 + i * 200] }) as Row)];

interface Asked { questions: { type: string; name: string; instructions?: string; choices?: { value: string }[] }[] }
type Sure = Record<string, number>;

/** One job that waits after its first answer for the next order. `sure`: how likely Luna says each app, and `before`, are. */
async function run(orders: readonly string[], sure: Sure, opens: readonly string[] = APPS) {
  const phone = new PretendPhone(screen('Anna', 'Ben'));
  const driver = driverOf(phone, Object.fromEntries(opens.map((app) => [app, () => phone.show(screen(`Inside ${app}`), { window: 20 + APPS.indexOf(app) })])));
  const page = await new MoonTabPage(new MoonPhone(phoneSide({ phone: asDriver(driver), signal: new AbortController().signal })).run, { apps: true, now: () => 0 }).open();
  const asked: Asked[] = [];
  const fetch: FetchFn = async (url, init) => {
    if (!url.endsWith('/decisions')) return Response.json({});
    const body = JSON.parse(String(init.body)) as Asked;
    asked.push(body);
    return Response.json({ usage: { input_tokens: 900 }, answers: body.questions.map((one) => {
      if (one.type === 'choice') return { type: 'choice', choice: 'nothing', confidence: 0.9, probabilities: [{ value: 'nothing', probability: 0.9 }] };
      const app = APPS.find((name) => one.instructions?.includes(`open the app ${name} now`));
      return { type: 'predicate', probability: sure[app ?? one.name] ?? 0.01 };
    }) });
  };
  const h = await company([entered('acc_openai', 'openai')]);
  let say: (words: string) => void = () => {};
  const waiting = [...orders];
  let worked = 0;
  const ask: MoonAsk = async ({ onLine }) => {
    const before = driver.opened.length;
    await new Promise((done) => { setTimeout(done, 40); });
    if (driver.opened.length > before) return '';
    const next = waiting.shift();
    if (next) setTimeout(() => say(next), 5);
    else worked += 1;
    const line = next ? '...' : 'x "the worker does it"';
    onLine?.(line);
    return line;
  };
  const result = await moonwalk({
    job: 'Look at Anna.', page, ask, parts: true, onAsk: () => {}, listen: (take) => { if (take) say = take; },
    quick: quickAsker(h.services, { apps: () => APPS, fetch }),
  });
  const named = asked.map((body) => body.questions.flatMap((one) => APPS.filter((app) => one.instructions?.includes(`open the app ${app} now`))));
  return { opened: driver.opened, asked, named, worked, result };
}

test('an app the order names is opened by the quick press, one word is enough', async () => {
  for (const order of ['Now open the calendar.', 'Calendar.']) {
    const { opened, named } = await run([order], { Calendar: 0.95 });
    assert.deepEqual(opened, ['Calendar'], order);
    assert.deepEqual(named[0], [], 'the first words name no app, so none is asked about');
    assert.deepEqual(named[1], ['Calendar'], 'and never one that was not named');
  }
});

test('unsure, two at once, or something to do here first: the worker\'s', async () => {
  for (const [order, sure] of [
    ['Is there anything in my calendar?', { Calendar: 0.7 }],
    ['Calendar or maps.', { Calendar: 0.9, Maps: 0.9 }],
    ['Copy the address and look it up in Maps.', { Maps: 0.95, before: 0.9 }],
  ] as [string, Sure][]) {
    const { opened, named, worked } = await run([order], sure);
    assert.deepEqual(opened, [], order);
    assert.ok(named[1]!.length, order);
    assert.equal(worked, 1, order);
  }
});

test('one order opens one app; the second it names is the worker\'s, and the next order may open one again', async () => {
  const { opened, named } = await run(['Open the calendar and then maps.', 'Now the bank.'], { Calendar: 0.95, Bank: 0.95 });
  assert.deepEqual(opened, ['Calendar', 'Bank']);
  assert.ok(named.slice(2).every((names) => !names.includes('Maps')), 'Maps is not asked about once the calendar is open');
});

test('an app that will not open is tried once', async () => {
  const { opened, worked } = await run(['Open the calendar.'], { Calendar: 0.95 }, ['Maps']);
  assert.deepEqual(opened, ['Calendar']);
  assert.ok(worked, 'then the worker is asked');
});

test('no question about an app whose name stands on the screen, nor about any app where none is known', async () => {
  const phone = new PretendPhone(screen('Calendar', 'Ben'));
  const page = await new MoonTabPage(new MoonPhone(phoneSide({ phone: asDriver(driverOf(phone)), signal: new AbortController().signal })).run, { apps: true, now: () => 0 }).open();
  const { openable } = await import('../../../src/runtime/moonwalk/quick-app.ts');
  const look = await page.look();
  const now = { job: 'Open the calendar.', look, page, did: [] } as unknown as Parameters<typeof openable>[0];
  assert.deepEqual(openable(now, APPS), []);
  assert.deepEqual(openable({ ...now, job: 'Open maps.' }, APPS), ['Maps']);
  assert.deepEqual(openable({ ...now, job: 'Open maps.' }, []), []);
  assert.deepEqual(openable({ ...now, job: 'Einstellungen, Akku.' }, ['Settings', 'Maps']), ['Settings'], 'the phone speaks English, the order German');
  assert.deepEqual(openable({ ...now, job: 'Kalender.' }, APPS), [], 'and on the screen it is the press on it again');
});
