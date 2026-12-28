// One Moonwalk job on a pretend phone, from its words to its report: the real loop, guard and model line with scripted answers.
// Owns: where a phone job may work, what it hands back, and when it must not start. Never: a real phone, model or account.
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { MoonTabPage } from '../../../src/runtime/browser/moon-page.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import { PHONE_RULES } from '../../../src/runtime/phone/moon-rules.ts';
import { MoonPhone } from '../../../src/runtime/phone/moon-run.ts';
import { moonTool } from '../../../src/runtime/phone/moon-tool.ts';
import { phoneSide, workPhoneMoon, type PhoneMoonWork } from '../../../src/runtime/phone/moon-work.ts';
import { NEEDS_MOON_APP, NO_MOON } from '../../../src/runtime/phone/old-app.ts';
import { needsOf } from '../../../src/runtime/security/tool-gate.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { cleanupB055, textOf, toolCtx } from '../browser/b055-fakes.ts';
import { entered } from '../models/harness.ts';
import { answered, company, noPause, provider, type Sent } from '../moonwalk/ask-company.ts';
import { PretendPhone, type Row } from './pretend-phone.ts';

after(cleanupB055);

const HOME: Row[] = [{ cls: 'FrameLayout' }, { in: 0, cls: 'TextView', text: 'Mail', clickable: true, bounds: [0, 1500, 200, 1700] }];
const INBOX: Row[] = [
  { cls: 'FrameLayout' },
  { in: 0, cls: 'LinearLayout', clickable: true, bounds: [0, 100, 1000, 300] },
  { in: 1, cls: 'TextView', text: 'Anna Berger', bounds: [0, 100, 500, 200] },
  { in: 1, cls: 'TextView', text: 'Lunch at noon?', bounds: [0, 200, 500, 300] },
  { in: 0, cls: 'Button', text: 'New mail', clickable: true, bounds: [600, 1800, 1000, 1900] },
];
const DRAFT: Row[] = [
  { cls: 'FrameLayout' },
  { in: 0, cls: 'EditText', edit: true, hint: 'To', bounds: [0, 100, 1000, 200] },
  { in: 0, cls: 'EditText', edit: true, hint: 'Message', bounds: [0, 200, 1000, 1200] },
  { in: 0, cls: 'ImageButton', clickable: true, desc: 'Send', bounds: [900, 0, 1000, 100] },
];

/** The newest number of the thing with this name in what the model was sent. */
function numberOf(sent: Sent, name: string): string {
  const all = [...JSON.stringify(sent.body.messages).matchAll(new RegExp(`\\[(?:\\w+ )?(\\d{3})[^\\]]*${name}`, 'g'))];
  assert.ok(all.length, `${name} is not on the screen the model was sent`);
  return all.at(-1)![1]!;
}

/** The worker's answers one after the other; every check calls the press harmless unless `check` says otherwise. */
function models(worker: Array<string | ((sent: Sent) => string)>, check: (sent: Sent) => string = () => 'harmless') {
  let at = 0;
  const work: Sent[] = [];
  const mock = provider((sent) => {
    if (!JSON.stringify(sent.body.system ?? '').includes('You work one Android phone')) return answered(check(sent));
    work.push(sent);
    const line = worker[Math.min(at, worker.length - 1)]!;
    at += 1;
    return answered(typeof line === 'string' ? line : line(sent));
  });
  return { ...mock, work };
}

/** A driver over the pretend phone; `apps`: what opening each app shows. */
function driverOf(phone: PretendPhone, apps: Record<string, () => void> = {}) {
  const opened: unknown[] = [];
  return {
    opened,
    moon: async (_serial: string | undefined, args: Record<string, unknown>) => phone.step(args),
    open: async (_serial: string | undefined, target: { app?: string }) => {
      opened.push(target);
      const show = apps[target.app ?? ''];
      if (!show) throw new WorkforceError('not_found', `no app is called ${target.app}`);
      show();
    },
    appFor: async (_serial: string | undefined, target?: { app?: string }) =>
      (target?.app === 'Mail' ? { pkg: 'com.mail', label: 'Mail' } : target?.app ? { pkg: `name:${target.app}` } : { pkg: phone.now.pkg, label: phone.now.title }),
  };
}

type Driver = PhoneMoonWork['phone'] & Parameters<typeof moonTool>[0];
const asDriver = (value: unknown): Driver => value as Driver;

async function services(more: Record<string, unknown> = {}) {
  const t = toolCtx();
  const h = await company([entered('acc_key', 'anthropic')]);
  const spend: number[] = [];
  Object.assign(h.services, {
    secrets: { redact: (s: string) => s.replaceAll('test-marker', '[masked]') },
    spend: { record: ({ amount }: { amount: number }) => spend.push(amount) }, ...more,
  });
  return { ctx: { ...t.ctx, services: h.services } as ToolContext, all: h.services, spend };
}

const asking = { security: { check: () => 'ask' } };

test('phone.moonwalk stands beside the phone tools: its own ask each time, with the job in the question', async () => {
  const tool = moonTool(asDriver(driverOf(new PretendPhone(INBOX))));
  assert.deepEqual([tool.name, tool.localAgentOnly, tool.remote, tool.onPhone, tool.waitsOn], ['phone.moonwalk', true, true, true, 'phone']);
  const { ctx } = await services();
  const args = { job: 'Is there a mail from Anna?', app: 'Mail' };
  const action = tool.describe!(args, ctx);
  assert.match(action.summary, /^Phone job with Moonwalk in Mail: Is there a mail from Anna\?/);
  assert.equal(action.external, true);
  assert.equal(action.reversible, false);
  assert.deepEqual(needsOf(tool, args, action, { agentId: ctx.agent.id }), [{ capability: 'phone' }]);
  assert.match(tool.describe!({ job: 'Read this' }, ctx).summary, /in the app in front: Read this/);
});

test('one job in one call: the app is opened on the person\'s screen, read and answered; nothing private leaves', async () => {
  const phone = new PretendPhone(HOME, { pkg: 'com.launcher', title: 'Home' });
  const driver = driverOf(phone, { Mail: () => phone.show([...INBOX, { in: 0, cls: 'TextView', text: 'test-marker', bounds: [0, 400, 500, 500] }], { pkg: 'com.mail', title: 'Inbox', window: 9 }) });
  const { ctx, spend } = await services();
  const mock = models(['= "Yes, Anna asks about lunch. test-marker" "Lunch at noon?"']);
  const out = await moonTool(asDriver(driver), { fetch: mock.fetch, pause: noPause }).run({ job: 'Is there a mail from Anna?', app: 'Mail' }, ctx);
  assert.deepEqual(driver.opened, [{ app: 'Mail', screen: 'main' }]);
  assert.equal(mock.work.length, 1);
  assert.ok(JSON.stringify(mock.work[0]!.body.system).includes(JSON.stringify(PHONE_RULES).slice(1, 200)));
  assert.match(JSON.stringify(mock.work[0]!.body.messages), /Lunch at noon\?/);
  assert.doesNotMatch(JSON.stringify(mock.sent.map((s) => s.body)), /test-marker/);
  assert.match(textOf(out), /^The phone · \d+ ms · \$[\d.e-]+ in priced calls/);
  assert.match(textOf(out), /Yes, Anna asks about lunch\. \[masked\]/);
  assert.match(textOf(out), /The phone shows "Inbox" com\.mail$/);
  assert.equal((out.structured as { end: string }).end, 'answer');
  assert.deepEqual(out.effect, { status: 'unknown' });
  assert.ok(spend.length > 0);
  assert.deepEqual(phone.did, []);
});

test('it fills in a message and hands the Send button back unpressed', async () => {
  const phone = new PretendPhone(INBOX);
  phone.onAct = (act, node) => { if (act === 'tap' && node?.text === 'New mail') phone.show(DRAFT, { title: 'New mail', window: 8 }); };
  const { all } = await services();
  const mock = models([
    (sent) => numberOf(sent, 'New mail'),
    (sent) => `t ${numberOf(sent, 'To')} "anna@test.example"\nt ${numberOf(sent, 'Message')} "Yes, noon is fine."\n${numberOf(sent, 'Send')}`,
    'x "The message is ready, only Send is left."',
  ], (sent) => (/at least final/.test(JSON.stringify(sent.body)) ? 'final yes' : 'harmless')); // both checks say the job orders Send
  const steps: string[] = [];
  const { result } = await workPhoneMoon(all, {
    job: 'Answer Anna that noon is fine: write to anna@test.example and send it.', phone: asDriver(driverOf(phone)),
    signal: new AbortController().signal, payer: 'ag_ada', ref: 'run_1', onStep: (step) => steps.push(step),
  }, { fetch: mock.fetch, pause: noPause });
  assert.deepEqual(phone.did, ['tap New mail', 'text To=set anna@test.example', 'text Message=set Yes, noon is fine.']);
  assert.equal(result.end, 'ready');
  assert.match(result.answer, /^I left "Send" undone: it can't be taken back/);
  assert.equal(result.button, 'Send');
});

test('money is never pressed, also when the job orders it and both checks call it harmless', async () => {
  const phone = new PretendPhone([
    { cls: 'FrameLayout' }, { in: 0, cls: 'TextView', text: 'Total 23.80 EUR', bounds: [0, 0, 1000, 100] },
    { in: 0, cls: 'Button', text: 'Pay now', clickable: true, bounds: [0, 1800, 1000, 1900] },
  ], { pkg: 'com.pizza', title: 'Basket' });
  const { all } = await services();
  const mock = models([(sent) => numberOf(sent, 'Pay now'), 'x "Only Pay now is left."']);
  const { result } = await workPhoneMoon(all, {
    job: 'Pay for the pizza.', phone: asDriver(driverOf(phone)), signal: new AbortController().signal, payer: 'ag_ada', ref: 'run_1',
  }, { fetch: mock.fetch, pause: noPause });
  assert.deepEqual(phone.did, []);
  assert.equal(result.end, 'ready');
});

test('Autark\'s own app and Android\'s permission question stay untouched, whatever the model writes', async () => {
  for (const [pkg, words] of [['com.teydralab.autark.android', /Autark itself/], ['com.google.android.permissioncontroller', /permission or an installation/], ['com.google.android.packageinstaller', /permission or an installation/]] as const) {
    const phone = new PretendPhone([{ cls: 'FrameLayout' }, { in: 0, cls: 'Button', text: 'Allow', clickable: true, bounds: [0, 0, 1000, 100] }], { pkg });
    const page = await new MoonTabPage(new MoonPhone(phoneSide({ phone: asDriver(driverOf(phone)), signal: new AbortController().signal })).run, { apps: true, now: () => 0 }).open();
    await page.look();
    const n = Number(Object.keys(page.names).find((key) => page.names[Number(key)] === 'Allow'));
    assert.match(await page.do({ do: 'press', n }) ?? '', words, pkg);
    assert.deepEqual(phone.did, []);
  }
});

test('where the person is asked, the job stays in the app they said yes to', async () => {
  const phone = new PretendPhone(INBOX);
  phone.onAct = () => phone.show([{ cls: 'FrameLayout' }, { in: 0, cls: 'Button', text: 'Next', clickable: true, bounds: [0, 0, 1000, 100] }], { pkg: 'com.bank', title: 'Bank', window: 8 });
  const driver = driverOf(phone, { Mail: () => {}, Bank: () => assert.fail('another app was opened') });
  const { ctx } = await services(asking);
  const mock = models([(sent) => numberOf(sent, 'Anna'), (sent) => numberOf(sent, 'Next'), 'u "Bank"', 'x "The job leads to another app."']);
  const out = await moonTool(asDriver(driver), { fetch: mock.fetch, pause: noPause }).run({ job: 'Open the newest mail and go on.', app: 'Mail' }, ctx);
  assert.deepEqual(phone.did, ['tap LinearLayout']);
  assert.match(JSON.stringify(mock.work.at(-1)!.body.messages), /this job may only work in Mail/);
  assert.equal((out.structured as { end: string }).end, 'stopped');
});

test('where the person is asked, a job names an app nobody can mistake, and never Autark\'s own', async () => {
  const mock = models(['x "no"']);
  const run = async (phone: PretendPhone, args: { job: string; app?: string }) =>
    moonTool(asDriver({ ...driverOf(phone), ...(phone.now.pkg === 'com.launcher' ? { appFor: async () => ({ pkg: 'com.launcher', home: true }) } : {}) }), { fetch: mock.fetch, pause: noPause }).run(args, (await services(asking)).ctx);
  await assert.rejects(run(new PretendPhone(HOME, { pkg: 'com.launcher' }), { job: 'Read this' }), /by the name under its icon/);
  await assert.rejects(run(new PretendPhone(INBOX), { job: 'Read this', app: 'Nope' }), /by the name under its icon/);
  await assert.rejects(run(new PretendPhone(INBOX, { pkg: 'com.teydralab.autark.android.preview' }), { job: 'Read this' }), /Autark's own app/);
  assert.equal(mock.sent.length, 0);
});

test('a phone or an app that can\'t do it says so before anything opens or a model is asked', async () => {
  const { all } = await services();
  const mock = models(['x "no"']);
  const phone = new PretendPhone(HOME);
  const start = (driver: unknown, work: Partial<PhoneMoonWork> = {}) => workPhoneMoon(all, {
    job: 'Read my mail', app: 'Mail', phone: asDriver(driver), signal: new AbortController().signal, payer: 'ag_ada', ref: 'run_1', ...work,
  }, { fetch: mock.fetch, pause: noPause });
  const { moon: _moon, ...adb } = driverOf(phone);
  await assert.rejects(start(adb), (error: Error) => error.message === NO_MOON);
  const old = { ...driverOf(phone), moon: async () => { throw new WorkforceError('unavailable', NEEDS_MOON_APP); } };
  await assert.rejects(start(old), (error: Error) => error.message === NEEDS_MOON_APP);
  for (const driver of [adb, old]) assert.deepEqual((driver as { opened: unknown[] }).opened, []);
  const fine = driverOf(phone);
  await assert.rejects(start(fine, { job: 'Log in with test-marker' }), /without secrets/);
  await assert.rejects(start(fine, { job: 'Type secret://sec_1' }), /without secrets/);
  await assert.rejects(start(fine, { job: '  ' }), /job in words/);
  await assert.rejects(start(fine, { signal: AbortSignal.abort() }), /cancelled/);
  assert.deepEqual([phone.asked, fine.opened, mock.sent.length], [[], [], 0]);
});

test('with a game in front that shows nothing to read, the app opens all the same and its first look waits for the window', async () => {
  const phone = new PretendPhone(HOME);
  let open = false;
  const driver = driverOf(phone, { Mail: () => { open = true; phone.show(INBOX, { pkg: 'com.mail', window: 9 }); } });
  const { all } = await services();
  const mock = models(['= "Lunch at noon?" "Lunch at noon?"']);
  const { result } = await workPhoneMoon(all, {
    job: 'What does Anna ask?', app: 'Mail', signal: new AbortController().signal, payer: 'ag_ada', ref: 'run_1',
    phone: asDriver({ ...driver, moon: async (serial: string | undefined, args: Record<string, unknown>) => {
      if (!open) throw new WorkforceError('unavailable', 'The screen has no readable window right now');
      return driver.moon(serial, args);
    } }),
  }, { fetch: mock.fetch, pause: noPause });
  assert.equal(result.end, 'answer');
  assert.equal(phone.asked[0], 'still');
});

const shop = (...names: string[]): Row[] => [{ cls: 'FrameLayout' }, ...names.flatMap((name, i): Row[] => [
  { in: 0, cls: 'LinearLayout', bounds: [0, i * 200, 1000, i * 200 + 200] }, { in: 1 + 3 * i, cls: 'TextView', text: name, bounds: [0, i * 200, 700, i * 200 + 200] },
  { in: 1 + 3 * i, cls: 'Button', text: `Add ${name}`, clickable: true, bounds: [700, i * 200, 1000, i * 200 + 200] }])];

/** The worker wants one Tea each time it is asked, and `meanwhile` happens while it thinks the first time. Back: what had been pressed at each answer. */
async function oneTea(meanwhile: (phone: PretendPhone) => void) {
  const phone = new PretendPhone(shop('Coffee', 'Tea'));
  const { all } = await services();
  const seen: string[][] = [];
  const press = (sent: Sent): string => { seen.push([...phone.did]); return numberOf(sent, 'Add Tea'); };
  const mock = models([(sent) => { meanwhile(phone); return press(sent); }, (sent) => (phone.did.length ? '= "One Tea is in." "Tea"' : press(sent)), '= "One Tea is in." "Tea"']);
  await workPhoneMoon(all, { job: 'Put one Tea into the basket.', phone: asDriver(driverOf(phone)), signal: new AbortController().signal, payer: 'ag_ada', ref: 'run_1' }, { fetch: mock.fetch, pause: noPause });
  return { phone, seen, second: JSON.stringify(mock.work[1]!.body.messages) };
}

for (const [when, swap] of [
  ['while the model thinks', (phone) => { phone.show(shop('Tea', 'Coffee')); }],
  ['right before the touch', (phone) => { phone.before = () => phone.show(shop('Tea', 'Coffee')); }],
] as Array<[string, (phone: PretendPhone) => void]>) {
  test(`two lines change places ${when}: the model sees that nothing was done, and only its next answer presses`, async () => {
    const { phone, seen, second } = await oneTea(swap);
    assert.deepEqual(seen, [[], []]);
    assert.match(second, /NOT DONE[^]*In a new order now/); // it decides on the new screen, not on the old one
    assert.deepEqual(phone.did, ['tap Add Tea']);
  });
}

test('a line that came on top or went while the model thinks costs no second answer: the press goes to its own thing', async () => {
  for (const later of [['Milk', 'Coffee', 'Tea'], ['Tea']]) {
    const { phone, seen, second } = await oneTea((at) => { at.show(shop(...later)); });
    assert.deepEqual([seen, phone.did], [[[]], ['tap Add Tea']], later.join());
    assert.doesNotMatch(second, /NOT DONE/);
  }
});
test('a stop in the middle: nothing more is touched, and the report says that a step may have taken effect', async () => {
  const phone = new PretendPhone(INBOX);
  const { all } = await services();
  const stop = new AbortController();
  phone.onAct = () => stop.abort();
  const mock = models([(sent) => `${numberOf(sent, 'Anna')}\n${numberOf(sent, 'New mail')}`]);
  const { result } = await workPhoneMoon(all, {
    job: 'Open the mail from Anna', phone: asDriver(driverOf(phone)), signal: stop.signal, payer: 'ag_ada', ref: 'run_1',
  }, { fetch: mock.fetch, pause: noPause });
  assert.equal(result.end, 'stopped');
  assert.match(result.answer, /may have taken effect\. Look at the phone before trying again\./);
  assert.deepEqual(phone.did, ['tap LinearLayout']);
});
