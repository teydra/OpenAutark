// What the person says to one Moonwalk session: the job starts on their first words, the next go into it, and nothing is lost between two jobs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { moonEar, type MoonHow } from '../../../src/main/moon-ear.ts';
import { moonLine, type LineStep, type LineTold } from '../../../src/main/moon-line.ts';
import { moonTalk, type MoonTurn } from '../../../src/main/moon-talk.ts';
import type { MoonwalkHeard, MoonwalkJob, MoonwalkState } from '../../../src/shared/model/moonwalk.ts';

const tick = () => new Promise<void>((done) => setImmediate(done));

function session() {
  const calls: string[] = [], ended: Array<[MoonTurn, boolean]> = [], waits: Array<() => void> = [], told: MoonwalkHeard[] = [];
  const own = { now: 1, at: 0, over: 0, jobs: [] as MoonwalkJob[], refuse: 0, error: Object.assign(new Error('Busy.'), { code: 'conflict' }) as Error };
  const state = (): MoonwalkState => ({ at: ++own.at, jobs: structuredClone(own.jobs) });
  const refused = () => { if (own.refuse > 0) { own.refuse--; throw own.error; } };
  const talk = moonTalk({
    async start(job) { calls.push('start ' + job); await tick(); refused(); own.jobs = [{ id: 'j' + calls.length, job, step: 'Reading', startedAt: 1 } as unknown as MoonwalkJob]; return state(); },
    async say(id, words) { calls.push('say ' + words); await tick(); refused(); return state(); },
    async stop(id) { calls.push('stop'); own.jobs = own.jobs.map((job) => ({ ...job, end: { kind: 'stopped', text: 'Stopped.' } }) as MoonwalkJob); return state(); },
    changed() {}, ended: (turn, mine) => ended.push([turn, mine]), over: () => { own.over++; }, later: (then) => waits.push(then), now: () => own.now, heard: (one) => told.push(one),
  });
  const end = (text: string) => { own.jobs = own.jobs.map((job) => ({ ...job, end: { kind: 'answer', text } }) as MoonwalkJob); talk.state(state()); };
  const settle = async () => { for (let i = 0; i < 12; i++) { await tick(); waits.splice(0).forEach((then) => then()); } };
  return { talk, calls, ended, own, end, settle, told };
}

test('first words start the job, later ones go into it, and the next job knows the earlier order', async () => {
  const { talk, calls, ended, end, settle } = session();
  talk.words('Find my open orders');
  talk.words('from this month');
  assert.equal(talk.view().order, 'Find my open orders from this month', 'both stand there before the job has an id');
  await settle();
  assert.deepEqual(calls, ['start Find my open orders', 'say from this month']);
  end('Three.');
  assert.deepEqual([ended[0]![0].order, ended[0]![1]], ['Find my open orders from this month', true]);
  assert.equal(talk.view().order, '');
  talk.words('Cancel the first');
  await settle();
  assert.match(calls.at(-1)!, /^start Cancel the first\n[^]*Find my open orders from this month$/);
});

test('words into a job that just ended begin the next one, and words that never get through come back', async () => {
  const { talk, calls, own, end, settle } = session();
  talk.words('Open the shop');
  await settle();
  own.refuse = 1;
  talk.words('and sort by price');
  end('Open.');
  await settle();
  assert.match(calls.at(-1)!, /^start [^]*and sort by price$/);
  end('Sorted.');
  own.refuse = 99;
  talk.words('Buy it');
  await settle();
  assert.deepEqual([talk.view().problem, talk.view().back?.words, talk.view().order], ['Busy.', 'Buy it', '']);
});

test('the log hears once for which job words came and how, also after they had to wait', async () => {
  const { talk, calls, own, settle, told } = session();
  own.now = 10_000;
  own.refuse = 1;
  talk.words('Open the shop', { way: 'line', read: 'whole', firm: 400 });
  own.now += 500;
  await settle();
  const id = own.jobs[0]!.id;
  assert.deepEqual([calls.length, told], [2, [{ id, way: 'line', read: 'whole', firm: 400, ago: 900 }]], 'the time counts from the end of their speech');
  talk.words('and sort by price', { way: 'typed' });
  await settle();
  assert.deepEqual(told[1], { id, way: 'typed', ago: 0 });
  talk.words('Stop.', { way: 'pieces' });
  await settle();
  assert.equal(told.length, 2);
});

test('"stop" alone ends the job, also one that has no id yet, and with nothing running the session', async () => {
  const { talk, calls, own, settle } = session();
  talk.words('Open the shop');
  talk.words('Stop.');
  await settle();
  assert.deepEqual(calls, ['start Open the shop', 'stop']);
  assert.equal(own.over, 0);
  talk.words('stop it');
  assert.equal(own.over, 1);
});

test('the ear reads a sentence while it is spoken, ends it at a pause, and cuts one without a pause', async () => {
  const live: string[] = [], parts: string[] = [], takes: number[] = [], hows: MoonHow[] = [];
  const ear = moonEar({ async hear(samples, before, now) { if (!now) takes.push(samples.length); return now ? 'so far' : 'words'; }, live: (words) => live.push(words), part: (words, how) => { parts.push(words); hows.push(how); }, unheard: () => assert.fail('heard') });
  const speak = async (ms: number, loud = 0.2) => { for (let at = 0; at < ms; at += 32) { ear.sound(Float32Array.from({ length: 512 }, (_, i) => Math.sin(i / 5) * loud)); await tick(); } };
  await speak(2000, 0.0005);
  assert.deepEqual([live, parts, ear.speaking()], [[], [], false], 'a quiet room is nobody');
  await speak(2500);
  assert.ok(live.length >= 2 && ear.speaking() && !parts.length, 'words while they still speak');
  await speak(1000, 0.0005);
  assert.equal(parts.length, 1);
  assert.equal(ear.speaking(), false);
  await speak(13_000);
  assert.ok(parts.length >= 3, 'a minute without a breath still arrives');
  assert.ok(hows.every(({ way, read, firm }) => way === 'pieces' && read === 'whole' && firm! >= 0), 'without the line');
  assert.ok(takes.every((length) => length <= 6100 * 16));
  assert.ok(parts.slice(1).every((words) => words === 'words'), 'cut in the middle, a part is not what was read past its end');
});

test('on the live line words come one by one, count when the whole sentence gets no answer, and without the line it is read again', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1_000_000 });
  const live: string[] = [], parts: string[] = [], steps: LineStep[] = [], hows: MoonHow[] = [];
  let told: LineTold = { state: 'up', items: [] }, reads = 0, whole = async () => 'Send it tomorrow.';
  const line = moonLine({ async ask(step) { steps.push(step); const now = told; told = { ...now, items: [] }; return now; }, heard: (n, words) => ear.heard(n, words), lost: () => ear.lost() });
  const ear = moonEar({ line, hear: () => { reads++; return whole(); }, live: (words) => live.push(words), part: (words, how) => { parts.push(words); hows.push(how); }, unheard: () => assert.fail('unheard') });
  const speak = async (ms: number, loud = 0.2) => { for (let at = 0; at < ms; at += 32) { t.mock.timers.tick(32); line.tick(); ear.sound(Float32Array.from({ length: 512 }, (_, i) => Math.sin(i / 5) * loud)); await tick(); } };
  line.want(true);
  await speak(1000, 0.0005);
  await speak(500);
  told = { state: 'up', items: [{ n: 0, words: 'Send' }] };
  await speak(300);
  told = { state: 'up', items: [{ n: 0, words: 'Send it' }] };
  await speak(300);
  assert.deepEqual([live, parts, reads], [['Send', 'Send it'], [], 0], 'it grows, and nothing counts yet');
  await speak(1000, 0.0005);
  assert.deepEqual(parts, ['Send it tomorrow.'], 'what counts is the whole sentence');
  assert.equal(steps.filter((step) => step.end).length, 1);

  whole = () => new Promise(() => {});
  await speak(500);
  told = { state: 'up', items: [{ n: 1, words: 'No, the other one' }] };
  await speak(300);
  await speak(4000, 0.0005);
  assert.equal(parts[1], 'No, the other one', 'an answer that never comes holds nothing up');
  assert.deepEqual(hows.map(({ way, read }) => [way, read]), [['line', 'whole'], ['line', 'line']]);
  assert.ok(hows[0]!.firm! < 1000 && hows[1]!.firm! > hows[0]!.firm! + 1000, `from the end of the speech: ${hows.map(({ firm }) => firm).join(', ')}`);

  whole = async () => 'read';
  told = { state: 'gone', items: [] };
  await speak(200, 0.0005);
  await speak(6000, 0.0005);
  await speak(2500);
  assert.equal(live.at(-1), 'read', 'without the line the sentence so far is read');
  await speak(1000, 0.0005);
  assert.equal(hows.at(-1)!.way, 'pieces', 'the older way stood in');
});

test('a finished command ends after a short pause, unless they speak on or the words are others', async () => {
  const parts: string[] = [], live: string[] = [];
  let ends = 0;
  const line = { up: () => true, sound: () => {}, end: () => { ends++; }, dead: () => assert.fail('dead') };
  const ear = moonEar({ line, hear: async () => 'read', live: (words) => live.push(words), part: (words) => parts.push(words), unheard: () => assert.fail('unheard') });
  const speak = async (ms: number, loud = 0.2) => { for (let at = 0; at < ms; at += 32) { ear.sound(Float32Array.from({ length: 512 }, (_, i) => Math.sin(i / 5) * loud)); await tick(); } };
  const quiet = (ms: number) => speak(ms, 0.0005);
  await speak(700);
  ear.heard(0, 'Click save');
  ear.over('Click save', 200);
  await quiet(300);
  assert.deepEqual([ends, parts.length], [1, 1], 'at the word, not after the long pause');

  await speak(700);
  ear.heard(1, 'Open the calendar');
  ear.over('Open the calendar', 200);
  await speak(400); // the next word is on its way
  await quiet(300);
  assert.equal(ends, 1, 'they spoke after its last word');
  ear.heard(1, 'Open the calendar tomorrow');
  await quiet(100);
  assert.equal(ends, 1, 'other words: what was said of the old ones is void');
  ear.over('Open the calendar', 200);
  await quiet(64);
  assert.equal(ends, 1, 'an answer that comes too late too');
  await quiet(300);
  assert.deepEqual([ends, parts.length], [2, 2], 'then the pause as before, and each word once');

  await speak(700);
  ear.heard(2, 'Click save');
  await quiet(400);
  assert.equal(ends, 2, 'nothing said of them: the pause as before');
  await quiet(300);
  assert.equal(ends, 3);
});

test('without the line a word about the end changes nothing', async () => {
  const parts: string[] = [], live: string[] = [];
  const ear = moonEar({ hear: async () => 'Click save', live: (words) => { live.push(words); ear.over(words, 200); }, part: (words) => parts.push(words), unheard: () => assert.fail('unheard') });
  const speak = async (ms: number, loud = 0.2) => { for (let at = 0; at < ms; at += 32) { ear.sound(Float32Array.from({ length: 512 }, (_, i) => Math.sin(i / 5) * loud)); await tick(); } };
  await speak(1500);
  await speak(500, 0.0005);
  assert.ok(live.length > 0 && parts.length === 0);
  await speak(200, 0.0005);
  assert.deepEqual(parts, ['Click save']);
});

test('a long sentence cut in the middle: its reading counts, and the line gets the rest again', async () => {
  const parts: string[] = [], ways: string[] = [], takes: number[] = [], sent = [0];
  const line = { up: () => true, sound: (samples: Float32Array) => { sent[sent.length - 1]! += samples.length; }, end: () => { sent.push(0); }, dead: () => assert.fail('dead') };
  const ear = moonEar({ line, async hear(samples, before, now) { if (!now) takes.push(samples.length); await tick(); return now ? new Promise<string>(() => {}) : 'up to the cut'; }, live: () => {}, part: (words, how) => { parts.push(words); ways.push(how.way); }, unheard: () => assert.fail('unheard'), wait: async () => {} });
  let fed = 0;
  const speak = async (ms: number, loud = 0.2) => { for (let at = 0; at < ms; at += 32) { fed += 512; ear.sound(Float32Array.from({ length: 512 }, (_, i) => Math.sin(i / 5) * loud)); await tick(); } };
  await speak(11_000);
  ear.heard(0, 'up to the cut and past it');
  await speak(2000);
  assert.equal(sent.length, 2);
  assert.equal(sent[1], fed - takes[0]!, 'from the cut on, nothing twice and nothing missing');
  ear.heard(1, 'and the rest');
  await speak(1000, 0.0005);
  assert.deepEqual(parts, ['up to the cut', 'and the rest']);
  assert.deepEqual(ways, ['line', 'line'], 'the log must not look as if the line had failed');
});
