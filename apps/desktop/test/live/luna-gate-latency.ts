// Measures the call gate's Luna ask against the real ChatGPT-plan endpoint, the way the app sends it (09.12.2026):
// the gate's own system text, schema and per-moment line (calls/live/gate-prompt.ts) as ONE lean request (engines/lean-codex.ts
// leanBody / leanRead), with the plan login read from a Codex home. No API key, no tool. Prints p50/p95/p99/max and the
// share of asks over the gate's budget (GATE_TIMEOUT_MS), per run.
//
//   node apps/desktop/test/live/luna-gate-latency.ts [--n 100] [--gap 3000] [--cards 4] [--lines 6] [--model gpt-6-luna]
//        [--effort low] [--budget 4000] [--hedge 0] [--home ~/.codex] [--agent undici|fresh]
//
// --gap: pause between asks in ms (a call asks once per sentence or answer; 3000+ lets an idle connection go away).
// --agent fresh: no connection is reused (every ask pays DNS, TCP and TLS) – the worst case of a quiet call.
// Never prints a token, an account id or any answer text.

import { homedir } from 'node:os';
import path from 'node:path';
import { hedged, leanBody, leanRead, LEAN_URL } from '../../src/runtime/engines/lean-codex.ts';
import { GATE_SCHEMA, GATE_SYSTEM, gateLine } from '../../src/runtime/calls/live/gate-prompt.ts';
import { GATE_TIMEOUT_MS } from '../../src/runtime/calls/live/gate.ts';
import { readLoginToken } from '../../src/runtime/calls/voice/login-token.ts';
import type { ModelInfo } from '../../src/shared/model/providers.ts';

const arg = (name: string, fallback: string): string => {
  const at = process.argv.indexOf(`--${name}`);
  return at >= 0 && process.argv[at + 1] !== undefined ? process.argv[at + 1]! : fallback;
};
const n = Number(arg('n', '100'));
const gap = Number(arg('gap', '3000'));
const cardCount = Number(arg('cards', '4'));
const lineCount = Number(arg('lines', '6'));
const modelName = arg('model', 'gpt-6-luna');
const effort = arg('effort', 'low');
const budget = Number(arg('budget', String(GATE_TIMEOUT_MS)));
const home = arg('home', path.join(homedir(), '.codex'));
const fresh = arg('agent', 'undici') === 'fresh';
const hedgeMs = Number(arg('hedge', '0')); // > 0: the product's hedged request (lean-codex.ts hedged), a second ask after this many ms
let requests = 0;

const AGENTS = [
  ['Mara', 'Head of sales', 'the offer for the Berlin client', ['Offer v3', 'Invoice 114', 'Call Anna']],
  ['Ben', 'Systems keeper', 'a backup that failed on the server', ['Backup alarm', 'Disk space', 'Update PC 5']],
  ['Lea', 'Release and ops', 'signing the Mac build', ['Mac signing', 'Release 0.3.43', 'Store review']],
  ['Emil', 'Author and editor', 'chapter 7 of the book', ['Chapter 7', 'Cover text', 'Amazon price']],
  ['Clara', 'Social media', 'the launch video script', ['Video script', 'Post plan', 'Hashtags']],
  ['Paula', 'Mail and calendar', 'the Thursday call', ['Calendar', 'Reply to Christoph', 'Inbox cleanup']],
  ['Sara', 'Device tester', 'the S23 retest', ['S23 retest', 'Bubble call', 'Echo test']],
  ['Vera', 'Simplicity architect', 'a review of PR 457', ['Review 457', 'One home for names', 'Cleanup']],
] as const;
const SAID = [
  'Okay, and what is the status of the offer for the Berlin client?',
  'I think we should move the call to Thursday afternoon.',
  'Hmm, let me think about that for a second.',
  'Did the backup run last night, and is there enough disk space?',
  'Can somebody check the signing of the Mac build before we ship?',
  'Wait, who is writing the script for the launch video?',
  'That sounds good. Please make it short and friendly.',
  'What did the client answer in the last mail?',
  'We need the price for the book by tomorrow, can you find it?',
  'Never mind, I was talking to my brother.',
];
const LINES = [
  'Person: Good morning everyone, I want a quick round on today.',
  'Ben: The server is fine. One backup failed at three, I am looking at it.',
  'Person: Okay. And the Mac build?',
  'Lea: Signing passes, the store review is next, probably tomorrow.',
  'Person: Good. What about the book?',
  'Emil: Chapter seven is done, the price is still open.',
];

const cards = (k: number) => AGENTS.slice(0, k).map(([name, role, now, quests]) => ({ agentId: `agt_${name.toLowerCase()}`, name, role, now, quests: [...quests] }));
const model = { model: modelName, efforts: ['low', 'medium', 'high'] } as unknown as ModelInfo;
const login = readLoginToken({ provider: 'codex', home } as never);

const pct = (sorted: number[], p: number) => sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)]!;
const times: number[] = [];
let timedOut = 0;
let inputTokens = 0;
let outputTokens = 0;
let failed = 0;
const reasons = new Map<string, number>();

for (let i = 0; i < n; i++) {
  const input = { utterance: i % 4 === 3 ? '' : SAID[i % SAID.length]!, lines: LINES.slice(0, lineCount), lead: { agentId: 'agt_lead', name: 'Luka' }, cards: cards(cardCount), ...(i % 4 === 3 ? { answered: 'Ben' } : {}) };
  const body = JSON.stringify(leanBody({ system: GATE_SYSTEM, input: gateLine(input), schema: GATE_SCHEMA, effort: effort as never }, model));
  const started = performance.now();
  const cut = AbortSignal.timeout(budget);
  const one = async (signal: AbortSignal) => {
    requests++;
    const response = await fetch(LEAN_URL, {
      method: 'POST', redirect: 'error', signal, body,
      headers: { Authorization: `Bearer ${login.token}`, 'chatgpt-account-id': login.accountId, 'Content-Type': 'application/json', Accept: 'text/event-stream', originator: 'autark', ...(fresh ? { Connection: 'close' } : {}) },
    });
    const text = await response.text();
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return leanRead(text);
  };
  try {
    const said = hedgeMs > 0 ? await hedged(one, hedgeMs, cut) : await one(cut);
    inputTokens += said.usage.inputTokens;
    outputTokens += said.usage.outputTokens;
    times.push(performance.now() - started);
  } catch (error) {
    const ms = performance.now() - started;
    const reason = cut.aborted ? 'timeout' : error instanceof Error ? error.message.slice(0, 60) : 'error';
    reasons.set(reason, (reasons.get(reason) ?? 0) + 1);
    if (cut.aborted) { timedOut++; times.push(ms); } else failed++;
  }
  if (gap > 0 && i < n - 1) await new Promise((resolve) => setTimeout(resolve, gap));
}

const sorted = [...times].sort((a, b) => a - b);
const f = (v: number | undefined) => (v === undefined ? '-' : `${Math.round(v)}`);
console.log(JSON.stringify({
  model: modelName, effort, n, gapMs: gap, cards: cardCount, lines: lineCount, budgetMs: budget, connection: fresh ? 'fresh' : 'reused', hedgeMs, requests,
  ok: times.length - timedOut, timedOut, otherErrors: failed, timeoutRatePct: Number(((timedOut / n) * 100).toFixed(1)),
  totalMs: { p50: f(sorted.length ? pct(sorted, 50) : undefined), p95: f(sorted.length ? pct(sorted, 95) : undefined), p99: f(sorted.length ? pct(sorted, 99) : undefined), max: f(sorted.at(-1)) },
  avgTokens: { input: Math.round(inputTokens / Math.max(1, times.length - timedOut)), output: Math.round(outputTokens / Math.max(1, times.length - timedOut)) },
  reasons: Object.fromEntries(reasons),
}));
