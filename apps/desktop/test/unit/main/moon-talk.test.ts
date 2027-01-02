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
  const own = { now: 1, at: 0, over: 0, asks: 0, jobs: [] as MoonwalkJob[], refuse: 0, error: Object.assign(new Error('Busy.'), { code: 'conflict' }) as Error };
  const state = (): MoonwalkState => ({ at: ++own.at, jobs: structuredClone(own.jobs) });
  const refused = () => { if (own.refuse > 0) { own.refuse--; throw own.error; } };
  const talk = moonTalk({
    async start(job) { calls.push('start ' + job); await tick(); refused(); own.jobs = [{ id: 'j' + calls.length, job, step: 'Reading', startedAt: 1 } as unknown as MoonwalkJob]; return state(); },
    async say(id, words) { calls.push('say ' + words); await tick(); refused(); return state(); },
    async stop(id) { calls.push('stop'); own.jobs = own.jobs.map((job) => ({ ...job, end: { kind: 'stopped', text: 'Stopped.' } }) as MoonwalkJob); return state(); },
    asks: () => { own.asks++; }, changed() {}, ended: (turn, mine) => ended.push([turn, mine]), over: () => { own.over++; }, later: (then) => waits.push(then), now: () => own.now, heard: (one) => told.push(one),
  });
  const end = (text: string) => { own.jobs = own.jobs.map((job) => ({ ...job, end: { kind: 'answer', text } }) as MoonwalkJob); talk.state(state()); };
  const ask = (text?: string) => { own.jobs = own.jobs.map(({ ask: _, ...job }) => ({ ...job, ...(text ? { ask: { text } } : {}) }) as MoonwalkJob); talk.state(state()); };
  const settle = async () => { for (let i = 0; i < 12; i++) { await tick(); waits.splice(0).forEach((then) => then()); } };
  return { talk, calls, ended, own, end, ask, settle, told };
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
  talk.words('Open the shop', { way: 'line', read: 'line', firm: 400, late: 180 });
  own.now += 500;
  await settle();
  const id = own.jobs[0]!.id;
  assert.deepEqual([calls.length, told], [2, [{ id, way: 'line', read: 'line', firm: 400, late: 180, ago: 900 }]], 'the time counts from the end of their speech');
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

test('a question of this session\'s job is told once, the next one again, and another\'s job never', async () => {
  const { talk, own, ask, settle } = session();
  talk.words('Order a lamp');
  await settle();
  ask('The white one?');
  ask('The white one?');
  assert.equal(own.asks, 1);
  ask();
  ask('The white one?');
  assert.equal(own.asks, 2);
  own.jobs = [{ id: 'other', job: 'Read the page', step: 'Reading', startedAt: 1 } as unknown as MoonwalkJob];
  ask('Which page?');
  assert.equal(own.asks, 2);
});

/** Sound that knows its words: each word is half a second of voice with its number in one sample, so a reading gives exactly the words whose sound it got. */
function speech(names: string[] = []) {
  const name = (n: number) => names[n - 1] ?? 'w' + n;
  let said = 0, ear!: ReturnType<typeof moonEar>, each = () => {};
  const feed = async (ms: number, loud: number, mark = 0) => {
    for (let at = 0; at < ms; at += 32) {
      const block = Float32Array.from({ length: 512 }, (_, i) => Math.sin(i / 5) * loud);
      if (mark && at === 256) block[0] = 0.5 + mark / 1000;
      each(); ear.sound(block); await tick();
    }
  };
  return {
    on: (one: typeof ear, before = () => {}) => { ear = one; each = before; },
    words: async (count: number) => { for (let i = 0; i < count; i++) await feed(500, 0.2, ++said); },
    quiet: (ms: number) => feed(ms, 0.0005),
    read: (samples: Float32Array) => [...samples].filter((one) => one > 0.45).map((one) => name(Math.round((one - 0.5) * 1000))).join(' '),
  };
}
const numbers = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => 'w' + (from + i)).join(' ');

test('without the line each reading has the sound before it in front, and every word counts once', async () => {
  const live: string[] = [], parts: string[] = [], takes: number[] = [], hows: MoonHow[] = [], say = speech();
  const ear = moonEar({ async hear(samples) { takes.push(samples.length); return say.read(samples); }, live: (words) => live.push(words), part: (words, how) => { parts.push(words); hows.push(how); }, unheard: () => assert.fail('heard') });
  say.on(ear);
  await say.quiet(2000);
  assert.deepEqual([live, parts, ear.speaking()], [[], [], false], 'a quiet room is nobody');
  await say.words(5);
  assert.ok(live.length >= 2 && ear.speaking() && !parts.length, 'words while they still speak');
  await say.quiet(1000);
  assert.deepEqual([parts, ear.speaking()], [['w1 w2 w3 w4 w5'], false]);
  await say.words(26);
  await say.quiet(1000);
  assert.ok(parts.length >= 3, 'thirteen seconds without a breath still arrive bit by bit');
  assert.equal(parts.join(' '), numbers(1, 31));
  assert.ok(takes.every((length) => length <= 8100 * 16) && takes.some((length) => length > 7000 * 16), 'up to eight seconds, the part itself included');
  assert.ok(hows.every(({ way, read, firm }) => way === 'pieces' && read === 'whole' && firm! >= 0));
});

test('without the line the same command counts again, and a word the reading spells differently does not', async () => {
  const parts: string[] = [], say = speech(['next', 'next', 'open', 'the', 'settings', 'please']);
  let spell = (words: string) => words;
  const ear = moonEar({ hear: async (samples) => spell(say.read(samples)), live: () => {}, part: (words) => parts.push(words), unheard: () => assert.fail('heard') });
  say.on(ear);
  await say.quiet(600);
  await say.words(1); await say.quiet(4000);
  await say.words(1); await say.quiet(4000);
  await say.words(3); await say.quiet(700);
  spell = (words) => words.replace('settings', 'Setting,');
  await say.words(1); await say.quiet(1000);
  assert.deepEqual(parts, ['next', 'next', 'open the settings', 'please']);
});

test('the line hears without a break, and only its text is cut', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1_000_000 });
  const live: string[] = [], parts: string[] = [], steps: LineStep[] = [], hows: MoonHow[] = [], say = speech();
  let told: LineTold = { state: 'up', items: [] }, reads = 0;
  const line = moonLine({ async ask(step) { steps.push(step); const now = told; told = { ...now, items: [] }; return now; }, heard: (n, words) => ear.heard(n, words), lost: () => ear.lost() });
  const ear = moonEar({ line, hear: async () => { reads++; return 'read'; }, live: (words) => live.push(words), part: (words, how) => { parts.push(words); hows.push(how); }, unheard: () => assert.fail('unheard') });
  say.on(ear, () => { t.mock.timers.tick(32); line.tick(); });
  const hear = (n: number, words: string) => { told = { state: 'up', items: [{ n, words }] }; };
  const ends = () => steps.filter((step) => step.end).length;
  line.want(true);
  await say.quiet(1000);
  await say.words(1);
  hear(0, 'Send');
  await say.words(1);
  hear(0, 'Send it');
  await say.words(1);
  assert.deepEqual([live, parts], [['Send', 'Send it'], []], 'it grows, and nothing counts yet');
  await say.quiet(100);
  hear(0, 'Send it now.');
  await say.quiet(900);
  assert.deepEqual([parts, reads, ends()], [['Send it now.'], 0, 0], 'its words count, nothing is read, and the line hears on');
  await say.words(1);
  hear(0, 'Send it now. Then close');
  await say.words(1);
  hear(0, 'Send it now. Then close it');
  await say.quiet(1000);
  assert.deepEqual(parts.slice(1), ['Then close it'], 'only what is new');
  await say.words(1);
  hear(0, 'Send it now. Then close it stop');
  await say.quiet(1000);
  assert.equal(parts[2], 'stop', 'one word alone stands alone');
  assert.ok(hows.every(({ way, read, firm }) => way === 'line' && read === 'line' && firm! < 1100), JSON.stringify(hows));
  assert.equal(ends(), 0);
  await say.quiet(9000);
  assert.equal(ends(), 1, 'a long silence ends the piece');
  await say.words(2);
  hear(1, 'A new one');
  await say.quiet(1000);
  assert.deepEqual([parts[3], reads], ['A new one', 0]);

  told = { state: 'gone', items: [] };
  await say.quiet(6000);
  await say.words(5);
  await say.quiet(1000);
  assert.deepEqual([parts[4], hows.at(-1)!.way], ['read', 'pieces'], 'without the line the sound is read');
});

test('a line closed after the microphone leaves no old words for the next one', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1_000_000 });
  const parts: string[] = [], steps: LineStep[] = [], say = speech();
  let told: LineTold = { state: 'up', items: [] }, reads = 0;
  const line = moonLine({ async ask(step) { steps.push(step); const now = told; told = { ...now, items: [] }; return now; }, heard: (n, words) => ear.heard(n, words), lost: () => ear.lost() });
  const ear = moonEar({ line, hear: async () => { reads++; return 'read'; }, live: () => {}, part: (words) => parts.push(words), unheard: () => assert.fail('unheard') });
  say.on(ear, () => { t.mock.timers.tick(32); line.tick(); });
  const hear = (n: number, words: string) => { told = { state: 'up', items: [{ n, words }] }; };
  line.want(true);
  await say.quiet(1000);
  await say.words(2);
  hear(0, 'Open paint');
  await say.quiet(1000);
  assert.deepEqual([parts, reads], [['Open paint'], 0]);
  line.want(false);
  for (let i = 0; i < 70; i++) { t.mock.timers.tick(100); line.tick(); await tick(); } // the microphone is off: no sound at all
  assert.ok(steps.some((step) => step.close), 'the line closes after the microphone');
  line.want(true);
  await say.quiet(1000);
  const said = ['Open', 'Open paint', 'Open paint and', 'Open paint and draw', 'Open paint and draw a circle'];
  for (const words of said) { await say.words(1); hear(0, words); }
  await say.quiet(1000);
  assert.deepEqual([parts.slice(1), reads], [['Open paint and draw a circle'], 0], 'the new line starts from nothing');
});

/** An ear on a line that is always there; the test says what the line hears. */
function onLine(lags: number[] = []) {
  const own = { parts: [] as string[], hows: [] as MoonHow[], ends: 0, dead: 0, reads: 0, sent: 0, say: speech() };
  const line = { up: () => true, sound: (samples: Float32Array) => { own.sent += samples.length; }, end: () => { own.ends++; }, dead: () => { own.dead++; } };
  const ear = moonEar({ line, lags, hear: async (samples) => { own.reads++; return own.say.read(samples); }, live: () => {}, part: (words, how) => { own.parts.push(words); own.hows.push(how); }, unheard: () => assert.fail('unheard') });
  own.say.on(ear);
  return { own, ear, say: own.say, parts: own.parts };
}

test('a last word that comes 500 ms late stays in its order', async () => {
  const { ear, parts, say } = onLine();
  await say.words(4);
  ear.heard(0, 'Delete the first two');
  await say.quiet(500);
  assert.deepEqual(parts, [], 'its last word is still on its way');
  ear.heard(0, 'Delete the first two files');
  await say.quiet(800);
  assert.deepEqual(parts, ['Delete the first two files'], 'one order, whole');
});

/** Orders of three words, the last of each reaching the ear so many ms after their voice; gives back for each how long they were silent before it stood. */
function orders(lags: number[] = []) {
  const { own, ear, say, parts } = onLine(lags);
  let line = '', n = 0;
  const order = async (late: number): Promise<number> => {
    const from = parts.length, last = line + ` a${++n} b${n} c${n}.`;
    await say.words(2);
    ear.heard(0, line + ` a${n} b${n}`);
    await say.words(1);
    let stood = 0;
    for (let ms = 0; ms < 2400; ms += 32) {
      if (ms >= late && line !== last) ear.heard(0, line = last);
      await say.quiet(32);
      if (parts.length > from && !stood) stood = ms + 32;
    }
    return stood;
  };
  return { order, parts, hows: own.hows, whole: () => Array.from({ length: n }, (_, i) => `a${i + 1} b${i + 1} c${i + 1}.`) };
}
const near = (ms: number, wanted: number) => assert.ok(ms >= wanted && ms < wanted + 64, `${ms} ms, not ${wanted}`);

test('the ear waits as long as the last words lately took: more as they come later, and no order splits', async () => {
  const { order, parts, hows, whole } = orders();
  near(await order(480), 750);
  const lates = [480, 600, 700, 800, 900, 900, 900, 900];
  for (const late of lates.slice(1, -1)) await order(late);
  near(await order(900), 1150);
  assert.deepEqual(parts, whole());
  assert.ok(hows.every((how, i) => Math.abs(how.late! - lates[i]!) < 64), 'the log gets the ms of each');
});

test('a line that jumps to 900 ms splits two orders at most', async () => {
  const { order, parts } = orders();
  for (let n = 0; n < 6; n++) await order(900);
  assert.deepEqual([parts.length <= 8, parts.slice(-4)], [true, ['a3 b3 c3.', 'a4 b4 c4.', 'a5 b5 c5.', 'a6 b6 c6.']]);
});

test('a quick line shortens the wait to 600 ms and no further; one outlier changes nothing', async () => {
  const { order, parts, whole } = orders();
  for (let n = 0; n < 8; n++) await order(200);
  near(await order(200), 600);
  const before = parts.length;
  await order(1500);
  assert.equal(parts.slice(before).join(' '), 'a10 b10 c10.', 'its late word comes after it');
  near(await order(200), 600);
  assert.deepEqual(parts.slice(-1), whole().slice(-1));
  near(await orders(Array(8).fill(0)).order(0), 600);
});

test('the wait never passes 1250 ms, and the next ear goes on from what the last one learned', async () => {
  const lags: number[] = [], bad = orders(lags);
  for (let n = 0; n < 3; n++) await bad.order(1700);
  near(await bad.order(0), 1250);
  near(await orders(lags).order(0), 1250);
  assert.equal(lags.length, 8);
});

test('a full stop set later makes no word late', async () => {
  const { ear, say, own } = onLine();
  await say.words(2);
  ear.heard(0, 'Click save');
  await say.quiet(500);
  ear.heard(0, 'Click save.');
  await say.quiet(500);
  assert.deepEqual([own.parts, own.hows[0]!.late], [['Click save.'], 0]);
});

test('late, changed and half words of the line each count once', async () => {
  const { ear, parts, say } = onLine();
  await say.words(3);
  ear.heard(0, 'Open the cal');
  await say.quiet(800);
  assert.deepEqual(parts, ['Open the cal']);
  ear.heard(0, 'Open the calendar.');
  await say.quiet(320);
  assert.deepEqual(parts.slice(1), ['calendar.'], 'half a word comes again whole');
  await say.words(2);
  ear.heard(0, 'Opens the calendar and close');
  ear.heard(0, 'Opens the calendar, close it');
  await say.quiet(800);
  assert.deepEqual(parts.slice(2), ['close it'], 'a line that changes its older words repeats nothing');
  await say.quiet(3000);
  ear.heard(0, 'Opens the calendar, close it Thank you.');
  await say.quiet(700);
  assert.equal(parts.length, 3, 'words out of a long silence were never said');
  await say.words(2);
  ear.heard(0, 'Opens the calendar, close it Thank you. 打开设置');
  await say.quiet(800);
  await say.words(2);
  ear.heard(0, 'Opens the calendar, close it Thank you. 打开设置然后关闭');
  await say.quiet(800);
  assert.deepEqual(parts.slice(3), ['打开设置', '然后关闭'], 'also where no space parts the words');
});

test('without one pause the text is cut, the sound never', async () => {
  const { ear, parts, say, own } = onLine();
  for (let n = 1; n <= 30; n++) { await say.words(1); ear.heard(0, numbers(1, n)); }
  await say.quiet(1000);
  assert.ok(parts.length >= 2, 'it arrives bit by bit');
  assert.equal(parts.join(' '), numbers(1, 30));
  assert.deepEqual([own.reads, own.ends], [0, 0]);
  assert.equal(own.sent, (30 * 16 + 32) * 512, 'the line got it all, once');
});

test('a line that gives no words, or stops in the middle, is read instead, and a silent one is dialled again', async () => {
  const { ear, parts, say, own } = onLine();
  await say.words(3);
  ear.heard(0, 'w1 w2 w3');
  await say.quiet(800);
  await say.words(1);
  ear.heard(0, 'w1 w2 w3 w4');
  await say.words(5);
  await say.quiet(1700);
  assert.deepEqual(parts, ['w1 w2 w3', numbers(4, 9)], 'read with what the line had missed');
  assert.deepEqual([own.ends, own.hows[1]!.read], [1, 'whole']);
  for (let i = 0; i < 2; i++) { await say.words(2); await say.quiet(1700); }
  assert.equal(parts.slice(2).join(' '), numbers(10, 13));
  assert.equal(own.dead, 1);
});

test('a line that is lost takes no word with it', async () => {
  const { ear, parts, say } = onLine();
  await say.words(2);
  ear.heard(0, 'w1');
  ear.lost();
  await say.quiet(1700);
  assert.deepEqual(parts, ['w1 w2'], 'the sound is still there to be read');
  await say.words(2);
  ear.heard(1, 'w3');
  await say.quiet(800);
  ear.heard(1, 'w3 w4');
  assert.ok(ear.speaking(), 'a late word is still on its way out');
  ear.lost();
  await tick();
  assert.deepEqual([parts.slice(1), ear.speaking()], [['w3', 'w4'], false]);
});

test('without the line a pause of 600 ms ends the order, and none is late', async () => {
  const parts: string[] = [], hows: MoonHow[] = [], say = speech();
  const ear = moonEar({ hear: async () => 'Click save', live: () => {}, part: (words, how) => { parts.push(words); hows.push(how); }, unheard: () => assert.fail('unheard') });
  say.on(ear);
  await say.words(3);
  await say.quiet(500);
  assert.equal(parts.length, 0);
  await say.quiet(200);
  assert.deepEqual([parts, hows[0]!.late], [['Click save'], undefined]);
});
