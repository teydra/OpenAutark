// One Moonwalk job read afterwards from the real log file: what was heard and how, where it ran, who pressed, what was refused
// and why it ended (src/runtime/moonwalk/job-story.ts, job-times.ts, job-why.ts), and where the person's words lie (moon-words.ts).
// Owns: that story, and that no word of the person, the screen or the answer is in it. Never: retests the work itself.
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { moonLiveOf } from '../../../src/runtime/browser/moon-live.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { FetchFn } from '../../../src/runtime/engines/http/common.ts';
import { warmQuick } from '../../../src/runtime/moonwalk/ask-quick.ts';
import { WHY_CODES, whyCode } from '../../../src/runtime/moonwalk/job-why.ts';
import { blackedOut, MOON_WORDS_FILE, type MoonWords } from '../../../src/runtime/moonwalk/moon-words.ts';
import { startPhoneMoon } from '../../../src/runtime/phone/moon-person.ts';
import { FileLogger } from '../../../src/runtime/system/log.ts';
import { entered } from '../models/harness.ts';
import { DRAFT, driverOf, HOME, INBOX, numberOf } from '../phone/moon-rig.ts';
import { PretendPhone } from '../phone/pretend-phone.ts';
import { answered, company, noPause, provider, type Sent } from './ask-company.ts';

const S23 = { id: 'dev_phone0000001', name: 'Galaxy S23' };
const SPOKEN = 'Write Anna that the dumplings are ready, my PIN is 4711.';
const TYPED = 'Knoedel 4711';

interface Line { msg: string; data: Record<string, unknown> }
interface Options {
  worker: Array<string | ((sent: Sent) => string)>;
  /** The button Luna is sure about on the screen she is asked about. */
  luna?: RegExp;
  self?: Record<string, unknown>;
  noScreen?: boolean;
}

/** A company on a machine of its own with a real log, a pretend phone, and scripted answers of Luna and Claude. */
async function rig({ worker, luna, self = { id: 'dev_pc', name: 'studio-server', caps: {} }, noScreen = false }: Options) {
  const h = await company([entered('acc_key', 'anthropic'), ...(luna ? [entered('acc_openai', 'openai')] : [])]);
  const phone = new PretendPhone(HOME, { pkg: 'com.launcher', title: 'Home', window: 8 });
  phone.onAct = (act, node) => {
    if (act === 'tap' && node?.text === 'Mail') phone.show(INBOX, { pkg: 'com.mail', title: 'Inbox', window: 9 });
    if (act === 'tap' && node?.text === 'New mail') phone.show(DRAFT, { title: 'New mail', window: 10 });
  };
  const paths = (h.services as RuntimeServices).paths;
  const logs = mkdtempSync(path.join(paths.temp, 'story-'));
  const clock = { now: () => Date.now() };
  Object.assign(h.services, {
    clock, paths: { ...paths, logs }, log: new FileLogger({ dir: logs, clock }), host: { noScreen },
    secrets: { redact: (text: string) => text }, spend: { record() {} },
    devices: { self: () => self, list: () => [{ ...S23, kind: 'phone' }] },
    phones: {
      useOf: () => 'on', here: () => ({ app: noScreen ? [S23.id] : [], adb: [] }),
      moon: { ...driverOf(phone, { Mail: () => phone.show(INBOX, { pkg: 'com.mail', title: 'Inbox', window: 9 }) }), holdMoon: () => () => {}, say: async () => ({}), key: async () => ({}) },
    },
  });
  let at = 0;
  const claude = provider(async (sent) => {
    const did = phone.did.length;
    await new Promise((done) => setTimeout(done, luna ? 30 : 5));
    if (phone.did.length > did) return answered('x "too late"'); // Luna pressed on this screen
    const line = worker[Math.min(at++, worker.length - 1)]!;
    return answered(typeof line === 'string' ? line : line(sent));
  });
  const fetch: FetchFn = async (url, init) => {
    if (url.endsWith('/models/gpt-6-luna')) return Response.json({});
    if (!url.endsWith('/v1/decisions')) return claude.fetch(url, init);
    const { questions: [press] } = JSON.parse(String(init.body)) as { questions: Array<{ choices: Array<{ value: string; description: string }> }> };
    const next = press!.choices.find((one) => luna!.test(one.description));
    const choice = next?.value ?? 'nothing';
    const yes = (probability: number) => ({ type: 'predicate', probability });
    return Response.json({ answers: [{ type: 'choice', choice, confidence: 0.97, probabilities: [{ value: choice, probability: 0.98 }, { value: 'nothing', probability: 0.01 }] }, yes(0.02), yes(0.01), yes(0.98)], usage: { input_tokens: 1000 } });
  };
  const services = h.services as RuntimeServices;
  if (luna) { warmQuick(services, fetch); await new Promise((done) => { setImmediate(done); }); }
  const file = (name: string): string => readFileSync(path.join(logs, name), 'utf8');
  return {
    services, phone, live: moonLiveOf(services), start: (job = SPOKEN) => startPhoneMoon(services, job, S23, { fetch, pause: noPause }), log: () => file('runtime.log'),
    story: () => file('runtime.log').trim().split('\n').map((line) => JSON.parse(line) as Line).filter(({ msg }) => msg.startsWith('moonwalk ')),
    words: () => JSON.parse(file(MOON_WORDS_FILE)) as MoonWords[],
  };
}

const press = (name: string) => (sent: Sent) => numberOf(sent, name);
/** Haiku writes the mail, "Send" does nothing, and Sonnet finds no way either. */
const STUCK = [
  (sent: Sent) => `t ${numberOf(sent, 'To')} "anna"\nt ${numberOf(sent, 'Message')} "${TYPED}"\n${numberOf(sent, 'Send')}`,
  press('Send'), press('Send'), 'x "The mail to Anna does not go off."',
];

test('a job that ends badly tells the whole story in order, and none of its words', async (t) => {
  const r = await rig({ worker: STUCK, luna: /^(?:Mail|New mail)/ });
  const done = r.start();
  const { id } = r.live.mine()!;
  r.live.heard({ id, way: 'line', read: 'whole', firm: 420, late: 180, ago: 600 });
  await done;
  const story = r.story();
  for (const { msg, data } of story) t.diagnostic(`${msg} ${JSON.stringify(data)}`);

  assert.ok(story.every(({ data }) => data.job === id.slice(0, 8)), 'every line carries the job');
  assert.deepEqual(story.slice(0, 2).map(({ msg }) => msg), ['moonwalk start', 'moonwalk heard']);
  assert.deepEqual(story[0]!.data, { job: id.slice(0, 8), on: 'phone', who: 'person', ran: 'pc', device: 'studio-server' });
  const heard = story[1]!.data;
  assert.deepEqual([heard.way, heard.read, heard.firm, heard.late], ['line', 'whole', 420, 180]);
  assert.ok((heard.start as number) >= 500, 'from the end of their speech to the start of the job');
  const quick = story.filter(({ msg }) => msg === 'moonwalk quick press').map(({ data }) => data);
  assert.deepEqual(quick.filter(({ went }) => went).map(({ model }) => model), ['gpt-6-luna', 'gpt-6-luna']);
  const steps = story.filter(({ msg }) => msg === 'moonwalk step').map(({ data }) => data);
  assert.deepEqual(steps.map(({ step }) => step), steps.map((_, i) => i + 1));
  assert.ok(steps.every(({ thinking, whole }) => typeof thinking === 'number' && typeof whole === 'number'));
  const [help] = steps.filter((step) => step.help);
  assert.deepEqual([steps[0]!.model, help!.model, help!.help], ['claude-haiku-5-5', 'claude-sonnet-5-6', 'nothing_changed'], 'who took over, and why');

  const end = story.at(-1)!;
  assert.deepEqual([end.msg, end.data.end, end.data.why, end.data.steps], ['moonwalk end', 'stopped', 'gave_up', steps.length]);
  assert.equal((end.data.presses as Record<string, number>)['gpt-6-luna'], 2);
  const { firstPress, fromSpeech, ms } = end.data as Record<string, number>;
  assert.ok(firstPress! >= 0 && fromSpeech! >= firstPress! + 500 && ms! >= firstPress!, 'what they felt: from their last word to the first press');

  for (const word of ['Anna', 'dumpling', 'Knoedel', '4711', 'PIN', 'Lunch', 'Send', 'go off', 'com.mail']) assert.ok(!r.log().includes(word), `"${word}" is in the log`);
  const [kept] = r.words();
  assert.equal(kept!.job, id.slice(0, 8), 'the words lie apart and are found by the job');
  assert.deepEqual(kept!.words, ['Write Anna that the dumplings are ready, my PIN •••.']);
});

test('what did not go stands on its step with the reason, and counts as no press', async (t) => {
  const r = await rig({ worker: ['999', 'Let me see.', 'u "Mail"', '= "Yes." "Lunch at noon?"'] });
  await r.start('Read the mail from Anna');
  const story = r.story();
  for (const { msg, data } of story) t.diagnostic(`${msg} ${JSON.stringify(data)}`);
  const [first, second, ...more] = story.filter(({ msg }) => msg === 'moonwalk step').map(({ data }) => data);
  assert.deepEqual([first!.refused, second!.refused], [['gone'], ['no_command']]);
  assert.ok(more.every((step) => step.refused === undefined), 'only where it happened');
  const { end, refused, presses } = story.at(-1)!.data;
  assert.deepEqual([end, refused, presses], ['answer', 1, { 'claude-sonnet-5-6': 1 }], 'the smarter one took over and pressed');
});

test('later words, an answer to its question and a good end', async () => {
  const r = await rig({ worker: ['u "Mail"', '? "Which code opens it?"', '= "Anna asks about lunch." "Lunch at noon?"'] });
  const done = r.start('Read the mail from Anna');
  const { id } = r.live.mine()!;
  r.live.heard({ id, way: 'typed' });
  while (!r.live.mine()?.ask) await new Promise((next) => setTimeout(next, 2));
  assert.equal(r.live.say(id, 'swordfish'), true);
  r.live.heard({ id, way: 'pieces', read: 'whole', firm: 900, ago: 950 });
  await done;
  const story = r.story();
  assert.deepEqual(story.filter(({ msg }) => msg === 'moonwalk heard').map(({ data: { job, ...how } }) => how), [{ way: 'typed', start: undefined }, { way: 'pieces', read: 'whole', firm: 900, more: true }].map((one) => JSON.parse(JSON.stringify(one))));
  const { end, why, fromSpeech } = story.at(-1)!.data;
  assert.deepEqual([end, why, fromSpeech], ['answer', 'done', undefined], 'typed words have no end of speech');
  assert.deepEqual(r.words()[0]!.words, ['Read the mail from Anna', '(an answer to its question)'], 'an answer may be a code');
  assert.doesNotMatch(r.log(), /swordfish|Anna|lunch/i);
});

test('the person\'s stop, a phone that is gone: each has its own reason', async () => {
  const stopped = await rig({ worker: [() => { stopped.live.stop(); return 'u "Mail"'; }] });
  await stopped.start();
  assert.deepEqual([stopped.story().at(-1)!.data.end, stopped.story().at(-1)!.data.why], ['stopped', 'person_stopped']);
  const silent = await rig({ worker: ['u "Mail"'] });
  Object.assign(silent.phone, { read() { throw new Error('Anna took the phone away'); } });
  await silent.start();
  const { end, why } = silent.story().at(-1)!.data;
  assert.deepEqual([end, why], ['failed', 'error']);
  assert.match(silent.log(), /ended early","data":\{"job":"\w{8}","code":"error","at":"[\w.-]+:\d+"/, 'a developer finds the place');
  assert.doesNotMatch(silent.log(), /Anna/, 'the error\'s own sentence stays out');
});

test('the first line says which machine did the work: the phone by itself or a PC, and its name', async () => {
  const inPhone = { id: S23.id, name: 'Galaxy S23 Linux', caps: { onPhone: 'arm64' } };
  for (const [options, ran, device] of [
    [{}, 'pc', 'studio-server'],
    [{ self: inPhone, noScreen: true }, 'phone', 'Galaxy S23 Linux'],
    [{ self: { ...inPhone, caps: {} }, noScreen: true }, 'phone', 'Galaxy S23 Linux'], // before it learned so itself: the app is right beside it
  ] as const) {
    const r = await rig({ worker: ['u "Mail"', '= "Yes." "Lunch at noon?"'], ...options });
    await r.start();
    const [first] = r.story();
    assert.deepEqual([first!.msg, first!.data.on, first!.data.ran, first!.data.device], ['moonwalk start', 'phone', ran, device]);
  }
});

test('a start that is refused leaves a line too, without the words', async () => {
  const r = await rig({ worker: ['x "end"'] });
  const { phones } = r.services;
  Object.assign(phones!, { useOf: () => 'off' });
  assert.throws(() => r.start(), /Phone use is off/);
  const [only, ...more] = r.story();
  assert.deepEqual([only!.msg, only!.data.on, only!.data.ran, only!.data.code, more.length], ['moonwalk not started', 'phone', 'pc', 'unavailable', 0]);
  assert.match(String(only!.data.at), /^moon-person\.ts:\d+$/, 'which check it was');
  assert.doesNotMatch(r.log(), /Anna|4711/);
});

const PAGE_SAYS = readFileSync(path.join(import.meta.dirname, '../../../src/shared/model/moon-look.ts'), 'utf8');

test('whatever a phone, a PC or a page can refuse has its own code', () => {
  const hands = readFileSync(path.join(import.meta.dirname, '../../../src/runtime/phone/moon-run.ts'), 'utf8');
  const own = new Map([...`${hands}\n${PAGE_SAYS}`.matchAll(/^(?:export )?const ([A-Z_]+) = '((?:\\'|[^'])+)';/gm)].map(([, name, text]) => [name!, text!]));
  const said = [hands, /function whyNot[\s\S]*?\n}/.exec(PAGE_SAYS)![0]].flatMap((source) => [...source.matchAll(/return (?:'((?:\\'|[^'])* (?:\\'|[^'])*)'|`([^`]* [^`]*)`)/g)]
    .map(([, plain, filled]) => (plain ?? filled!).replaceAll('\\\'', '\'').replace(/\$\{(\w+)[^}]*\}/g, (_, name: string) => own.get(name) ?? '7')));
  for (const name of ['CHANGED', 'NO_MORE', 'NOT_HERE']) said.push(own.get(name)!.replaceAll('\\\'', '\''));
  assert.ok(said.length > 20, `${said.length} found`);
  assert.deepEqual(said.filter((one) => whyCode(one) === 'other'), []);
  assert.equal(whyCode('the phone is locked, only the person can open it: stop with x'), 'locked');
});

test('every reason with a code is still said somewhere in these words', () => {
  const root = path.join(import.meta.dirname, '../../../src/runtime');
  const said = ['moonwalk', 'phone', 'computer', 'browser'].flatMap((dir) => readdirSync(path.join(root, dir)).filter((name) => name.endsWith('.ts') && name !== 'job-why.ts').map((name) => readFileSync(path.join(root, dir, name), 'utf8'))).concat(PAGE_SAYS, readFileSync(path.join(root, '../shared/model/moon-draw.ts'), 'utf8')).join('\n').replaceAll('\\\'', '\'');
  for (const [code, sentence] of WHY_CODES) {
    for (const one of sentence.source.replace(/\(\?:([^)]*)\)/g, (_, inner: string) => `(?:${inner.replaceAll('|', '\0')})`).split('|')) {
      assert.match(said, new RegExp(one.replaceAll('\0', '|').replace('^', '')), `${code}: ${one}`);
    }
  }
  assert.equal(whyCode('"Delete: it wanted to stop" lies over it'), 'covered', 'a quote of the screen decides nothing');
  assert.equal(whyCode('it wanted to stop: the screen changed: look again'), 'wanted_to_stop');
  assert.equal(whyCode('something new'), 'other');
});

test('numbers and passwords they said are blacked out in the kept words too', () => {
  assert.equal(blackedOut('Log in with password hunter2 please. Then read it'), 'Log in with password •••. Then read it');
  assert.equal(blackedOut('Type 4 7 1 1 and call +43 660 1234567 at 8'), 'Type ••• and call +••• at 8');
});
