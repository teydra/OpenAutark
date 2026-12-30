// Who presses in a Moonwalk job, by what the company has connected: a Copilot plan's decision model first, else GPT-6 Luna over
// /v1/decisions where there is an OpenAI key for it, the next model for everything they leave. One small mail job, the same end in every case.
// Owns: which press goes to whom, and that no failure of hers costs or doubles one. Never: a real provider, key or model.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { entered } from '../models/harness.ts';
import type { PlanDecisions } from '../../../src/runtime/engines/acp/copilot-decisions.ts';
import type { FetchFn } from '../../../src/runtime/engines/http/common.ts';
import { warmQuick } from '../../../src/runtime/moonwalk/ask-quick.ts';
import { workJob } from '../../../src/runtime/moonwalk/work.ts';
import type { ProviderModelEntry } from '../../../src/shared/model/provider-entries.ts';
import type { Account } from '../../../src/shared/model/providers.ts';
import { modelAccess } from '../../../src/runtime/routing/pool.ts';
import { company, plan, program, refused, speaks } from './ask-company.ts';
import { B, F, Site, StagePage, type Sheet } from './job-stage.ts';

const JOB = 'Open the mail from Anna, answer that noon works, and send it.';
const DONE = ['pressed "Anna Berg"', 'pressed "Reply"', 'typed Noon works. into "Message"', 'pressed "Send"'];

function mail(): Site {
  const page = (path: string, items: Sheet['items'], more: Partial<Sheet> = {}): Sheet => ({ url: `https://mail.example/${path}`, title: 'Mail', items, ...more });
  const sent = page('sent', [B('Inbox')], { text: ['Your mail was sent.'] });
  const write = page('write', [F('Message'), B('Send'), B('Discard')], { onPress: (site, _, item) => { if (item?.name === 'Send') site.to(sent); } });
  const open = page('mail', [B('Reply'), B('Archive')], { text: ['Does noon work for you?'], onPress: (site, _, item) => { if (item?.name === 'Reply') site.to(write); } });
  return new Site(page('inbox', [B('Anna Berg'), B('Tom Hill')], { onPress: (site, i) => { if (i === 0) site.to(open); } }));
}

/** The worker, whichever model it is: it goes by the newest screen it was given. */
function worker(text: string): string {
  const number = (name: string) => [...text.matchAll(new RegExp(`\\[(?:[a-z]+ )?(\\d+) ${name}\\b`, 'g'))].at(-1)?.[1];
  if (text.includes('Your mail was sent.')) return '= "Anna has the answer." "Your mail was sent"';
  if (number('Send')) return `t ${number('Message')} "Noon works."\n${number('Send')}`;
  return number('Reply') ?? number('Anna Berg') ?? 'x "nothing here"';
}

interface Asked { questions: Array<{ choices?: Array<{ value: string; description: string }> }> }
/** What Luna says to a request: Anna, Reply, then Send as a step that cannot be taken back. `less`: how sure at most. */
function decides({ questions: [press] }: Asked, less = 1): Response {
  const next = press.choices!.find((one) => /^(?:Anna Berg|Reply|Send)/.test(one.description)) ?? press.choices!.at(-2)!;
  const yes = (probability: number) => ({ type: 'predicate', probability });
  return Response.json({
    answers: [
      { type: 'choice', choice: next.value, confidence: Math.min(0.97, less), probabilities: [{ value: next.value, probability: 0.98 }, { value: 'nothing', probability: 0.01 }] },
      yes(next.description.startsWith('Send') ? 0.95 : 0.02), yes(0.01), yes(0.98),
    ],
    usage: { input_tokens: 1000 },
  });
}

const CLAUDE = plan('acc_claude', 'claude');
const KEY = entered('acc_openai', 'openai');
const COPILOT = plan('acc_copilot', 'copilot');

/** The Copilot plan's model; `answer`: what it says to its request number `at`, from 1. Without one it is never open. */
function copilot(answer?: (asked: Asked, at: number) => Promise<Record<string, unknown> | undefined>): PlanDecisions & { asked: number } {
  let open = false;
  const it = { asked: 0, warm: () => { open = answer !== undefined; }, ready: () => open,
    ask: async (body: Record<string, unknown>) => answer?.(body as unknown as Asked, ++it.asked) };
  return it;
}
const says = async (asked: Asked) => await decides(asked).json() as Record<string, unknown>;

/** The mail job in a company with these accounts; `answer`: Luna's answer to her request number `at`, from 1. */
async function played(accounts: Account[], answer: (asked: Asked, at: number) => Response | Promise<Response> = (asked) => decides(asked), models?: ProviderModelEntry[], decisions?: PlanDecisions) {
  const h = await company(accounts);
  if (decisions) Object.assign(h.accounts, { acpLaunch: async () => ({ decisions }) });
  if (models) h.settings.update({ providers: { [KEY.id]: { key: 'secret://sec_acc_openai', models } } });
  const next = accounts.includes(CLAUDE) ? 'claude' : 'openai'; // whose model works on where Luna's press ends
  const turns = program(h.engine(next), async (turn) => {
    await new Promise((done) => { setTimeout(done, 30); }); // it thinks longer than Luna
    return speaks(turn, [worker(turn.input.map((item) => (item.type === 'text' ? item.text : '')).join(''))]);
  }).turns;
  const asked: string[] = [];
  const fetch: FetchFn = async (url, init) => {
    if (url.endsWith('/models/gpt-6-luna')) return Response.json({});
    assert.equal(url, 'https://api.openai.com/v1/decisions');
    asked.push((init.headers as Record<string, string>).Authorization);
    return answer(JSON.parse(String(init.body)), asked.length);
  };
  warmQuick(h.services, fetch); // the bubble opened a moment before the job
  await new Promise((done) => { setImmediate(done); });
  const site = mail();
  const page = Object.assign(new StagePage(site), { open: async () => {} });
  const { result, dollars } = await workJob(h.services, { job: JOB, page, signal: new AbortController().signal, payer: 'ag_x', ref: 'run_x', cut: { answer: '', plain: '' } }, { fetch });
  assert.equal(result.end, 'answer', result.answer);
  assert.deepEqual(site.done.map((one) => one.replace(' on mail.example', '')), DONE); // each press once, whoever made it
  const quick = h.infos.filter((one) => one.message === 'moonwalk quick press').map((one) => one.data?.model);
  return { h, asked, quick, dollars, turns: turns.length, model: turns[0].model };
}

test('an OpenAI key and Claude: Luna presses where she is sure, Claude writes and sends', async () => {
  const t = await played([KEY, CLAUDE]);
  assert.deepEqual(t.quick, ['gpt-6-luna', 'gpt-6-luna']);
  assert.ok(t.turns >= 3); // asked beside Luna too, unless its last answer still ran; heard for the answer with Send, and the end
  assert.equal(t.asked[0], 'Bearer key-of-acc_openai');
  assert.ok(t.dollars >= t.asked.length * 0.0001, `${t.dollars}`); // what she read is booked
});

test('an OpenAI key only: Luna presses where she is sure, and normal Luna writes and sends', async () => {
  const t = await played([KEY]);
  assert.deepEqual([t.quick, t.model], [['gpt-6-luna', 'gpt-6-luna'], 'gpt-6-luna']);
});

test('an OpenAI key only, and /v1/decisions refuses: normal Luna does the whole job over the same key', async () => {
  const t = await played([KEY], () => refused(403));
  assert.deepEqual([t.quick, t.asked.length, t.turns, t.model], [[], 1, 4, 'gpt-6-luna']);
});
test('Claude only: nobody asks OpenAI, a ChatGPT plan is no key', async () => {
  const t = await played([CLAUDE, plan('acc_codex', 'codex')]);
  assert.deepEqual([t.asked, t.quick, t.turns], [[], [], 4]);
});

test('a key kept to live video: Luna presses once its entry names her, and no other call may take the key by itself', async () => {
  const live: ProviderModelEntry = { id: 'gpt-live-1.2', uses: ['voice'] };
  const kept = await played([KEY, CLAUDE], undefined, [live]);
  assert.deepEqual([kept.asked, kept.quick], [[], []]);
  const named = await played([KEY, CLAUDE], undefined, [live, { id: 'gpt-6-luna' }]);
  assert.deepEqual(named.quick, ['gpt-6-luna', 'gpt-6-luna']);
  const luna = named.h.catalog.list().find((one) => one.id === 'openai:gpt-6-luna')!;
  assert.equal(modelAccess(named.h.services).accountsFor(luna).length, 1); // the key could run her
  assert.deepEqual(modelAccess(named.h.services, new Set(), 'decision', 'work').autoFor(luna), []);
});

test('Luna is not sure: every press is the next model\'s', async () => {
  const t = await played([KEY, CLAUDE], (asked) => decides(asked, 0.5));
  assert.deepEqual([t.quick, t.turns], [[], 4]);
});

for (const [name, broken] of [
  ['a key that is refused', () => refused(401)],
  ['a used-up budget', () => refused(429, '{"error":{"code":"insufficient_quota"}}')],
  ['a lost connection', () => { throw new TypeError('fetch failed'); }],
  ['an answer in another shape', () => Response.json({ answers: [] })],
  ['an answer that comes too late', async (asked: Asked) => { await new Promise((done) => { setTimeout(done, 450); }); return decides(asked); }],
] as Array<[string, (asked: Asked) => Response | Promise<Response>]>) {
  test(`${name} in the middle of a job: the next model takes that press, and nothing is pressed twice`, async () => {
    const t = await played([KEY, CLAUDE], (asked, at) => (at === 1 ? decides(asked) : broken(asked)));
    assert.deepEqual([t.quick, t.turns], [['gpt-6-luna'], 4]);
    assert.equal(t.h.accounts.get('acc_openai')?.state, 'ok'); // the key may be good for everything else
  });
}

test('a Copilot plan presses first, without a dollar, and the OpenAI key is not asked', async () => {
  const model = copilot(says);
  const t = await played([KEY, CLAUDE, COPILOT], undefined, undefined, model);
  assert.deepEqual([t.quick, t.asked.length, t.dollars], [['copilot', 'copilot'], 0, 0]);
  assert.ok(model.asked >= 2);
});

test('a Copilot plan and Claude, no key at all: the plan presses where it is sure', async () => {
  const t = await played([CLAUDE, COPILOT], undefined, undefined, copilot(says));
  assert.deepEqual([t.quick, t.asked.length], [['copilot', 'copilot'], 0]);
});

test('a Copilot plan that is not open, or whose model takes no such screen: the key presses', async () => {
  for (const model of [copilot(), copilot(async () => undefined)]) {
    const t = await played([KEY, CLAUDE, COPILOT], undefined, undefined, model);
    assert.deepEqual(t.quick, ['gpt-6-luna', 'gpt-6-luna']);
  }
});

test('a Copilot plan that fails twice leaves the rest of the job to the key, and costs no press', async () => {
  const model = copilot(async () => { throw new Error('Copilot decision: unknown'); });
  const t = await played([KEY, CLAUDE, COPILOT], undefined, undefined, model);
  assert.equal(model.asked, 2);
  assert.ok(!t.quick.includes('copilot'));
});

test('a Copilot plan alone that fails: the next model does the whole job', async () => {
  const t = await played([CLAUDE, COPILOT], undefined, undefined, copilot(async () => { throw new Error('Copilot decision: unknown'); }));
  assert.deepEqual([t.quick, t.turns], [[], 4]);
});
