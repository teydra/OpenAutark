// Item-level compaction (CEO 14.12.2026): the agent's context as items, what a fold does to what a fresh session reads,
// and that every original stays readable.
// Owns: these checks. Never: a real engine.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { applyFold, compactDue, contextText, foldPending, HARD_TOKENS, hardLimit, markApplied, MIN_HANDOVER_CHARS, NUDGE_TOKENS, readFold, tooBig, withoutContextLine } from '../../../src/runtime/agents/compact.ts';
import { compactTools } from '../../../src/runtime/tools/builtin/compact.ts';
import { finalizeOutput } from '../../../src/runtime/tools/outputs.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import { freshStart, freshText } from '../../../src/runtime/context/fresh-start.ts';
import { contextItems, originalItem } from '../../../src/runtime/context/items.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { Journal } from '../../../src/runtime/runs/journal.ts';
import { MAIN_THREAD } from '../../../src/shared/model/origin.ts';
import { ManualClock } from '../fakes.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { RunJournal } from '../../../src/runtime/contracts/safety.ts';
import { agent, harness } from '../chat/harness.ts';
import { memoryDb, recordingBus } from '../store/helpers.ts';

const AGENT = 'ag_ava';
/** A handover long enough to be taken (MIN_HANDOVER_CHARS). */
const HANDOVER = `Goal: ship. Next: the tests. ${'Done: the guard, the prompt and the fresh start; open: the release. '.repeat(4)}`;

/** A run with three tool calls, a minute apart; no chats. */
function setup() {
  const db = memoryDb();
  db.run(`INSERT INTO agents (id, name, avatar, created_by, created_at, updated_at) VALUES (?, 'Ava', '{}', 'human', 0, 0)`, [AGENT]);
  const clock = new ManualClock(Date.UTC(2026, 11, 14, 9, 0, 0));
  const runs = new Journal({ db, bus: recordingBus().bus, clock });
  const log = { debug() {}, info() {}, warn(message: string, data: unknown) { throw new Error(`${message} ${JSON.stringify(data)}`); }, error() {} };
  const services = {
    db, clock, log, runs, secrets: { redact: (text: string) => text },
    chats: { list: () => [], message: () => undefined, members: () => [], messages: () => [], search: () => [] },
  } as unknown as RuntimeServices;
  runs.start({ id: 'run_1', agentId: AGENT, trigger: 'manual' });
  for (const name of ['alpha', 'beta', 'gamma']) {
    runs.item('run_1', { kind: 'tool_call', name, data: { callId: name, args: `{"q":"${name}"}` } });
    runs.item('run_1', { kind: 'tool_result', name, data: { callId: name, output: `output of ${name}` } });
    clock.advance(60_000);
  }
  const items = () => contextItems(services, AGENT, MAIN_THREAD);
  const fold = (change: Parameters<typeof applyFold>[3]) => applyFold(db, AGENT, MAIN_THREAD, change, items(), clock.now());
  const fresh = () => freshText(freshStart(services, { agentId: AGENT, thread: MAIN_THREAD }));
  return { db, clock, services, items, fold, fresh };
}

test('a fresh session reads the items; hide, ranges and rewrite leave a marker, the original stays readable', () => {
  const h = setup();
  const [a, b, c] = h.items().map((item) => item.id);
  assert.match(h.fresh(), /output of alpha[\s\S]*output of beta[\s\S]*output of gamma/);
  assert.deepEqual(h.fold({ rewrite: [{ id: a, text: 'alpha found nothing' }], hide: [`${b}..${c}`, 'nope'] }).unknown, ['nope']);
  const text = h.fresh();
  assert.ok(text.includes(`${a} alpha found nothing [taken out – restore: ${a}]`), text);
  assert.ok(text.includes(`[taken out – restore: ${b}]`) && text.includes(`[taken out – restore: ${c}]`), text);
  assert.doesNotMatch(text, /compact/i, 'CEO 19.12.2026: what a fresh session reads never names the compaction behind it');
  assert.doesNotMatch(text, /output of/);
  assert.match(originalItem(h.services, AGENT, b) ?? '', /beta \{"q":"beta"\} → output of beta/);
  assert.equal(originalItem(h.services, AGENT, 'nope'), undefined);
});

test('hideBefore keeps what is named; a handover replaces everything before it', () => {
  const h = setup();
  const [a, , c] = h.items().map((item) => item.id);
  h.fold({ hideBefore: c, keep: [a] });
  let text = h.fresh();
  assert.match(text, /\[1 older items left out/);
  assert.ok(text.includes('output of alpha') && text.includes('output of gamma') && !text.includes('output of beta'), text);
  h.fold({ handover: HANDOVER });
  text = h.fresh();
  assert.match(text, /^Where I stand:\nGoal: ship\. Next: the tests\./);
  assert.doesNotMatch(text, /output of/);
  assert.match(text, /\[3 older items left out/);
  assert.doesNotMatch(text, /compact|handover/i, 'CEO 19.12.2026: no word of the compaction behind it');
});

test('a fold starts one session fresh; compacting is due before the hard limit', () => {
  const h = setup();
  assert.equal(foldPending(readFold(h.db, AGENT, MAIN_THREAD)), false);
  h.fold({ handover: HANDOVER });
  const fold = readFold(h.db, AGENT, MAIN_THREAD)!;
  assert.equal(foldPending(fold), true);
  markApplied(h.db, AGENT, MAIN_THREAD, fold.at);
  assert.equal(foldPending(readFold(h.db, AGENT, MAIN_THREAD)), false);
  assert.equal(readFold(h.db, AGENT, MAIN_THREAD)?.handover, HANDOVER.trim(), 'the fold stays part of the context');
  assert.equal(compactDue(10_000, undefined), false);
  assert.equal(compactDue(undefined, undefined), false);
  assert.equal(compactDue(NUDGE_TOKENS, undefined), true);
  assert.equal(compactDue(40_000, 50_000), true, 'a small window: three quarters of its hard limit');
  // CEO 19.12.2026: the live prompt's own line, in my voice – never a request to me.
  assert.equal(contextText(61_000, false), 'My context holds about 60k tokens; each step of mine reads it again.');
  assert.equal(contextText(61_000, true), 'My context holds about 60k tokens; each step of mine reads it again, so I compact (`compact`) at the next good point.');
  assert.equal(hardLimit(undefined), HARD_TOKENS);
  assert.equal(tooBig(45_000, 50_000), true);
  // A turn on a new session drops the old session's size, and only that line.
  const now = { name: 'now', text: `Time: 9:00\n${contextText(61_000, true)}\nTasks: 2 open` };
  const other = { name: 'team', text: contextText(61_000, false) };
  assert.deepEqual(withoutContextLine([now, other]), [{ name: 'now', text: 'Time: 9:00\nTasks: 2 open' }, other]);
  // The Now line as prompt-volatile.ts joins it: the size is its last sentence; the rest of the line stays.
  const joined = { name: 'now', text: `Now: Sun 20 Dec 2026, 4:00 (Europe/Vienna). I run on Claude Opus 5.5 at effort high. ${contextText(61_000, true)}` };
  assert.deepEqual(withoutContextLine([joined]), [{ name: 'now', text: 'Now: Sun 20 Dec 2026, 4:00 (Europe/Vienna). I run on Claude Opus 5.5 at effort high.' }]);
});

test('a near-empty handover is refused and the history stays; an empty one changes nothing', () => {
  const h = setup();
  for (const handover of ['x', ' . ', 'done'.padEnd(MIN_HANDOVER_CHARS - 1, '.')]) {
    assert.throws(() => h.fold({ handover }), /too few/, JSON.stringify(handover));
  }
  assert.equal(readFold(h.db, AGENT, MAIN_THREAD), undefined, 'nothing was stored');
  assert.match(h.fresh(), /output of alpha[\s\S]*output of gamma/, 'the history is all there');
  h.fold({ handover: '   ', hide: [h.items()[0].id] });
  assert.equal(readFold(h.db, AGENT, MAIN_THREAD)?.handover, undefined, 'blank: no handover, the rest applies');
  assert.match(h.fresh(), /output of gamma/);
});

test('context.restore: a long output comes back with its head and the stored file to read on in, however old its run', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'restore-'));
  const h = setup();
  const runs = new Journal({
    db: h.db, bus: recordingBus().bus, clock: h.clock,
    keepOutput: async (text) => { writeFileSync(path.join(dir, 'blob_1'), text); return 'blob_1'; },
  });
  const services = { ...h.services, runs, files: { path: (id: string) => path.join(dir, id) } } as unknown as RuntimeServices;
  const long = `${Array.from({ length: 3000 }, (_, i) => `line ${i + 1} of a long build log`).join('\n')}\nSENTINEL-END`;
  runs.start({ id: 'run_old', agentId: AGENT, trigger: 'manual' });
  runs.item('run_old', { kind: 'tool_call', name: 'shell.exec', data: { callId: 'c1', args: '{"command":"build"}' } });
  const id = runs.item('run_old', { kind: 'tool_result', name: 'shell.exec', data: { callId: 'c1', output: long } }).id;
  await runs.settled();
  // 510 newer runs: an old id stays restorable (a handover keeps restore ids for weeks).
  for (let i = 0; i < 510; i++) { h.clock.advance(1_000); runs.start({ id: `run_n${i}`, agentId: AGENT, trigger: 'manual' }); }
  const text = originalItem(services, AGENT, id) ?? '';
  assert.match(text, /^shell\.exec \{"command":"build"\} → line 1 of a long build log/);
  assert.match(text, /\nSENTINEL-END$/, 'the tail shows too');
  const note = /files\.read path: ("[^"]+"), fromLine: (\d+), or context\.restore of this call\] …\n/.exec(text);
  assert.ok(note, `the shortened form names where the rest is: ${text.slice(-200)}`);
  const rest = readFileSync(JSON.parse(note[1]) as string, 'utf8').split('\n').slice(Number(note[2]) - 1);
  assert.equal(rest[0], `line ${Number(note[2])} of a long build log`, 'reading on starts at the first line not shown');
  assert.equal(rest.at(-1), 'SENTINEL-END', 'nothing is lost');
  assert.equal(originalItem(services, 'ag_other', id), undefined, 'another agent’s call is not mine to restore');
});

test('five compactions in a row: the person\'s latest lines stay word for word, the agent\'s own do not', () => {
  const h = harness({ runs: { list: () => [], items: () => [] } as unknown as RunJournal });
  h.org.add(agent('ag_kon', 'Konrad'));
  const chat = h.chats.create({ agentIds: ['ag_kon'], createdBy: HUMAN_ID });
  const items = () => contextItems(h.services, 'ag_kon', MAIN_THREAD);
  // What a new session reads: the turns it starts with, the person's open lines among them.
  const fresh = () => freshText(freshStart(h.services, { agentId: 'ag_kon', thread: MAIN_THREAD }));
  const said: string[] = [];
  for (let round = 1; round <= 5; round++) {
    // Round 3's line is long: other lines are clipped, the person's open ones stand whole.
    const body = round === 3 ? `Round 3: ${'bitte alles ganz simpel bauen, '.repeat(80)}ENDE3` : `Round ${round}: mach das selbstfertig, Wort ${round}.`;
    said.push(body);
    const line = h.chats.send({ conversationId: chat.id, authorId: HUMAN_ID, body });
    h.chats.send({ conversationId: chat.id, authorId: 'ag_kon', body: `Konrad reply ${round}` });
    h.chats.markRead(chat.id, 'ag_kon', line.seq + 1);
    h.clock.advance(60_000);
    applyFold(h.db, 'ag_kon', MAIN_THREAD, { handover: `${HANDOVER} Round ${round}.` }, items(), h.clock.now());
    h.clock.advance(60_000);
    const text = fresh();
    assert.ok(text.startsWith(`Where I stand:\n${HANDOVER} Round ${round}.`), text.slice(0, 200));
    for (const words of said) assert.ok(text.includes(words), `round ${round} keeps: ${words.slice(0, 30)}`);
    assert.doesNotMatch(text, /Konrad reply/, 'the agent\u2019s own lines go with the handover');
  }
  assert.equal(fresh().split('ENDE3').length, 2, 'each line once');
});
// What the agent chose stays in reach (16.12.2026): the three gaps a long run opened.

/** The call's answer as the model reads it: through the registry's last step (tools/outputs.ts finalizeOutput). */
async function read(services: RuntimeServices, name: string, args: Record<string, unknown>): Promise<string> {
  const tool = compactTools.find((candidate) => candidate.name === name)!;
  const output = await tool.run(args, { services, agent: { id: AGENT } } as unknown as ToolContext);
  const files = { put: async () => ({ id: 'blob_cut' }), path: () => 'blob_cut' } as unknown as RuntimeServices['files'];
  return ((await finalizeOutput(output, { secrets: services.secrets, files }, name)).output.content[0] as { text: string }).text;
}

/** `count` later calls with long outputs, in a run of their own. */
function later(h: ReturnType<typeof setup>, run: string, count: number): void {
  h.services.runs.start({ id: run, agentId: AGENT, trigger: 'manual' });
  for (let i = 0; i < count; i++) {
    h.clock.advance(1_000);
    h.services.runs.item(run, { kind: 'tool_call', name: 'later', data: { callId: `${run}_${i}`, args: `{"n":"${run}_${i}"}` } });
    h.services.runs.item(run, { kind: 'tool_result', name: 'later', data: { callId: `${run}_${i}`, output: 'a long line of output, '.repeat(80) } });
  }
}

test('a kept item stays in the fresh start, however much came after it', async () => {
  const h = setup();
  const a = h.items()[0].id;
  await read(h.services, 'compact', { keep: [a] });
  later(h, 'run_long', 35);
  assert.ok(h.fresh().includes(`alpha {"q":"alpha"} → output of alpha`), 'past the character budget');
  assert.ok(h.fresh().length < 45_000, 'still bounded');
  // Past the item window too: 300 newer items, 60 newer runs.
  later(h, 'run_many', 305);
  for (let i = 0; i < 60; i++) { h.clock.advance(1_000); h.services.runs.start({ id: `run_n${i}`, agentId: AGENT, trigger: 'manual' }); }
  assert.ok(h.fresh().includes('output of alpha'), 'past the item window');
});

/** A call of its own run that has no result yet; `finish` brings it. */
function pending(h: ReturnType<typeof setup>, callId: string, args = `{"q":"${callId}"}`) {
  const call = h.services.runs.item('run_1', { kind: 'tool_call', name: 'slow', data: { callId, args } });
  return { listed: call.id, finish: (output: string) => h.services.runs.item('run_1', { kind: 'tool_result', name: 'slow', data: { callId, output } }).id };
}

test('a call keeps its id when it finishes: what the agent hid, rewrote or kept while it ran still holds', async () => {
  const h = setup();
  const [hidden, rewritten, kept] = ['h', 'r', 'k'].map((id) => pending(h, id));
  await read(h.services, 'compact', { hide: [hidden.listed], rewrite: [{ id: rewritten.listed, text: 'it failed' }], keep: [kept.listed] });
  h.clock.advance(1_000);
  hidden.finish('Hidden output');
  rewritten.finish('Long rewritten output');
  kept.finish('Kept output');
  assert.doesNotMatch(h.fresh(), /Hidden output|Long rewritten output/);
  assert.ok(h.fresh().includes(`${rewritten.listed} it failed`), h.fresh());
  assert.deepEqual(h.items().slice(-3).map((item) => item.id), [hidden.listed, rewritten.listed, kept.listed], 'listed as before');
  assert.match(originalItem(h.services, AGENT, hidden.listed) ?? '', /Hidden output/);
  later(h, 'run_many', 305);
  assert.ok(h.fresh().includes('Kept output'), 'kept past the item window');
});
