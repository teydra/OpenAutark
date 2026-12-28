// What a person sees of a Moonwalk job on a phone, and how they end it: its line in the live list, the chat and the phone's bubble,
// Stop and ✕, on a pretend phone with scripted answers.
// Owns: who and what those lines name, and that nothing is touched after a stop. Never: a real phone, model or account.
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { moonLiveOf, type MoonLive } from '../../../src/runtime/browser/moon-live.ts';
import { MoonTabPage } from '../../../src/runtime/browser/moon-page.ts';
import { phoneCheckingStep, phoneStepOf } from '../../../src/runtime/moonwalk/job-steps.ts';
import type { MoonLine } from '../../../src/runtime/moonwalk/words.ts';
import { workJob } from '../../../src/runtime/moonwalk/work.ts';
import { BUBBLE_EVERY_MS, MoonBubble } from '../../../src/runtime/phone/moon-bubble.ts';
import { PHONE_RULES } from '../../../src/runtime/phone/moon-rules.ts';
import { MoonPhone, type MoonPhoneStep } from '../../../src/runtime/phone/moon-run.ts';
import { moonTool } from '../../../src/runtime/phone/moon-tool.ts';
import { phoneSide, workPhoneMoon, type PhoneMoonWork } from '../../../src/runtime/phone/moon-work.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import type { MoonPermit } from '../../../src/shared/model/moon-permit.ts';
import { inOwnBrowser, onPhoneFor, type MoonwalkJob } from '../../../src/shared/model/moonwalk.ts';
import { cleanupB055, textOf } from '../browser/b055-fakes.ts';
import { noPause, type Sent } from '../moonwalk/ask-company.ts';
import { asDriver, driverOf, DRAFT, INBOX, models, numberOf, services } from './moon-rig.ts';
import { PretendPhone } from './pretend-phone.ts';

after(cleanupB055);

const PHONE = 'dev_phone0000001';
const settle = () => new Promise<void>((done) => { setImmediate(done); });

type Worker = Array<string | ((sent: Sent) => string)>;

/** Ada's tool on this phone, with everything that is said about the job while it runs. */
async function stage(phone: PretendPhone, worker: (live: MoonLive) => Worker, over: { check?: (sent: Sent) => string; driver?: Record<string, unknown> } = {}) {
  const { ctx, all, events } = await services({ devices: { list: () => [{ id: PHONE, name: 'Test phone' }] } });
  const live = moonLiveOf(all);
  const status: string[] = [];
  const header: Array<string | undefined> = [];
  const bubble: string[] = [];
  const mock = models(worker(live), over.check);
  const driver = {
    ...driverOf(phone), devices: async () => [{ serial: PHONE, model: 'Pixel 8' }],
    say: async (_serial: string | undefined, line: string) => { bubble.push(line); }, ...over.driver,
  };
  const tool = moonTool(asDriver(driver), { fetch: mock.fetch, pause: noPause });
  const watched = { ...ctx, status: (line: string) => { status.push(line); }, doing: (line: string | undefined) => { header.push(line); } } as ToolContext;
  return { live, status, header, bubble, events, mock, driver, tool, run: (args: Record<string, unknown>) => tool.run(args, watched) };
}

test('while it runs, the job stands in the live list with its agent, the phone\'s name and the step – and never as a browser job', async () => {
  const running: MoonwalkJob[][] = [];
  const s = await stage(new PretendPhone(INBOX), (live) => [() => { running.push(live.state().jobs); return '= "Anna asks about lunch." "Lunch at noon?"'; }]);
  await s.run({ job: 'What does Anna ask?' });
  assert.equal(running[0]!.length, 1);
  const [{ id: _id, startedAt: _startedAt, ...seen }] = running[0]!;
  assert.deepEqual(seen, { agentId: 'ag_ada', agent: 'Ada', phone: 'Test phone', run: 'run_1', step: 'reading the screen' });
  assert.deepEqual(s.status, ['Moonwalk works on the phone', 'reading the screen']);
  assert.deepEqual(s.header, ['reading the screen', undefined], 'the chat says the same and lets go at the end');
  assert.deepEqual(s.live.state().jobs, []);
  const [job] = running[0]!;
  assert.equal(inOwnBrowser(job!, 'ag_ada'), false, 'the agent\'s own browser shows no job that runs on a phone');
  assert.equal(inOwnBrowser({ ...job!, phone: undefined }, 'ag_ada'), true);
  assert.deepEqual([onPhoneFor(job!, 'run_1'), onPhoneFor(job!, 'run_2'), onPhoneFor({ ...job!, phone: undefined }, 'run_1')], [true, false, false]);
});

test('Stop while the model thinks: nothing is touched, the agent hears who it was, and another agent\'s job goes on', async () => {
  const phone = new PretendPhone(INBOX);
  let asked = -1;
  const s = await stage(phone, (live) => [(sent) => {
    asked = phone.asked.length;
    assert.equal(live.stop(live.state().jobs.find((job) => job.phone)!.id), true);
    return numberOf(sent, 'New mail');
  }]);
  const ben = s.live.begin({ agentId: 'ag_ben', agent: 'Ben', tab: 'web-1', step: 'reading shop.test' });
  const out = await s.run({ job: 'Open a new mail' });
  assert.match(textOf(out), /^STOPPED: The person stopped this job\. An interrupted step may have taken effect\. Look at the phone before trying again\.$/m);
  assert.deepEqual([phone.did, phone.asked.length, s.mock.work.length], [[], asked, 1]);
  assert.deepEqual(s.live.state().jobs.map(({ agent }) => agent), ['Ben']);
  assert.equal(ben.signal.aborted, false);
  assert.equal(s.header.at(-1), undefined);
});

test('what a job leaves behind comes with its report, so the agent can press Send without a look of its own', async () => {
  const phone = new PretendPhone(INBOX);
  phone.onAct = (act, node) => { if (act === 'tap' && node?.text === 'New mail') phone.show([...DRAFT, { in: 0, cls: 'TextView', text: 'test-marker', bounds: [0, 1300, 1000, 1400] }], { title: 'New mail', window: 8 }); };
  const s = await stage(phone, () => [
    (sent) => numberOf(sent, 'New mail'),
    (sent) => `t ${numberOf(sent, 'Message')} "Yes, noon is fine."\n${numberOf(sent, 'Send')}`,
  ], { check: (sent) => (/at least final/.test(JSON.stringify(sent.body)) ? 'final yes' : 'harmless') });
  const said = textOf(await s.run({ job: 'Write Anna that noon is fine and send it.' }));
  assert.match(said, /^READY: I left "Send" undone: .* Look at the screen below and check what is filled in before acting\.$/m);
  assert.doesNotMatch(said, /fresh snapshot|test-marker/);
  const [report, screen] = said.split('THE SCREEN NOW, as phone.ui_tree writes it: ');
  assert.match(report!, /The phone shows "New mail" com\.mail\n$/);
  assert.match(screen!, /^1000×2000 · \d+ elements\. Format: class "text" \(description\) #id \(actions\) @x,y$/m);
  assert.match(screen!, /^ *- EditText \(To\) @500,150$/m);
  assert.match(screen!, /^ *- EditText "Yes, noon is fine\." \(Message\) @500,700/m);
  assert.match(screen!, /^ *- ImageButton \(Send\) \(tap\) @950,50$/m);
  assert.match(screen!, /\[masked\]/);
});

test('a job that only read brings its answer alone, and after a Stop nobody says what stands on the phone', async () => {
  const read = await stage(new PretendPhone(INBOX), () => ['= "Anna asks about lunch." "Lunch at noon?"']);
  const told = textOf(await read.run({ job: 'What does Anna ask?' }));
  assert.match(told, /check the phone before acting/);
  assert.doesNotMatch(told, /THE SCREEN NOW/);
  const stopped = await stage(new PretendPhone(INBOX), (live) => [(sent) => { live.stop(); return numberOf(sent, 'New mail'); }]);
  assert.doesNotMatch(textOf(await stopped.run({ job: 'Open a new mail' })), /THE SCREEN NOW/);
});

test('Stop during a touch: that one touch was the last', async () => {
  const phone = new PretendPhone(INBOX);
  const s = await stage(phone, (live) => {
    phone.onAct = () => { live.stop(); };
    return [(sent) => `${numberOf(sent, 'New mail')}\n${numberOf(sent, 'Anna')}`];
  });
  const out = await s.run({ job: 'Open a new mail' });
  assert.match(textOf(out), /STOPPED: The person stopped this job\./);
  assert.deepEqual(phone.did, ['tap New mail']);
  assert.equal(s.mock.work.length, 1);
});

/** What the driver throws once the person tapped ✕ in the bubble (app-driver.ts), and what a pause looks like. */
const closed = () => new WorkforceError('conflict', 'The person ended my phone use for this task with ✕; this step did not run.', { details: { ended: true } });
const paused = () => new WorkforceError('conflict', 'The person paused phone use; this step did not run.');

test('✕ on the phone ends the whole job as a stop of the person; a pause is not told as one', async () => {
  for (const [refusal, theirs] of [[closed, true], [paused, false]] as const) {
    const phone = new PretendPhone(INBOX);
    const s = await stage(phone, () => [(sent) => numberOf(sent, 'New mail'), '= "Done." "New mail"'], {
      driver: { moon: async (_serial: string | undefined, args: MoonPhoneStep) => { if (args.act) throw refusal(); return phone.step(args); } },
    });
    const said = textOf(await s.run({ job: 'Open a new mail' }));
    assert.equal(/STOPPED: The person stopped this job\. They tapped ✕ on the phone/.test(said), theirs, said);
    assert.equal(/The person stopped this job/.test(said), theirs);
    assert.deepEqual([phone.did, s.mock.work.length, s.live.state().jobs], [[], 1, []]);
  }
});

test('✕ before the first look: no app opens, no model is asked, and the job says who ended it', async () => {
  const phone = new PretendPhone(INBOX);
  const s = await stage(phone, () => ['x "no"'], { driver: { moon: async () => { throw closed(); } } });
  await assert.rejects(s.run({ job: 'Read my mail', app: 'Mail' }), (error: WorkforceError) => error.code === 'cancelled' && /They tapped ✕/.test(error.message));
  assert.deepEqual([s.driver.opened, s.mock.sent.length, s.live.state().jobs], [[], 0, []]);
  assert.deepEqual(s.header, ['opening Mail', undefined]);
});

// A phone's "no" can follow a touch that had its effect, so no permission for a final press reaches one.
const PERMIT: MoonPermit = { button: 'Send', to: 'anna@test.example', toField: 'To', fields: [{ name: 'Message', text: 'Yes, noon is fine.' }] };
const filled = () => new PretendPhone(DRAFT.map((row) => (row.hint ? { ...row, text: row.hint === 'To' ? PERMIT.to : PERMIT.fields[0]!.text } : row)), { title: 'New mail' });

test('the tool has no input for the permission of a final press', async () => {
  const { tool } = await stage(filled(), () => ['x "no"']);
  assert.deepEqual(Object.keys(tool.inputSchema.properties as object).sort(), ['app', 'job']);
  assert.equal(tool.inputSchema.additionalProperties, false);
});

test('a permission handed to the job anyway is not used on a phone: Send stays with the agent', async () => {
  const { all } = await services();
  const signal = new AbortController().signal;
  const send = (sent: Sent) => numberOf(sent, 'Send');
  const final = (sent: Sent) => (/at least final/.test(JSON.stringify(sent.body)) ? 'final yes' : 'harmless');
  const order = { job: 'Send this mail to anna@test.example.', signal, payer: 'ag_ada', ref: 'run_1', send: PERMIT };
  const byPhone = filled();
  const first = models([send, 'x "Only Send is left."'], final);
  const one = await workPhoneMoon(all, { ...order, phone: asDriver(driverOf(byPhone)) } as PhoneMoonWork, { fetch: first.fetch, pause: noPause });
  const byLoop = filled();
  const second = models([send, 'x "Only Send is left."'], final);
  const page = new MoonTabPage(new MoonPhone(phoneSide({ phone: asDriver(driverOf(byLoop)), signal })).run, { apps: true, signal });
  const two = await workJob(all, { ...order, page, rules: PHONE_RULES, cut: { answer: '', plain: '' } }, { fetch: second.fetch, pause: noPause });
  for (const [{ result }, phone] of [[one, byPhone], [two, byLoop]] as const) {
    assert.deepEqual([result.end, result.button, phone.did], ['ready', 'Send', []]);
  }
});

test('the phone\'s own hands refuse a step with a permission, whoever sends it', async () => {
  const phone = filled();
  const page = await new MoonTabPage(new MoonPhone(phoneSide({ phone: asDriver(driverOf(phone)), signal: new AbortController().signal })).run, { apps: true, now: () => 0 }).open();
  await page.look();
  const n = Number(Object.keys(page.names).find((key) => page.names[Number(key)] === 'Send'));
  assert.match(await page.do({ do: 'press', n, permit: PERMIT }) ?? '', /no permission for a final press counts here/);
  assert.deepEqual(phone.did, []);
});

const PRIVATE = /Anna|Berger|Lunch|noon|test\.example|Holiday|Dating/i;

test('no step names what is tapped or typed: on a phone that is mostly a person, a message or a file', () => {
  const line = (more: Partial<MoonLine>): MoonLine => ({ n: 101, to: 102, text: 'Lunch at noon', old: 'Anna', whole: 'app:Dating', ...more }) as MoonLine;
  const all = ['press', 'double', 'right', 'hover', 'type', 'add', 'change', 'write', 'secret', 'upload', 'drag', 'path', 'scroll', 'address', 'back', 'key'] as const;
  for (const name of ['Anna Berger', 'Holiday.pdf', 'Send to Anna', 'Call Anna Berger']) {
    for (const act of all) {
      for (const kind of ['', 'field', 'box', 'pick']) {
        const said = phoneStepOf(line({ do: act, keys: 'a' }), name, kind);
        assert.ok(said);
        assert.doesNotMatch(said, PRIVATE, act);
      }
      assert.doesNotMatch(phoneCheckingStep(line({ do: act }), name), PRIVATE, act);
    }
  }
  // Words every app gives its own buttons say more than "the screen" and name nobody.
  assert.equal(phoneStepOf(line({ do: 'press' }), 'Send'), 'tapping "Send"');
  assert.equal(phoneStepOf(line({ do: 'press' }), 'Anna Berger'), 'tapping on the screen');
  assert.equal(phoneCheckingStep(line({ do: 'press' }), 'Send'), 'checking "Send" first');
  assert.equal(phoneStepOf(line({ do: 'key', keys: 'a' }), ''), 'pressing a key');
});

test('a whole job that writes a mail leaves no private word in the chat, the live list or the phone\'s bubble', async () => {
  const phone = new PretendPhone(INBOX);
  const steps: string[] = [];
  const s = await stage(phone, (live) => {
    const note = () => { steps.push(...live.state().jobs.map(({ step }) => step)); };
    phone.onAct = (act, node) => { note(); if (act === 'tap' && node?.cls === 'LinearLayout') phone.show(DRAFT, { title: 'Anna Berger', window: 8 }); };
    return [
      (sent) => { note(); return numberOf(sent, 'Anna'); },
      (sent) => { note(); return `t ${numberOf(sent, 'To')} "anna@test.example"\nt ${numberOf(sent, 'Message')} "Yes, noon is fine."\n${numberOf(sent, 'Send')}`; },
      () => { note(); return 'x "The message is ready, only Send is left."'; },
    ];
  }, { check: (sent) => (/at least final/.test(JSON.stringify(sent.body)) ? 'final yes' : 'harmless') });
  await s.run({ job: 'Answer Anna Berger that noon is fine: write to anna@test.example and send it.' });
  await settle();
  assert.deepEqual(phone.did, ['tap LinearLayout', 'text To=set anna@test.example', 'text Message=set Yes, noon is fine.']);
  for (const step of ['tapping on the screen', 'typing into a field']) {
    assert.ok(s.status.includes(step) && s.header.includes(step) && steps.includes(step), step);
  }
  assert.equal(s.bubble[0], 'Ada: reading the screen');
  assert.equal(s.bubble.at(-1), 'Ada is using this phone');
  assert.doesNotMatch(JSON.stringify([s.status, s.header, steps, s.bubble, s.events]), PRIVATE);
});

/** Timers moved by hand. */
function hands() {
  const waiting = new Map<number, () => void>();
  let count = 0;
  return {
    waits: [] as number[],
    set(fn: () => void, ms: number) { count += 1; waiting.set(count, fn); this.waits.push(ms); return count; },
    clear(handle: unknown) { waiting.delete(handle as number); },
    async ring() { const all = [...waiting.values()]; waiting.clear(); for (const fn of all) fn(); await settle(); },
    get left() { return waiting.size; },
  };
}

test('the bubble shows the newest step at most once a second, and its own words again when the job is over', async () => {
  for (const idle of [false, true]) {
    const lines: string[] = [];
    const timers = hands();
    const bubble = new MoonBubble({ say: async (_serial, line) => { lines.push(line); return { serial: PHONE }; } }, PHONE, { by: 'Ada' }, timers);
    bubble.tell('reading the screen');
    bubble.tell('scrolling');
    bubble.tell('tapping "Search"');
    await settle();
    assert.deepEqual([lines, timers.waits], [['Ada: reading the screen'], [BUBBLE_EVERY_MS]]);
    await timers.ring();
    assert.deepEqual(lines.slice(1), ['Ada: tapping "Search"']);
    if (idle) await timers.ring(); // the last line went out a while ago and nothing is under way
    bubble.end();
    bubble.tell('typing into a field');
    await settle();
    assert.deepEqual(lines.slice(2), ['Ada is using this phone'], idle ? 'idle' : 'busy');
    assert.equal(timers.left, 0, 'nothing runs on after the job');
  }
});

test('a job of the person\'s own leaves its answer in the bubble as the last line, also when no step was told before', async () => {
  for (const told of [true, false]) {
    const lines: string[] = [];
    const timers = hands();
    const bubble = new MoonBubble({ say: async (_serial, line) => { lines.push(line); return { serial: PHONE }; } }, PHONE, { by: 'Moonwalk' }, timers);
    if (told) { bubble.tell('reading the screen'); bubble.tell('scrolling'); }
    await settle();
    bubble.end('Yes, Anna asks about lunch.');
    bubble.end('Again');
    await settle();
    assert.deepEqual([lines.at(-1), lines.length, timers.left], ['Moonwalk: Yes, Anna asks about lunch.', told ? 2 : 1, 0], String(told));
  }
});

test('a bubble that takes no line ends the telling and never the job; a job without a step changes nothing there', async () => {
  let tries = 0;
  const bubble = new MoonBubble({ say: async () => { tries += 1; throw new WorkforceError('conflict', 'closed'); } }, PHONE, { by: 'Ada' }, hands());
  bubble.tell('reading the screen');
  await settle();
  bubble.tell('scrolling');
  bubble.end();
  await settle();
  assert.equal(tries, 1);
  const lines: string[] = [];
  new MoonBubble({ say: async (_serial, line) => { lines.push(line); return { serial: PHONE }; } }, PHONE, { by: 'Ada' }, hands()).end();
  new MoonBubble({}, PHONE).tell('reading the screen');
  await settle();
  assert.deepEqual(lines, []);
  const phone = new PretendPhone(INBOX);
  const s = await stage(phone, () => ['= "Anna asks about lunch." "Lunch at noon?"'], { driver: { say: async () => { throw new WorkforceError('unavailable', 'no bubble'); } } });
  assert.match(textOf(await s.run({ job: 'What does Anna ask?' })), /^ANSWER/m);
});
