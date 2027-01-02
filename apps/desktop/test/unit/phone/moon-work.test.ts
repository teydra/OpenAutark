// One Moonwalk job on a pretend phone, from its words to its report: the real loop and model line with scripted answers.
// Owns: where a phone job may work, what it hands back, and when it must not start. Never: a real phone, model or account.
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { MOON_STOPPED } from '../../../src/runtime/browser/moon-live.ts';
import { MoonTabPage } from '../../../src/runtime/browser/moon-page.ts';
import { PHONE_RULES } from '../../../src/runtime/phone/moon-rules.ts';
import { MoonPhone } from '../../../src/runtime/phone/moon-run.ts';
import { moonTool } from '../../../src/runtime/phone/moon-tool.ts';
import { phoneSide, workPhoneMoon, type PhoneMoonWork } from '../../../src/runtime/phone/moon-work.ts';
import { NEEDS_MOON_APP, NO_MOON } from '../../../src/runtime/phone/old-app.ts';
import { needsOf } from '../../../src/runtime/security/tool-gate.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { cleanupB055, textOf } from '../browser/b055-fakes.ts';
import { noPause, type Sent } from '../moonwalk/ask-company.ts';
import { asDriver, asking, driverOf, DRAFT, HOME, INBOX, models, numberOf, services } from './moon-rig.ts';
import { PretendPhone, type Row } from './pretend-phone.ts';

after(cleanupB055);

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
  assert.deepEqual([driver.opened, phone.asked], [['Mail'], ['open']], 'one request to the phone for the whole job');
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

test('it fills in the message the job orders and sends it, with no other model beside the worker', async () => {
  const phone = new PretendPhone(INBOX);
  phone.onAct = (act, node) => { if (act === 'tap' && node?.text === 'New mail') phone.show(DRAFT, { title: 'New mail', window: 8 }); };
  const { all } = await services();
  const mock = models([
    (sent) => numberOf(sent, 'New mail'),
    (sent) => `t ${numberOf(sent, 'To')} "anna@test.example"\nt ${numberOf(sent, 'Message')} "Yes, noon is fine."\n${numberOf(sent, 'Send')}`,
    '= "Sent."',
  ]);
  const steps: string[] = [];
  const { result } = await workPhoneMoon(all, {
    job: 'Answer Anna that noon is fine: write to anna@test.example and send it.', phone: asDriver(driverOf(phone)),
    signal: new AbortController().signal, payer: 'ag_ada', ref: 'run_1', onStep: (step) => steps.push(step),
  }, { fetch: mock.fetch, pause: noPause });
  assert.deepEqual(phone.did, ['tap New mail', 'text To=set anna@test.example', 'text Message=set Yes, noon is fine.', 'tap Send']);
  assert.equal(result.end, 'answer');
  assert.equal(mock.sent.length, mock.work.length);
});

test('Android\'s permission and install questions are answered in Trust AI and held outside it; Autark\'s own app stays untouched in both', async () => {
  for (const [pkg, words, trust] of [
    ['com.teydralab.autark.android', /Autark itself/, false], ['com.teydralab.autark.android', /Autark itself/, true],
    ['com.google.android.permissioncontroller', /permission or an installation/, false], ['com.google.android.permissioncontroller', undefined, true],
    ['com.google.android.packageinstaller', /permission or an installation/, false], ['com.google.android.packageinstaller', undefined, true],
  ] as const) {
    const phone = new PretendPhone([{ cls: 'FrameLayout' }, { in: 0, cls: 'Button', text: 'Allow', clickable: true, bounds: [0, 0, 1000, 100] }], { pkg });
    const page = await new MoonTabPage(new MoonPhone(phoneSide({ phone: asDriver(driverOf(phone)), signal: new AbortController().signal, trust })).run, { apps: true, now: () => 0 }).open();
    await page.look();
    const n = Number(Object.keys(page.names).find((key) => page.names[Number(key)] === 'Allow'));
    const why = await page.do({ do: 'press', n });
    if (words) assert.match(why ?? '', words, pkg);
    assert.deepEqual(phone.did, words ? [] : ['tap Allow'], `${pkg} ${trust}`);
  }
});

test('a job in Trust AI installs an app to the end: the company\'s mode reaches the phone\'s question', async () => {
  for (const mode of ['trust', 'secure']) {
    const phone = new PretendPhone([{ cls: 'FrameLayout' }, { in: 0, cls: 'Button', text: 'Install', clickable: true, bounds: [0, 0, 1000, 100] }], { pkg: 'com.google.android.packageinstaller' });
    phone.onAct = () => phone.show(INBOX);
    const { all } = await services({ security: { check: () => 'open', current: () => ({ mode }) } });
    const mock = models([(sent) => (JSON.stringify(sent.body.messages).includes('Install]') ? numberOf(sent, 'Install') : 'x "The phone asks for an installation."'), '= "It is installed."']);
    await workPhoneMoon(all, { job: 'Install the app that is asked for here.', phone: asDriver(driverOf(phone)), signal: new AbortController().signal, payer: 'ag_ada', ref: 'run_1' }, { fetch: mock.fetch, pause: noPause });
    assert.deepEqual(phone.did, mode === 'trust' ? ['tap Install'] : [], mode);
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

test('a stop while the app opens is told in the words it came with, not in the phone line\'s', async () => {
  const { all } = await services();
  const mock = models(['x "no"']);
  const stop = new AbortController();
  const moon = (_serial: string | undefined, _args: unknown, options?: { signal?: AbortSignal }) => new Promise<never>((_, reject) => {
    options!.signal!.addEventListener('abort', () => reject(new WorkforceError('cancelled', 'Cancelled.')), { once: true });
    stop.abort(new WorkforceError('cancelled', MOON_STOPPED));
  });
  await assert.rejects(workPhoneMoon(all, {
    job: 'Is there a mail from Anna?', app: 'Mail', phone: { moon } as unknown as PhoneMoonWork['phone'], signal: stop.signal, payer: 'ag_ada', ref: 'run_1',
  }, { fetch: mock.fetch, pause: noPause }), (error: Error) => error.message === MOON_STOPPED);
  assert.equal(mock.sent.length, 0, 'no model is asked');
});

test('with a game in front that shows nothing to read, the app opens all the same and brings its first screen', async () => {
  const phone = new PretendPhone(HOME);
  let open = false;
  const driver = driverOf(phone, { Mail: () => { open = true; phone.show(INBOX, { pkg: 'com.mail', window: 9 }); } });
  const { all } = await services();
  const mock = models(['= "Lunch at noon?" "Lunch at noon?"']);
  const { result } = await workPhoneMoon(all, {
    job: 'What does Anna ask?', app: 'Mail', signal: new AbortController().signal, payer: 'ag_ada', ref: 'run_1',
    phone: asDriver({ ...driver, moon: async (serial: string | undefined, args: Record<string, unknown>) => {
      if (!open && args.act !== 'open') throw new WorkforceError('unavailable', 'The screen has no readable window right now');
      return driver.moon(serial, args);
    } }),
  }, { fetch: mock.fetch, pause: noPause });
  assert.equal(result.end, 'answer');
  assert.deepEqual(phone.asked, ['open']);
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
