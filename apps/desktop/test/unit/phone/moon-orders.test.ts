// Moonwalk as a remote control by voice: short orders, one after another, in the same running job on a phone.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MoonTabPage } from '../../../src/runtime/browser/moon-page.ts';
import { moonwalk } from '../../../src/runtime/moonwalk/job.ts';
import type { MoonAsk, MoonFound, MoonNow, MoonQuestion } from '../../../src/runtime/moonwalk/types.ts';
import { MoonPhone } from '../../../src/runtime/phone/moon-run.ts';
import { phoneSide } from '../../../src/runtime/phone/moon-work.ts';
import { asDriver, driverOf } from './moon-rig.ts';
import { PretendPhone, type Row } from './pretend-phone.ts';

const LIST: Row[] = [
  { cls: 'FrameLayout' },
  { in: 0, cls: 'RecyclerView', scrollable: true, down: true, bounds: [0, 100, 1000, 1700] },
  { in: 1, cls: 'LinearLayout', clickable: true, bounds: [0, 100, 1000, 300] },
  { in: 2, cls: 'TextView', text: 'Anna', bounds: [0, 100, 500, 300] },
  { in: 1, cls: 'LinearLayout', clickable: true, bounds: [0, 300, 1000, 500] },
  { in: 4, cls: 'TextView', text: 'Ben', bounds: [0, 300, 500, 500] },
];
const chat = (name: string): Row[] => [
  { cls: 'FrameLayout' },
  { in: 0, cls: 'TextView', text: `Chat with ${name}`, bounds: [0, 0, 1000, 100] },
  { in: 0, cls: 'EditText', edit: true, hint: 'Message', bounds: [0, 1800, 800, 1900] },
];

/** A chat app: a tap opens a chat, back shows the list, scrolling moves it. */
function chats(): PretendPhone {
  const phone = new PretendPhone(LIST);
  let rolled = 0;
  phone.onAct = (act, node) => {
    if (act === 'tap' && node) {
      const name = phone.now.nodes[phone.now.nodes.indexOf(node) + 1]?.text;
      if (name) phone.show(chat(name), { window: 8 });
    }
    if (act === 'back') phone.show(LIST, { window: 7 });
    if (act === 'scroll') phone.show([...LIST, { in: 1, cls: 'TextView', text: `Row ${rolled += 1}`, bounds: [0, 500, 500, 700] }]);
  };
  return phone;
}

type Worker = string | (() => string | Promise<string>);
type Quick = (now: MoonNow) => Omit<MoonFound, 'model'> | null;

/** One job: `worker` answers in turn, `quick` is the quick press, `say` speaks into the running job. The worker thinks for a moment;
 *  went a quick press meanwhile, its answer (`late` holds those questions) comes too late and would end the job if anybody heard it. */
async function run(phone: PretendPhone, job: string, worker: readonly Worker[], quick: Quick = () => null, only?: { id: string; name: string }, thinks = 20) {
  const keys: string[] = [];
  const driver = { ...driverOf(phone), key: async (_serial: string | undefined, key: string) => { keys.push(key); phone.did.push(key); phone.show([{ cls: 'FrameLayout' }, { in: 0, cls: 'TextView', text: 'Clock', clickable: true, bounds: [0, 0, 300, 300] }], { pkg: 'com.launcher', title: 'Home', window: 9 }); } };
  const page = await new MoonTabPage(new MoonPhone(phoneSide({ phone: asDriver(driver), only, signal: new AbortController().signal })).run, { apps: true, now: () => 0 }).open();
  const questions: string[] = [];
  const roles: MoonQuestion['role'][] = [];
  const notes: Record<string, unknown>[] = [];
  const steps: string[] = [];
  const late: string[] = [];
  let k = 0;
  const ask: MoonAsk = async ({ role, messages, onLine }) => {
    const did = phone.did.length;
    await soon(thinks);
    if (phone.did.length > did) {
      late.push(String(messages.at(-1)?.content));
      onLine?.('x "too late"');
      return 'x "too late"';
    }
    roles.push(role);
    questions.push(String(messages.at(-1)?.content));
    const next = worker[k++] ?? 'x "script over"';
    const text = typeof next === 'string' ? next : await next();
    for (const line of text.split('\n')) onLine?.(line);
    return text;
  };
  let say: (words: string) => void = () => {};
  const orders: (string | undefined)[] = [];
  const running = moonwalk({
    job, page, ask, parts: true, onAsk: () => {}, log: (note) => { notes.push({ ...note }); }, onStep: (step) => { steps.push(step); },
    listen: (take) => { if (take) say = take; },
    quick: async (now) => {
      orders.push(now.last?.words);
      const found = quick(now);
      return found && { ...found, model: 'gpt-6-luna' };
    },
  });
  return { say: (words: string) => say(words), running, questions, roles, notes, steps, orders, keys, late };
}
const named = (now: MoonNow, name: string): number => Number(Object.keys(now.page.names).find((n) => now.page.names[Number(n)] === name));
const soon = (ms = 5): Promise<void> => new Promise((done) => { setTimeout(done, ms); });

test('the next order goes to the quick press first: back and another chat, without a word of the worker', async () => {
  const phone = chats();
  const job = await run(phone, 'Open Anna.', [() => { setTimeout(() => job.say('Go back.'), 5); return '...'; }, () => { setTimeout(() => job.say('Now Ben.'), 5); return '...'; }, '= "Ben is open." "Chat with Ben"'], (now) => {
    const words = now.last?.words ?? now.job;
    const since = now.did.slice(now.last?.did ?? 0);
    if (since.length) return null;
    if (words === 'Go back.') return { move: 'back' };
    return { n: named(now, words.includes('Anna') ? 'Anna' : 'Ben') };
  });
  const r = await job.running;
  assert.equal(r.end, 'answer', r.answer);
  assert.deepEqual(phone.did, ['tap LinearLayout', 'back', 'tap LinearLayout']);
  assert.match(job.late.at(-1)!, /THE PERSON ADDS TO THE JOB: Now Ben\./); // the words stand in its talk, once
  assert.match(job.questions.at(-1)!, /NOTHING OF YOUR LAST ANSWER RAN[^]*PRESSED MEANWHILE/);
});

test('the quick press went back or pressed: the worker does not do the same once more, unless it still wants to after a look', async () => {
  const quick: Quick = (now) => (now.did.slice(now.last?.did ?? 0).length ? null : now.last?.words === 'Go back.' ? { move: 'back' } : { n: named(now, 'Anna') });
  const start = (): string => { setTimeout(() => job.say('Go back.'), 5); return '...'; };
  let phone = chats();
  let job = await run(phone, 'Open Anna.', [start, 'b\n= "I went back."', '= "The list is there." "Anna"'], quick);
  assert.equal((await job.running).end, 'answer');
  assert.deepEqual(phone.did, ['tap LinearLayout', 'back']);
  assert.match(job.questions.at(-1)!, /NOT RUN, nor anything after it: b \(the program did just this already/);

  phone = chats();
  job = await run(phone, 'Open Anna.', [start, 'b', 'b', '= "The list is there." "Anna"'], quick);
  await job.running;
  assert.deepEqual(phone.did, ['tap LinearLayout', 'back', 'back']);

  phone = new PretendPhone([{ cls: 'FrameLayout' }, { in: 0, cls: 'Button', text: 'Wi-Fi', clickable: true, bounds: [0, 100, 500, 300] }, { in: 0, cls: 'TextView', text: 'Off', bounds: [0, 400, 500, 500] }]);
  phone.onAct = () => phone.show([{ cls: 'FrameLayout' }, { in: 0, cls: 'Button', text: 'Wi-Fi', clickable: true, bounds: [0, 100, 500, 300] }, { in: 0, cls: 'TextView', text: 'On', bounds: [0, 400, 500, 500] }]);
  job = await run(phone, 'Wi-Fi on.', [() => String(/\[(\d+) Wi-Fi/.exec(job.late[0]!)![1]), '= "Wi-Fi is on." "On"'], (now) => (now.did.length ? null : { n: named(now, 'Wi-Fi') }));
  assert.equal((await job.running).end, 'answer');
  assert.deepEqual(phone.did, ['tap Wi-Fi'], 'a second press would have switched it off again');
});

test('the worker is asked at the same moment: a sure quick press goes alone, an unsure one costs nothing', async () => {
  const sure = chats();
  const one = await run(sure, 'Open Anna.', ['= "Anna is open." "Chat with Anna"'], (now) => (now.did.length ? null : { n: named(now, 'Anna') }));
  assert.equal((await one.running).end, 'answer');
  assert.deepEqual(sure.did, ['tap LinearLayout'], 'one press for one screen');
  assert.equal(one.late.length, 1, 'the worker was asked about the first screen too');
  assert.match(one.questions[0]!, /NOTHING OF YOUR LAST ANSWER RAN[^]*PRESSED MEANWHILE/);

  const unsure = await run(chats(), 'Who wrote?', ['= "Anna and Ben." "Anna"'], () => null);
  assert.equal((await unsure.running).end, 'answer');
  assert.deepEqual([unsure.late.length, unsure.questions.length, unsure.orders.length], [0, 1, 1]);
});

test('words that come while an overtaken answer still runs out go to the quick press at once', async () => {
  const phone = chats();
  let slow = true;
  const job = await run(phone, 'Open Anna.', ['= "The list is back." "Anna"'], (now) => {
    const words = now.last?.words ?? now.job;
    if (now.did.slice(now.last?.did ?? 0).length) {
      if (slow) setTimeout(() => job.say('Go back.'), 5);
      slow = false;
      return null;
    }
    return words === 'Go back.' ? { move: 'back' } : { n: named(now, 'Anna') };
  }, undefined, 60);
  assert.equal((await job.running).end, 'answer');
  assert.deepEqual(phone.did, ['tap LinearLayout', 'back']);
  assert.equal(job.late.length, 1, 'the worker was not asked again before the second press');
  assert.match(job.questions[0]!, /THE PERSON ADDS TO THE JOB: Go back\./);
});

test('words that come while the worker answers: its later lines do not go, the quick press is asked at once, and the talk stays in order', async () => {
  const phone = chats();
  let finish: (text: string) => void = () => {};
  const job = await run(phone, 'Look who wrote.', [
    () => new Promise<string>((done) => { finish = done; setTimeout(() => job.say('Open Ben.'), 5); }),
    '= "Ben is open." "Chat with Ben"',
  ], (now) => {
    if (!now.job.endsWith('Open Ben.') || now.did.length) return null;
    setTimeout(() => finish(`${named(now, 'Anna')}`), 20);
    return { n: named(now, 'Ben') };
  });
  const r = await job.running;
  assert.equal(r.end, 'answer', r.answer);
  assert.deepEqual(phone.did, ['tap LinearLayout']);
  assert.match(phone.now.nodes[1]!.text!, /Ben/, 'the worker\'s press on Anna came too late');
  assert.equal(job.questions.length, 2);
  assert.match(job.questions[1]!, /THE PERSON ADDS TO THE JOB: Open Ben\./);
});

test('a sentence that broke off before anything was done is one order with its rest', async () => {
  const phone = chats();
  const seen: (string | undefined)[] = [];
  const job = await run(phone, 'Open the chat with', [() => { setTimeout(() => job.say('Ben.'), 5); return '...'; }, '= "Ben is open." "Chat with Ben"'], (now) => {
    seen.push(now.last?.words, now.job);
    return now.job.endsWith('Ben.') && !now.did.length ? { n: named(now, 'Ben') } : null;
  });
  await job.running;
  assert.deepEqual(phone.did, ['tap LinearLayout']);
  assert.deepEqual(seen.slice(2, 4), [undefined, 'Open the chat with\nBen.']);
});

test('an order given mid-job in two pieces is one order, for the quick press too', async () => {
  const seen: (string | undefined)[] = [];
  const job = await run(chats(), 'Open Anna.', [
    () => { setTimeout(() => job.say('Go back and open'), 5); return '...'; },
    () => new Promise<string>((done) => { setTimeout(() => job.say('Ben.'), 5); setTimeout(() => done('b'), 40); }),
    'b\n= "Back in the list." "Ben"',
  ], (now) => {
    if (now.last?.words !== seen.at(-1)) seen.push(now.last?.words);
    return now.last || now.did.length ? null : { n: named(now, 'Anna') };
  });
  await job.running;
  assert.deepEqual(seen, ['Go back and open', 'Go back and open\nBen.']);
  assert.match(job.questions.at(-1)!, /NOTHING OF YOUR LAST ANSWER RAN/);
});

test('the answer to the worker\'s own question goes to the worker, not to the quick press', async () => {
  const phone = chats();
  const job = await run(phone, 'Open the chat.', [() => { setTimeout(() => job.say('Ben.'), 5); return '? "Which one?"'; }, '= "Ben it is." "Ben"'], (now) => (now.last ? { n: named(now, 'Ben') } : null));
  await job.running;
  assert.deepEqual(phone.did, []);
  assert.deepEqual(job.orders, [undefined]);
  assert.match(job.questions[1]!, /THE PERSON ADDS TO THE JOB: Ben\./);
});

test('back goes once for an order and never where something was written for it; scrolling goes three times', async () => {
  const once = chats();
  const back = await run(once, 'Go back.', ['x "end"'], () => ({ move: 'back' }));
  await back.running;
  assert.deepEqual(once.did, ['back']);

  const rolling = chats();
  const down = await run(rolling, 'Scroll down.', ['x "end"'], () => ({ move: 'down' }));
  await down.running;
  assert.deepEqual(rolling.did.length, 3);
  assert.ok(down.notes.some(({ quickly }) => quickly === 'scrolled enough'));

  const draft = new PretendPhone(chat('Ben'));
  const kept = await run(draft, 'Write hello.', [`${100} "x"`, 'x "end"'], (now) => (now.did.length ? { move: 'back' } : null));
  await kept.running;
  assert.ok(!draft.did.includes('back'));
});

test('home: a key of the phone, for the worker and the quick press; a job in one app has none', async () => {
  const phone = chats();
  const quick = await run(phone, 'Home.', ['= "Home." "Clock"'], (now) => (now.did.length ? null : { move: 'home' }));
  await quick.running;
  assert.deepEqual(quick.keys, ['home']);

  const worker = await run(chats(), 'Home.', ['h', '= "Home." "Clock"']);
  await worker.running;
  assert.deepEqual(worker.keys, ['home']);

  const bound = await run(chats(), 'Home.', ['h', 'x "end"'], undefined, { id: 'com.mail', name: 'Mail' });
  await bound.running;
  assert.deepEqual(bound.keys, []);
  assert.match(bound.questions[1]!, /NOT DONE: this can't be done here/);
});

test('"go back" said mid-job is done with the back itself; and a refused "done" calls no stronger model', async () => {
  const phone = chats();
  const later = await run(phone, 'Open Anna.', [
    () => { setTimeout(() => later.say('Go back.'), 5); return '...'; },
    'b\n= "Back in the list." "Anna"',
  ], (now) => (now.last || now.did.length ? null : { n: named(now, 'Anna') }));
  const r = await later.running;
  assert.equal(r.end, 'answer', r.answer);
  assert.deepEqual(phone.did, ['tap LinearLayout', 'back']);

  const deep = new PretendPhone(chat('Ben'));
  let left = 0;
  deep.onAct = () => { deep.show([...LIST, { in: 0, cls: 'TextView', text: `Page ${left += 1}`, bounds: [0, 1700, 500, 1800] }]); };
  const refused = await run(deep, 'Put tea in the basket.', ['b\n= "Done." "Anna"', 'b\n= "Done." "Anna"', '= "Done." "Anna"']);
  await refused.running;
  assert.equal(refused.questions.filter((said) => /read first what lies behind it/.test(said)).length, 2);
  assert.ok(!refused.roles.includes('help'));
});

test('the wait for the person has its own number in the log, and the label says what really happens', async () => {
  const job = await run(chats(), 'Look.', [() => { setTimeout(() => job.say('Who wrote?'), 60); return '...'; }, '= "Anna." "Anna"']);
  await job.running;
  await soon();
  const waits = job.notes.filter(({ person }) => typeof person === 'number');
  assert.equal(waits.length, 1);
  assert.ok(Number(waits[0]!.person) >= 40);
  assert.ok(job.steps.includes('choosing the next step'));
  assert.ok(!job.steps.includes('reading the screen'));
});
