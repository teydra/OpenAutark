// The person's own Moonwalk job (src/runtime/browser/moon-person.ts) with a scripted tab and provider.
// Owns: which tab it takes, that it waits for the person's hand and gives way to it, its stop, its end in their words and who
// pays. Never: retests the loop, the page driver or the gate's rules.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import type { SideBrowserCall, SideBrowserResult } from '../../../src/shared/model/side-browser.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { MoonView } from '../../../src/shared/model/moon-call.ts';
import { goOnOrder, moonwalkLimits, orderOf, type MoonwalkJob, type MoonwalkState } from '../../../src/shared/model/moonwalk.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { moonLiveOf } from '../../../src/runtime/browser/moon-live.ts';
import { MOON_HOME, startPersonMoon } from '../../../src/runtime/browser/moon-person.ts';
import { profileZone, stampText } from '../../../src/runtime/context/time.ts';
import { account, entered, T0 } from '../models/harness.ts';
import { answered, company, noPause, plan, provider, type Sent } from '../moonwalk/ask-company.ts';
import { cleanupB055, toolCtx } from './b055-fakes.ts';

after(cleanupB055);

const url = 'https://shop.test/orders';
const job = 'How many orders are open?';
const page: MoonView = {
  id: 1, head: 'Orders', lines: ['3 orders are open', 'Private: test-marker'], raw: url, url,
  focus: null, ask: false, dialog: null, pending: false, things: [],
};
const ANSWER = '= "Three orders. test-marker" "3 orders are open"';
const BUSY: SideBrowserResult = { ok: false, error: 'The person is using this tab.', personActive: true };
type Side = (call: SideBrowserCall, op: string) => SideBrowserResult | undefined;

async function rig(options: { side?: Side; says?: (sent: Sent) => string; accounts?: Parameters<typeof company>[0]; paid?: boolean; tab?: string; opens?: () => Promise<string | undefined> } = {}) {
  const t = toolCtx({ side: async (call) => {
    const { op } = call.moon!.call;
    return options.side?.(call, op) ?? { ok: true, tab: call.tab, moon: op === 'look' || op === 'go' || op === 'settle' ? { view: page } : {} };
  } });
  const h = await company(options.accounts ?? [entered('acc_key', 'anthropic')], { paid: options.paid });
  const spend: Array<{ agentId?: string; amount: number }> = [];
  const waits: number[] = [];
  const opened: string[] = [];
  const states: MoonwalkState[] = [];
  Object.assign(h.services, {
    host: t.services.host, secrets: { redact: (s: string) => s.replaceAll('test-marker', '[masked]') },
    spend: { record: (entry: { agentId?: string; amount: number }) => { spend.push(entry); } },
  });
  const services = h.services as RuntimeServices;
  services.bus.on('moonwalk.state', (state) => { states.push(state); });
  const mock = provider((sent) => answered(options.says?.(sent) ?? ANSWER));
  const start = (args: { job: string; url?: string; tab?: string }): Promise<void> => startPersonMoon(services, args, {
    openTab: async (address) => { opened.push(address); if (options.opens) return options.opens(); return 'tab' in options ? options.tab : 'web-9'; },
    wait: async (ms) => { waits.push(ms); }, fetch: mock.fetch, pause: noPause,
  });
  const end = () => moonLiveOf(services).state().jobs[0]?.end;
  return { t, services, start, end, spend, waits, opened, states, mock, live: moonLiveOf(services) };
}

test('it works in the tab the person looks at and the answer stays until they close it', async () => {
  const r = await rig();
  const done = r.start({ job: ` ${job} `, tab: 'web-1' });
  const [running] = r.live.state().jobs;
  assert.deepEqual([running!.job, running!.tab, running!.agentId, running!.step, running!.end], [job, 'web-1', undefined, 'reading the page', undefined]);
  await done;
  assert.deepEqual(r.opened, []);
  assert.ok(r.t.sideCalls.every((c) => c.tab === 'web-1' && c.agent.id === HUMAN_ID));
  assert.ok(r.t.sideCalls.every((c) => c.moon!.call.op !== 'go'), 'the page they look at is not loaded again');
  const end = r.end()!;
  assert.equal(end.kind, 'answer');
  assert.equal(end.text, 'Three orders. [masked]');
  assert.equal(end.quote, '3 orders are open');
  assert.equal(end.url, url);
  assert.doesNotMatch(JSON.stringify([r.states, r.mock.sent.map((x) => x.body)]), /test-marker/);
  assert.ok(r.states.some((s) => s.jobs[0]?.step === 'choosing the next step'));
  assert.ok(r.spend.length > 0 && r.spend.every((x) => x.agentId === HUMAN_ID));
  r.live.clear();
  assert.deepEqual(r.live.state().jobs, []);
});

test('without a tab it opens its own: the address given, the site its words name, else the search page without the words', async () => {
  for (const [args, want] of [
    [{ job, url: 'shop.test/orders' }, 'https://shop.test/orders'],
    [{ job: 'How many orders are open on shop.example?' }, 'https://shop.example/'],
    [{ job: 'Find a private thing' }, MOON_HOME],
    [{ job: 'Open gotcha.openautark.com/do/x' }, null],
  ] as const) {
    const r = await rig();
    await r.start(args);
    if (want) assert.deepEqual(r.opened, [want], args.job);
    else assert.doesNotMatch(r.opened[0]!, /\/do\//);
    assert.ok(r.t.sideCalls.every((c) => c.tab === 'web-9' && c.moon!.call.op !== 'go'), args.job);
    assert.equal(r.live.state().jobs[0]!.tab, 'web-9');
    assert.equal(r.end()!.kind, 'answer', args.job);
  }
});

test('an address for the tab they look at is opened there', async () => {
  const r = await rig();
  await r.start({ job, url, tab: 'web-1' });
  assert.deepEqual(r.opened, []);
  assert.deepEqual(r.t.sideCalls.map((c) => c.moon!.call).filter((c) => c.op === 'go'), [{ op: 'go', url, passed: true }]);
});

test('it waits for the hand that just pressed Start, but not for ever', async () => {
  let busy = 3;
  const soon = await rig({ side: (_call, op) => (op === 'begin' && busy-- > 0 ? BUSY : undefined) });
  await soon.start({ job, tab: 'web-1' });
  assert.equal(soon.waits.length, 3);
  assert.equal(soon.end()!.kind, 'answer');

  const never = await rig({ side: (_call, op) => (op === 'begin' ? BUSY : undefined) });
  await never.start({ job, tab: 'web-1' });
  assert.equal(never.waits.reduce((a, b) => a + b, 0), 4000);
  assert.equal(never.mock.sent.length, 0);
  assert.deepEqual([never.end()!.kind, never.end()!.yours], ['stopped', true]);
});

test('a hand on the page while it works ends the job and says whose it was', async () => {
  let looks = 0;
  const r = await rig({
    side: (_call, op) => (op === 'do' || (op === 'look' && looks++ > 0) ? BUSY : undefined),
    says: () => 'k Tab\n= "Finished."',
  });
  await r.start({ job, tab: 'web-1' });
  assert.equal(r.waits.length, 0, 'it does not fight for the page');
  const end = r.end()!;
  assert.deepEqual([end.kind, end.yours, end.text], ['stopped', true, 'You used the page yourself, so I stopped.']);
  assert.equal(end.quote, undefined);
  assert.equal(r.t.sideCalls.at(-1)!.moon!.call.op, 'end');
});

test('Stop ends it in their words, before the first look and while the model answers', async () => {
  const early = await rig({ side: (_call, op) => { if (op === 'begin') early.live.stop(); return undefined; } });
  await early.start({ job, tab: 'web-1' });
  assert.deepEqual([early.end()!.kind, early.end()!.text, early.end()!.yours], ['stopped', 'You stopped it.', undefined]);
  assert.equal(early.mock.sent.length, 0);

  const opening = await rig({ opens: () => new Promise(() => {}) });
  const slow = opening.start({ job });
  opening.live.stop();
  await slow;
  assert.deepEqual([opening.end()!.kind, opening.end()!.text], ['stopped', 'You stopped it.'], 'also while its tab still opens');
  assert.equal(opening.t.sideCalls.length, 0);

  const late = await rig({ says: () => { late.live.stop(late.live.state().jobs[0]!.id); return ANSWER; } });
  await late.start({ job, tab: 'web-1' });
  assert.equal(late.end()!.kind, 'stopped');
  assert.match(late.end()!.text, /^You stopped it\./);
  assert.equal(late.t.sideCalls.at(-1)!.moon!.call.op, 'end');
});

test('words in the instant the job ends become its next order, in the same tab', async () => {
  let ends = 0;
  const r = await rig({
    side: (_call, op) => { if (op === 'end' && !ends++) assert.equal(r.live.say(r.live.mine()!.id, 'And the closed ones?'), true); return undefined; },
    says: ({ body }) => (JSON.stringify(body.messages).includes('And the closed ones') ? '= "None closed." "3 orders are open"' : ANSWER),
  });
  await r.start({ job });
  const end = r.end()!;
  assert.deepEqual([end.kind, end.text], ['answer', 'Three orders. [masked]\nNone closed.']);
  assert.equal(r.live.state().jobs[0]!.job, `${job}\nAnd the closed ones?`);
  assert.equal(r.opened.length, 1, 'no second tab');
  assert.ok(r.t.sideCalls.every((c) => c.tab === 'web-9'));
});

test('it works at its own speed and for four minutes, until the person sets it otherwise', async (t) => {
  const real = performance.now.bind(performance);
  let skipped = 0;
  t.mock.method(performance, 'now', () => real() + skipped);
  const after5 = async (moonwalk?: { minutes?: number; slow?: boolean }) => {
    skipped = 0;
    let turns = 0;
    const r = await rig({ says: () => { if (turns++) return ANSWER; skipped = 5 * 60_000; return 'hm'; } });
    if (moonwalk) r.services.settings.update({ moonwalk });
    await r.start({ job, tab: 'web-1' });
    const begin = r.t.sideCalls.map((c) => c.moon!.call).find((c) => c.op === 'begin') as { human?: boolean };
    return { end: r.end()!, slow: begin.human === true };
  };
  const usual = await after5();
  assert.deepEqual([usual.end.kind, usual.slow], ['limit', false]);
  assert.match(usual.end.text, /^This took longer than one job may/);
  const set = await after5({ minutes: 10, slow: true });
  assert.deepEqual([set.end.kind, set.slow], ['answer', true]);
});

test('steps and money grow with the time, and a short job keeps the usual ones', () => {
  assert.deepEqual(moonwalkLimits(undefined), { calls: 30, dollars: 0.25, seconds: 240 });
  assert.deepEqual(moonwalkLimits({ minutes: 2 }), { calls: 30, dollars: 0.25, seconds: 120 });
  assert.deepEqual(moonwalkLimits({ minutes: 20 }), { calls: 150, dollars: 1.25, seconds: 1200 });
  assert.deepEqual(moonwalkLimits({ model: 'astra' }), { calls: 30, dollars: 1, seconds: 240 }, 'a dearer model may cost more, so its job does not stop early');
});
test('what is wrong before it runs is said at once and leaves nothing in the list', async () => {
  const none = await rig({ accounts: [] });
  assert.throws(() => none.start({ job, tab: 'web-1' }), (error: { details?: { moonwalk?: string } }) => error.details?.moonwalk === 'no_account');
  assert.equal(none.t.sideCalls.length, 0);
  assert.deepEqual(none.live.state().jobs, []);

  const r = await rig();
  for (const args of [{ job: ' ' }, { job: 'Use secret://sec_test' }, { job, url: 'file:///local' }]) assert.throws(() => r.start(args), { code: 'bad_request' });
  const first = r.start({ job, tab: 'web-1' });
  assert.throws(() => r.start({ job: 'Another', tab: 'web-2' }), { code: 'conflict' });
  await first;
  await r.start({ job: 'Another', tab: 'web-2' });
  assert.deepEqual(r.live.state().jobs.map((x) => x.job), ['Another'], 'the next one takes the place of the answer');
});

test('without an account that can work now it says in their words what is missing, or from when it works again', async () => {
  const says = async (accounts: Parameters<typeof company>[0], paid?: boolean): Promise<[string, RuntimeServices]> => {
    const r = await rig({ accounts, paid });
    let text = '';
    assert.throws(() => r.start({ job, tab: 'web-1' }), (error: Error) => { text = error.message; return true; });
    return [text, r.services];
  };
  const used = (id: string, hours: number) => plan(id, 'claude', { limits: { readAt: T0, windows: [{ name: 'week', windowMinutes: 10080, usedPercent: 100, resetsAt: T0 + hours * 3_600_000 }] } });
  const connect = 'Moonwalk has no AI account it can use. Connect Claude, ChatGPT or an API key in Settings › Models.';
  assert.equal((await says([]))[0], connect);
  const [full, services] = await says([used('acc_late', 9), used('acc_soon', 2)]);
  assert.equal(full, `Your connected AI accounts are paused or at their limit until ${stampText(T0 + 2 * 3_600_000, profileZone(services), T0)}. Moonwalk can work again then.`);
  assert.equal((await says([account('acc_key', 'anthropic', { secretId: 'sec_acc_key' })], false))[0], 'Only an account that is billed per use could run Moonwalk now, and paid use is off.');
});

test('a tab closed before the first look, or a hand that stays, is told without the words meant for an agent', async () => {
  const gone = await rig({ side: () => ({ ok: false, error: 'There is no side-browser tab "web-1" – list the tabs (action tabs).' }) });
  await gone.start({ job, tab: 'web-1' });
  assert.deepEqual([gone.end()!.kind, gone.end()!.text], ['failed', 'This tab was closed.']);
  const hand = await rig({ side: (_call, op) => (op === 'begin' ? BUSY : undefined) });
  await hand.start({ job, tab: 'web-1' });
  assert.equal(hand.end()!.text, 'You used the page yourself, so I stopped.');
});

test('a question about unsaved work ends the job with that question, not as their hand on the page', async () => {
  const asks: MoonView = { ...page, dialog: { type: 'beforeunload', text: '' } };
  const r = await rig({ side: (call, op) => (op === 'look' ? { ok: true, tab: call.tab, moon: { view: asks } } : undefined) });
  await r.start({ job, tab: 'web-1' });
  const end = r.end()!;
  assert.deepEqual([end.kind, end.yours], ['failed', undefined]);
  assert.match(end.text, /unsaved work/);
  assert.equal(r.mock.sent.length, 0);
});

test('going on keeps their words once, however often', () => {
  const first = { id: 'a', job, step: '', startedAt: 1 } as MoonwalkJob;
  const again = { ...first, job: goOnOrder(first) };
  assert.ok(again.job.startsWith(`${job}\n\n`) && again.job.length > job.length + 20);
  assert.equal(goOnOrder(again), again.job);
  assert.equal(orderOf(again), job, 'and what they read is only what they said');
});

test('a tab that does not open or that an agent holds ends as failed, with the reason', async () => {
  const closed = await rig({ tab: undefined });
  await closed.start({ job });
  assert.deepEqual([closed.end()!.kind, closed.end()!.text], ['failed', 'The browser opened no tab for this job.']);

  const taken = await rig({ side: (_call, op) => (op === 'begin' ? { ok: false, error: 'Another agent works in this tab.' } : undefined) });
  await taken.start({ job, tab: 'web-1' });
  const end = taken.end()!;
  assert.deepEqual([end.kind, end.yours], ['failed', undefined]);
  assert.match(end.text, /Another agent works in this tab/);
  assert.equal(taken.waits.length, 0);
});
