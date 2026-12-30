// A program opened while the person still speaks (src/runtime/computer/moon-ahead.ts), with pretend windows and a pretend Luna.
// Owns: when it opens, that nothing opens twice or beside a running job, and what the job gets. Never: which names count as said
// (moonwalk/app-said.test.ts), a real program or a real model.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { moonLiveOf } from '../../../src/runtime/browser/moon-live.ts';
import { dropAhead, hearAhead, listPrograms, takeAhead, type AheadComputer } from '../../../src/runtime/computer/moon-ahead.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { FetchFn } from '../../../src/runtime/engines/http/common.ts';
import { cleanupB055, toolCtx } from '../browser/b055-fakes.ts';
import { entered } from '../models/harness.ts';
import { company } from '../moonwalk/ask-company.ts';

after(cleanupB055);

const settled = async () => { for (let i = 0; i < 50; i += 1) await new Promise((go) => setImmediate(go)); };
const window = (hwnd: number, process: string, foreground: boolean) => ({ hwnd, title: process, process, pid: hwnd, rect: [0, 0, 800, 600], minimized: false, foreground, app: false });

/** Paint stands in front, Excel behind it; Word and Editor can be started. `sure` is how sure Luna is of the app named last. */
async function rig({ key = true, sure = () => 0.97, secret = '' }: { key?: boolean; sure?: (words: string) => number | Promise<number>; secret?: string } = {}) {
  const windows = [window(1, 'Paint', true), window(2, 'Excel', false)];
  const did: string[] = [];
  const asked: string[] = [];
  const costs: unknown[] = [];
  let lists = 0;
  const computer = {
    canControl: () => true,
    windows: async () => windows.map((w) => ({ ...w })),
    programNames: async () => { lists += 1; return ['Paint', 'Excel', 'Word', 'Editor']; },
    launch: async (name: string) => { did.push(`start ${name}`); return name !== 'Editor'; },
    focusWindow: async (hwnd: number) => { did.push(`front ${hwnd}`); return {}; },
  } as unknown as AheadComputer;
  const h = await company([key ? entered('acc_openai', 'openai') : entered('acc_key', 'anthropic')]);
  Object.assign(h.services, {
    host: toolCtx({}).services.host, spend: { record: (one: unknown) => { costs.push(one); } },
    secrets: { redact: (text: string) => (secret ? text.replaceAll(secret, '[secret]') : text) },
  });
  const services = h.services as RuntimeServices;
  const fetch: FetchFn = async (_url, init) => {
    const { input } = JSON.parse(String(init?.body)) as { input: string };
    const words = input.split('WORDS SO FAR: ')[1]!;
    asked.push(words);
    return Response.json({ answers: [{ type: 'choice', choice: '0', confidence: await sure(words) }], usage: { input_tokens: 200 } });
  };
  listPrograms(services, computer);
  await settled();
  const hear = async (words: string) => { hearAhead(services, words, { computer, fetch }); await settled(); };
  return { services, computer, fetch, did, asked, costs, hear, lists: () => lists, live: moonLiveOf(services) };
}

test('a program opens as soon as it is surely said, once, and the job begins there', async () => {
  const r = await rig();
  for (const words of ['open', 'open Word', 'open Word and', 'open Word and write']) await r.hear(words);
  assert.deepEqual(r.asked, ['open Word', 'open Word and', 'open Word and write'], 'no name, no question');
  assert.deepEqual(r.did, ['start Word']);
  const taken = takeAhead(r.services)!;
  assert.equal(taken.name, 'Word');
  assert.equal(await taken.opened, true);
  assert.deepEqual(taken.windows.map((w) => w.hwnd), [1, 2], 'as they stood before it');
  assert.equal(takeAhead(r.services), undefined, 'taken once');
});

test('a window that is there comes to the front, and one in front stays as it is', async () => {
  const r = await rig();
  await r.hear('go to Excel');
  await r.hear('go to Excel no I mean Paint');
  assert.deepEqual(r.did, ['front 2']);
  assert.equal(takeAhead(r.services)!.name, 'Paint', 'the later word holds');
});

test('unsure, unknown to this PC or without the quick model: the job opens it by itself', async () => {
  const unsure = await rig({ sure: () => 0.6 });
  await unsure.hear('what does Word cost');
  assert.deepEqual(unsure.did, []);
  assert.equal(takeAhead(unsure.services), undefined);

  const missing = await rig();
  await missing.hear('open Editor');
  assert.equal(takeAhead(missing.services), undefined);

  const without = await rig({ key: false });
  await without.hear('open Word');
  assert.deepEqual([without.asked, without.did, without.lists()], [[], [], 0]);
});

test('words that come while a question is on its way wait, and only the newest are asked about', async () => {
  const waiting: (() => void)[] = [];
  const r = await rig({ sure: () => new Promise((done) => { waiting.push(() => done(0.97)); }) });
  for (const words of ['open Word', 'open Word no', 'open Word no wait Excel']) await r.hear(words);
  assert.deepEqual(r.asked, ['open Word']);
  waiting[0]!();
  await settled();
  assert.deepEqual(r.asked, ['open Word', 'open Word no wait Excel']);
  waiting[1]!();
  await settled();
  assert.deepEqual(r.did, ['start Word', 'front 2']);
});

test('nothing opens any more once the job began, or while one runs', async () => {
  let answer = () => {};
  const r = await rig({ sure: () => new Promise((done) => { answer = () => done(0.97); }) });
  await r.hear('open Word');
  assert.equal(takeAhead(r.services), undefined);
  answer();
  await settled();
  assert.deepEqual(r.did, []);

  const busy = await rig();
  busy.live.begin({ job: 'Look at the page' } as never);
  await busy.hear('open Word');
  assert.deepEqual(busy.asked, []);
});

test('the moon put away while Luna is still asked: nothing opens, also not for the words that waited', async () => {
  const waiting: (() => void)[] = [];
  const r = await rig({ sure: () => new Promise((done) => { waiting.push(() => done(0.97)); }) });
  for (const words of ['open Word', 'open Word and Excel']) await r.hear(words);
  dropAhead(r.services);
  waiting[0]!();
  await settled();
  assert.deepEqual([r.asked, r.did], [['open Word'], []]);
  await r.hear('open Word');
  waiting[1]!();
  await settled();
  assert.deepEqual(r.did, ['start Word'], 'opened again, the same words count');
});

test('words that hold a saved secret go to no model, and a question is paid for as the person\'s', async () => {
  const r = await rig({ secret: 'hunter2' });
  await r.hear('open Word and type hunter2');
  assert.deepEqual(r.asked, []);
  await r.hear('open Word and type');
  assert.equal(r.costs.length, 1);
});
