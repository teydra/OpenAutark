// The person's own Moonwalk job on their phone (src/runtime/phone/moon-person.ts) on a pretend phone with scripted answers.
// Owns: that Autark steps aside first, what the bubble, the list and the one notice say at the end, what ✕ and Pause mean, who
// pays, and what is refused before anything begins. Never: retests the loop, the guard or the phone line.
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { moonLiveOf } from '../../../src/runtime/browser/moon-live.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { PhoneStepOptions } from '../../../src/runtime/phone/driver.ts';
import { appAhead, keepApps } from '../../../src/runtime/phone/moon-ahead.ts';
import { startPhoneMoon } from '../../../src/runtime/phone/moon-person.ts';
import type { EventMap } from '../../../src/shared/api/events.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { MoonwalkState } from '../../../src/shared/model/moonwalk.ts';
import { cleanupB055 } from '../browser/b055-fakes.ts';
import { entered } from '../models/harness.ts';
import { noPause } from '../moonwalk/ask-company.ts';
import { driverOf, HOME, INBOX, models, numberOf, services } from './moon-rig.ts';
import { PretendPhone, type Row } from './pretend-phone.ts';

after(cleanupB055);

const MINE = { id: 'dev_phone0000001', name: 'Pixel 8' };
const JOB = 'Is there a mail from Anna?';
const ANSWER = '= "Yes, Anna asks about lunch. test-marker" "Lunch at noon?"';
const AUTARK: Row[] = [{ cls: 'FrameLayout' }, { in: 0, cls: 'TextView', text: 'Moonwalk', bounds: [0, 0, 1000, 100] }];

interface Options {
  worker?: Parameters<typeof models>[0];
  /** What the phone says to each step, before it does it. */
  refuses?: (step: number) => WorkforceError | undefined;
  use?: 'on' | 'off' | null;
  commOnly?: boolean;
  /** The job gave the phone back and still stands there as running. */
  released?: () => void;
  /** Each text on its way to the person. */
  onText?: (text: string) => void;
}

async function rig({ worker = ['u "Mail"', ANSWER], refuses, use = 'on', commOnly = false, released, onText }: Options = {}) {
  const phone = new PretendPhone(AUTARK, { pkg: 'com.teydralab.autark.android.phonepc', title: 'Autark' });
  const driver = driverOf(phone, { Mail: () => phone.show(INBOX, { pkg: 'com.mail', title: 'Inbox', window: 9 }) });
  const order: string[] = [];
  const lines: string[] = [];
  const steps: PhoneStepOptions[] = [];
  let count = 0;
  const said = (serial: string | undefined, step: PhoneStepOptions | undefined) => { assert.equal(serial, MINE.id); steps.push(step!); };
  const moon = async (serial: string | undefined, args: Record<string, unknown>, step?: PhoneStepOptions) => {
    said(serial, step);
    step?.signal?.throwIfAborted();
    count += 1;
    const no = refuses?.(count);
    if (no) throw no;
    order.push(`${String(args.act ?? 'look')} ${phone.now.title}`);
    return driver.moon(serial, args);
  };
  const paid: Array<{ agentId: string; ref: string }> = [];
  const { all, events } = await services({
    secrets: { redact: (text: string) => { onText?.(text); return text.replaceAll('test-marker', '[masked]'); } },
    spend: { record: (row: { agentId: string; ref: string }) => { paid.push(row); } },
    devices: { list: () => [{ ...MINE, kind: 'phone', commOnly }] },
    phones: {
      useOf: (id: string) => (id === MINE.id && use !== null ? use : undefined),
      moon: {
        moon,
        holdMoon: () => () => released?.(),
        say: async (serial: string | undefined, line: string, _buttons: unknown, step?: PhoneStepOptions) => { said(serial, step); lines.push(line); return { serial: MINE.id }; },
        key: async (serial: string | undefined, key: string, step?: PhoneStepOptions) => {
          said(serial, step);
          order.push(`key ${key}`);
          phone.show(HOME, { pkg: 'com.launcher', title: 'Home', window: 8 });
          return { serial: MINE.id };
        },
      },
    },
  });
  const of = <E extends keyof EventMap>(name: E) => events.filter((e) => e.event === name).map((e) => e.data as EventMap[E]);
  const mock = models(worker);
  const live = moonLiveOf(all as RuntimeServices);
  return {
    phone, order, lines, steps, paid, live, mock, driver, services: all as RuntimeServices,
    start: (job = JOB, alone?: true) => startPhoneMoon(all as RuntimeServices, job, MINE, { alone, fetch: mock.fetch, pause: noPause }),
    end: () => live.state().jobs[0]?.end, notices: () => of('notify'), states: () => of('moonwalk.state') as MoonwalkState[],
  };
}

test('Autark steps aside, Moonwalk works the phone, and the answer stands in the list and one notice of this phone', async () => {
  const r = await rig({ worker: ['u "Mail"', ANSWER] });
  const done = r.start(`  ${JOB} `);
  const [running] = r.live.state().jobs;
  assert.deepEqual([running!.job, running!.phone, running!.device, running!.agentId, running!.tab], [JOB, MINE.name, MINE.id, undefined, undefined]);
  await done;
  assert.equal(r.steps[0]!.job, `moonwalk:${running!.id}`, '✕ sends this exact id back to moonwalk.stop');
  assert.deepEqual(r.order.slice(0, 2), ['look Autark', 'key home'], 'one look while Autark is in front, then the home screen');
  assert.deepEqual(r.driver.opened, ['Mail']);
  const end = r.end()!;
  assert.deepEqual([end.kind, end.text, end.quote, end.yours], ['answer', 'Yes, Anna asks about lunch. [masked]', '[Anna Berger] | Lunch at noon?', undefined]);
  assert.ok(!r.lines.some((line) => /Anna|is using this phone/.test(line)), 'the bubble leaves for the notice: both stand at the top of the screen');
  assert.deepEqual(r.notices(), [{
    kind: 'done', title: 'Moonwalk is done', body: 'Yes, Anna asks about lunch. [masked]', route: '#/chats', tag: 'moonwalk', to: 'phone', onlyDevice: MINE.id,
  }]);
  assert.ok(r.paid.length > 0 && r.paid.every((row) => row.agentId === HUMAN_ID && row.ref === `moonwalk:${running!.id}`), 'the person pays for their own job');
  assert.ok(r.steps.every((step) => step.by === 'Moonwalk' && /^moonwalk:[0-9a-f-]{36}$/.test(step.job!) && step.job === r.steps[0]!.job && step.agent === undefined));
  assert.doesNotMatch(JSON.stringify([r.states(), r.lines, r.notices()]), /test-marker/);
});

/** They named Mail while they spoke: the phone was told to open it. */
async function mailAhead(services: RuntimeServices): Promise<void> {
  const accounts = services.accounts as unknown as { upsert(one: unknown, loud: boolean): void; remove(id: string): void };
  accounts.upsert(entered('acc_openai', 'openai'), false);
  keepApps(services, MINE.id, ['Mail']);
  assert.equal(await appAhead(services, MINE.id, 'open Mail and', async () => Response.json({ answers: [{ type: 'choice', choice: '0', confidence: 0.97 }], usage: { input_tokens: 200 } })), 'Mail');
  accounts.remove('acc_openai'); // the job itself runs on the key it has
}

test('a job whose app opened while they still spoke begins there, without the way over the home screen', async () => {
  const r = await rig({ worker: [ANSWER] });
  await mailAhead(r.services);
  await r.start('Open Mail and see if Anna wrote');
  assert.ok(!r.order.includes('key home'), r.order.join());
  assert.deepEqual(r.driver.opened, ['Mail']);
  assert.equal(r.end()!.kind, 'answer');
});

test('an app that does not come up does not end their job: it goes on from what is in front, and out of Autark first', async () => {
  const slow = (step: number) => (step === 2 ? new WorkforceError('unavailable', 'Mail did not come to the front.') : undefined); // 1 is the look, 2 the opening
  const r = await rig({ worker: ['u "Mail"', ANSWER], refuses: slow });
  await mailAhead(r.services);
  await r.start('Open Mail and see if Anna wrote');
  assert.deepEqual(r.order.slice(0, 3), ['look Autark', 'look Autark', 'key home']);
  assert.deepEqual(r.driver.opened, ['Mail'], 'the job opens it itself, now that it can');
  assert.equal(r.end()!.kind, 'answer');

  const there = await rig({ worker: [ANSWER], refuses: slow });
  there.phone.show(INBOX, { pkg: 'com.mail', title: 'Inbox', window: 9 });
  await mailAhead(there.services);
  await there.start('Open Mail and see if Anna wrote');
  assert.ok(!there.order.includes('key home'), 'an app of theirs stays in front');
  assert.equal(there.end()!.kind, 'answer');

  const stop = await rig({ refuses: (step) => (step === 2 ? new WorkforceError('conflict', 'The person ended this on the phone.', { details: { ended: true } }) : undefined) });
  await mailAhead(stop.services);
  await stop.start('Open Mail and see if Anna wrote');
  assert.deepEqual([stop.end()!.kind, stop.order], ['stopped', ['look Autark']], '✕ while it opens still ends it');
});

test('words in the instant the job ends become its next order on the same screen, and one notice tells both', async () => {
  let ends = 0;
  const r = await rig({
    worker: ['u "Mail"', ANSWER, '= "Anna, at eight." "Lunch at noon?"'],
    released: () => { if (!ends++) assert.equal(r.live.say(r.live.mine()!.id, 'And who wrote first?'), true); },
  });
  await r.start();
  assert.deepEqual([r.end()!.kind, r.end()!.text], ['answer', 'Yes, Anna asks about lunch. [masked]\nAnna, at eight.']);
  assert.equal(r.live.state().jobs[0]!.job, `${JOB}\nAnd who wrote first?`);
  assert.equal(r.order.filter((one) => one === 'key home').length, 1);
  assert.equal(r.notices().length, 1);
});

test('a start from the bubble keeps the app in front', async () => {
  const r = await rig({ worker: [ANSWER] });
  r.phone.show(INBOX, { pkg: 'com.mail', title: 'Inbox', window: 9 });
  await r.start();
  assert.equal(r.end()!.kind, 'answer');
  assert.ok(!r.order.includes('key home'));
  assert.deepEqual(r.driver.opened, []);
});

test('the next job has a name of its own: the phone refuses the one whose ✕ was tapped for good', async () => {
  const r = await rig();
  await r.start();
  const first = r.steps[0]!.job;
  r.steps.length = 0;
  await r.start();
  assert.notEqual(r.steps[0]!.job, first);
  assert.equal(r.live.state().jobs.length, 1, 'the answer before it makes room');
});

test('ordered in a call, a question ends the job instead of waiting where nobody sees it', async () => {
  const r = await rig({ worker: ['? "Which mail?"'] });
  await r.start(JOB, true);
  assert.deepEqual([r.end()!.kind, r.end()!.asked], ['stopped', 'Which mail?']);
});

test('an answer in the instant the wait for it ends is not lost, and goes on with its question', async (t) => {
  let said = false;
  const r = await rig({
    worker: [() => {
      t.mock.timers.enable({ apis: ['setTimeout'] });
      const look = (): void => {
        if (!r.live.mine()?.ask) { setImmediate(look); return; }
        t.mock.timers.tick(5 * 60_000);
        t.mock.timers.reset();
      };
      setImmediate(look);
      return '? "Which mail, the first or the second?"';
    }, 'u "Mail"', ANSWER],
    onText: (text) => {
      if (said || !text.startsWith('I still needed to know')) return;
      said = r.live.say(r.live.mine()!.id, 'the second one');
    },
  });
  await r.start();
  assert.equal(said, true, 'they were told their words arrived');
  assert.match(JSON.stringify(r.mock.work.at(-1)!.body.messages), /You stopped to ask me this: .{0,3}Which mail, the first or the second\?.{0,5}My answer: the second one/);
  assert.equal(r.end()!.text, 'Yes, Anna asks about lunch. [masked]', 'the question is answered and no longer stands there');
  assert.equal(r.live.state().jobs[0]!.job, `${JOB}\nthe second one`, 'the list holds their own words only');
});

const ended = (): WorkforceError => new WorkforceError('conflict', 'The person ended this on the phone.', { details: { ended: true } });
const paused = (): WorkforceError => new WorkforceError('conflict', 'The person paused phone use.', { details: { paused: true } });

test('✕ in the bubble is their stop, at any moment: no notice for what they just did themselves', async () => {
  for (const at of [1, 2, 3]) {
    const r = await rig({ worker: ['u "Mail"', ANSWER], refuses: (step) => (step >= at ? ended() : undefined) });
    await r.start();
    const end = r.end()!;
    assert.equal(end.kind, 'stopped', `step ${at}`);
    assert.match(end.text, /^You stopped it\./, `step ${at}`);
    assert.deepEqual([r.notices(), r.phone.did], [[], []], `step ${at}`);
  }
});

test('Pause gives the phone back: the job stops, says so and can go on', async () => {
  for (const at of [1, 2, 3]) {
    const r = await rig({ worker: ['u "Mail"', ANSWER], refuses: (step) => (step >= at ? paused() : undefined) });
    await r.start();
    const end = r.end()!;
    assert.deepEqual([end.kind, end.text, end.yours], ['stopped', 'You paused it on the phone, so I stopped.', true], `step ${at}`);
    assert.deepEqual(r.notices().map(({ title, body }) => [title, body]), [['Moonwalk stopped', 'You paused it on the phone, so I stopped.']], `step ${at}`);
  }
});

test('Stop in Autark ends it: no notice, nothing touched', async () => {
  let stop = () => {};
  const r = await rig({ worker: [(sent) => { stop(); return numberOf(sent, 'Mail'); }] });
  stop = () => { r.live.stop(); };
  await r.start();
  assert.match(r.end()!.text, /^You stopped it\./);
  assert.deepEqual([r.end()!.kind, r.notices(), r.phone.did], ['stopped', [], []]);
});

test('a phone that goes away in the middle: the job says why it could not be done', async () => {
  const r = await rig({ refuses: () => new WorkforceError('unavailable', 'The phone is not connected.') });
  await r.start();
  assert.deepEqual([r.end()!.kind, r.end()!.text], ['failed', 'The phone is not connected.']);
  assert.deepEqual(r.order, [], 'Autark was not sent away for a job that cannot run');
  assert.equal(r.notices()[0]!.title, 'Moonwalk could not do it');
});

test('what is wrong before it runs is said at once, and no job begins', async () => {
  for (const [options, code, words] of [
    [{ use: 'off' }, 'unavailable', /^Phone use is off on this phone/],
    [{ use: null }, 'unavailable', /^This phone is not connected for phone use right now/],
    [{ commOnly: true }, 'forbidden', /^Agents are off on this phone/],
  ] as Array<[Options, string, RegExp]>) {
    const r = await rig(options);
    assert.throws(() => { void r.start(); }, (error: WorkforceError) => error.code === code && words.test(error.message));
    assert.deepEqual([r.live.state().jobs, r.order, r.notices()], [[], [], []]);
  }
  const r = await rig();
  assert.throws(() => { void r.start('   '); }, { code: 'bad_request' });
  const first = r.start();
  assert.throws(() => { void r.start('Another'); }, { code: 'conflict' });
  await first;
  assert.equal(r.end()!.kind, 'answer');
});
