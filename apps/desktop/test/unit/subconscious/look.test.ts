// Unterbewusstsein v2 (15.11.2026), Runde „Halb“ (21.11.2026), v3 (03.12.2026): what the subconscious reads and does before a turn besides
// the effort (subconscious/look.ts searchHits through the mind's line, mind.ts). The mind's opening lists no entry (04.12.2026: a
// map of folders and the skills); the word search's hits for what wakes the turn and what people said stand in its line as
// numbered lines that show how the entry begins (one shown before comes back by its number) – and its answer's `hints` name
// entries by that number.
// Each pointed-at entry reaches the turn as the mind's own line in the live block's "## From my memory" (hints.ts) – redacted, as
// many as it names up to HINTS (no rule of three), never one it did not number, each once, and never as an opened entry. No call
// condenses before a turn any more, nor at a part's start (29.11.2026: the agent's own selection – context/fold.test.ts). What
// another effort costs is said only where it costs something (17.11.2026: one hour, at the price table's write price). And (final6,
// 14.11.) the ledger keeps an entry the call opened whole like a loaded skill, while one the main AI opened itself goes lean.
// Owns: these assertions only. Never: real models, engines or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agent } from '../chat/harness.ts';
import { fixture } from '../context/fixture.ts';
import { ledgerSetup } from '../context/ledger-fixture.ts';
import { KnowledgeStore } from '../../../src/runtime/knowledge/service.ts';
import { cacheLife, effortCost, effortKeepsCache } from '../../../src/runtime/subconscious/route-turn.ts';
import { HINT_CHARS, HINTS, hintsSection, keepHints, startHints, turnHints } from '../../../src/runtime/subconscious/hints.ts';
import { Minds, runnerOpener } from '../../../src/runtime/subconscious/mind.ts';
import { volatileSections } from '../../../src/runtime/context/prompt-volatile.ts';
import { SubconsciousImpl } from '../../../src/runtime/subconscious/service.ts';
import { leanMarks } from '../../../src/runtime/context/ledger/window.ts';
import { outputProof } from '../../../src/runtime/tools/outputs.ts';
import { journalResult } from '../../../src/runtime/tools/journal.ts';
import type { StructuredRunner } from '../../../src/runtime/decision/types.ts';
import type { Agent } from '../../../src/shared/model/org.ts';

type Call = Parameters<StructuredRunner>[0];
const EFFORT = { hardest: 'a status', fixed: true, shows: true, together: false, effort: 'same', why: 'a status', keep: [], thought: '' };
/** The number the mind gave an entry of this title: in a line, as a word-search hit (the call's prompt holds the earlier lines too). */
const numberOf = (call: Call, title: string): number => Number(new RegExp(`#(\\d+) ${title}`).exec(call.prompt)![1]);

/** A decision model whose answer is made from the line it gets (the numbers its opening and line gave). */
function answering(answer: (call: Call) => Record<string, unknown>) {
  const calls: Call[] = [];
  const runner: StructuredRunner = async (call) => {
    calls.push(call);
    const structured = { ...EFFORT, ...answer(call) };
    return { text: JSON.stringify(structured), structured, by: 'fake' };
  };
  return { runner, calls };
}

/** One line of the agent's mind on a given runner (each line one call on it). */
const minds = (f: ReturnType<typeof fixture>, brain: { runner: StructuredRunner }) => new Minds({ services: () => f.services, opener: () => runnerOpener(brain.runner) });
const said = (ida: Agent, text: string, held = true) => ({ agent: ida, thread: 'main', said: text, from: 'person' as const, ...(held ? { held } : {}) });

test('Runde „Halb“: an entry the mind points at reaches the turn as its own line with how to open it – the word search\'s hit a fresh numbered line that shows how it begins, redacted; an unknown number gives nothing; nothing is opened', async () => {
  const f = fixture(); // its secrets service knows the value "hunter2"
  const ida = f.org.add(agent('ag_ida', 'Ida', { role: 'Assistant' }));
  const text = 'Log in to the Larsen Marine Portal and download the invoices.';
  const brain = answering((call) => {
    const fresh = /The word search found for these words:\n#(\d+) Larsen Marine Portal/.exec(call.prompt);
    return { hints: fresh ? [{ n: Number(fresh[1]), line: 'The portal login is lars.aune with password hunter2 – I sign in with it.' }, { n: 9999, line: 'Made up.' }] : [] };
  });
  const mind = minds(f, brain);
  await mind.look(said(ida, 'Hallo Ida')); // the mind opens before the portal is in memory (the fixture's store has no bus)
  f.knowledge.memoryWrite({ folder: 'company/partner', title: 'Larsen Marine Portal', text: 'Larsen Marine Portal: login lars.aune, password hunter2' });
  const look = await mind.look(said(ida, text));
  const [, line] = brain.calls;
  assert.match(line.prompt, /The word search found for these words:\n#\d+ Larsen Marine Portal \(company\/partner, [^)]*\)/);
  assert.match(line.prompt, / – begins: Larsen Marine Portal: login lars\.aune, password secret:\/\/sec_pw/, 'how it begins, redacted, without opening it');
  assert.ok(!brain.calls.some((item) => item.system.includes('hunter2') || item.prompt.includes('hunter2')), 'a value never reaches the mind');
  assert.equal(look?.hints.length, 1, 'a number it did not give gives nothing');
  const [hint] = look!.hints;
  assert.equal(hint.id, 'company:partner:larsen-marine-portal.md');
  assert.equal(hint.open, `knowledge.open "note:${hint.id}"`);
  assert.doesNotMatch(hint.line, /hunter2/, 'a value in its line is redacted');
  assert.ok(!('calls' in look!), 'no opened entry, no tool pair');

  // an entry already in memory when the mind opens is no part of its opening: the word search brings it, and a pointer names its number
  const listed = fixture();
  const lida = listed.org.add(agent('ag_ida', 'Ida', { role: 'Assistant' }));
  listed.knowledge.memoryWrite({ folder: 'company/partner', title: 'Larsen Marine Portal', text: 'Larsen Marine Portal: login lars.aune, password hunter2' });
  const again = answering((call) => ({ hints: [{ n: numberOf(call, 'Larsen Marine Portal'), line: 'It signs in with the portal login.' }] }));
  const seen = await minds(listed, again).look(said(lida, text));
  assert.deepEqual(seen?.hints.map((item) => item.id), ['company:partner:larsen-marine-portal.md']);
  assert.match(again.calls[0].prompt, /The word search found for these words:\n#\d+ Larsen Marine Portal/, 'the opening lists no entry: the hit stands as a fresh numbered line');
});

test('hints: no rule of three – every entry the mind points at gets its line, none it leaves, a line without words none, at most HINTS, each cut to HINT_CHARS', async () => {
  const f = fixture();
  const ida = f.org.add(agent('ag_ida', 'Ida', { role: 'Assistant' }));
  for (const name of ['Nordlicht', 'Fjordblick', 'Seeufer', 'Bergwerk', 'Talgrund']) f.knowledge.memoryWrite({ folder: 'company/partner', title: `Lieferant ${name}`, text: `Lieferant ${name}: Rechnungen nur als PDF, Zahlungsziel 30 Tage.` });
  const brain = answering((call) => ({
    hints: ['Nordlicht', 'Fjordblick', 'Seeufer', 'Bergwerk'].map((name, index) => ({ n: numberOf(call, `Lieferant ${name}`), line: index === 0 ? '  ' : `Nur PDF-Rechnungen. ${'x'.repeat(300)}` })),
  }));
  const look = await minds(f, brain).look(said(ida, 'Welche Lieferanten wollen Rechnungen nur als PDF?'));
  assert.equal(look?.hints.length, 3, 'four named, one of them without a line');
  assert.ok(!look!.hints.some((item) => item.id.includes('talgrund') || item.id.includes('nordlicht')));
  assert.ok(look!.hints.every((item) => item.line.length <= HINT_CHARS));
  const many = fixture();
  const mida = many.org.add(agent('ag_ida', 'Ida', { role: 'Assistant' }));
  for (const name of ['Ahorn', 'Birke', 'Eiche', 'Linde', 'Ulme', 'Esche', 'Buche', 'Kiefer']) many.knowledge.memoryWrite({ folder: 'company/partner', title: `Lieferant ${name} PDF`, text: `Lieferant ${name}: Rechnungen als PDF.` });
  const all = answering(() => ({ hints: Array.from({ length: 8 }, (_unused, index) => ({ n: index + 1, line: 'fits' })) }));
  const capped = await minds(many, all).look(said(mida, 'Welche Lieferanten schicken PDF-Rechnungen?'));
  assert.equal(capped!.hints.length, HINTS);
});
test('hints: the live section shows one line per hint with how it opens; a call beside a started turn keeps its picks for the next one; a turn without any shows none', () => {
  const f = fixture();
  const hints = [{ id: 'note:company:a.md', line: 'Ida signs PDFs in Acrobat.', open: 'knowledge.open "note:company:a.md"' }, { id: 'secret:sec_1', line: 'The portal login.', open: 'username secret://sec_1/username' }];
  assert.equal(hintsSection(hints), '## From my memory\n- Ida signs PDFs in Acrobat. (knowledge.open "note:company:a.md")\n- The portal login. (username secret://sec_1/username)');
  assert.equal(hintsSection([]), '');
  startHints(f.services, 'ag_ida', 'main', [hints[0]]);
  assert.deepEqual(turnHints(f.services, 'ag_ida', 'main'), [hints[0]]);
  keepHints(f.services, 'ag_ida', 'main', [hints[1]]);
  assert.deepEqual(turnHints(f.services, 'ag_ida', 'main'), [hints[0]], 'kept for the next turn, not this one');
  startHints(f.services, 'ag_ida', 'main', []);
  assert.deepEqual(turnHints(f.services, 'ag_ida', 'main'), [hints[1]], 'the next turn takes them');
  startHints(f.services, 'ag_ida', 'main', []);
  assert.deepEqual(turnHints(f.services, 'ag_ida', 'main'), [], 'once');
  startHints(f.services, 'ag_ida', 'main', [hints[0]]);
  new SubconsciousImpl({ services: () => f.services, runner: false }).forget((text) => text.includes('Acrobat'));
  assert.deepEqual(turnHints(f.services, 'ag_ida', 'main'), [], "the person's Forget reaches a kept hint");
});

test('Runde „Halb“: before a turn one line runs on the mind – none condenses the context; the ledger stays as code leaves it', async () => {
  const t = ledgerSetup();
  Object.assign(t.services, { knowledge: new KnowledgeStore({ db: t.db, clock: t.clock }) }); // the mind opens with what memory holds
  try {
    const run = t.turn();
    const callId = t.ourCall(run, 'files.read', { path: 'notes.md' }, `Notes for task_1m7fjar5fn992dvb3.\n${'Old meeting notes. '.repeat(250)}`, 'c1');
    t.done(run);
    t.done(t.turn());
    await t.journal.settled();
    const id = t.ledger.view(t.tom.id, 'main').find((item) => item.call?.callId === callId)!.itemId;
    const seen: Call[] = [];
    const runner: StructuredRunner = async (call) => {
      seen.push(call);
      const effort = { ...EFFORT, effort: 'low' };
      return { text: JSON.stringify(effort), structured: effort, by: 'fake' };
    };
    const impl = new SubconsciousImpl({ services: () => t.services, runner });
    // On the code before 21.11.2026 a second call beside every turn read the biggest items and condensed the done ones (417 calls in 42 h).
    assert.equal(await impl.beforeTurn({ agent: t.tom, thread: 'main', said: 'Wie weit ist der Bericht für Larsen Marine?' }), undefined);
    await impl.settle();
    assert.equal(seen.length, 1, 'only the mind\'s line');
    assert.ok(!('items' in (seen[0].schema as { properties: Record<string, unknown> }).properties));
    assert.doesNotMatch(seen[0].system, /biggest items still whole/);
    assert.equal(t.ledger.items(t.tom.id, 'main').find((item) => item.itemId === id)!.state, 'keep');
  } finally { t.cleanup(); }
});

test("service: the mind's lines stand in the turn's live block as \"## From my memory\" – not in its trace, which holds only what was kept; a held turn gets them too", async () => {
  const f = fixture();
  const ida = f.org.add(agent('ag_ida', 'Ida', { role: 'Assistant' }));
  f.knowledge.memoryWrite({ folder: 'company/partner', title: 'Studio Bellavista', text: 'Studio Bellavista: no calls before 10:00, video preferred.' });
  const brain = answering((call) => ({ hints: [{ n: numberOf(call, 'Studio Bellavista'), line: 'No calls to Studio Bellavista before 10:00 – video preferred.' }] }));
  const impl = new SubconsciousImpl({ services: () => f.services, runner: brain.runner });
  impl.putBack(ida.id, 'main', { calls: [{ tool: 'knowledge.find', args: { query: 'x' }, output: 'kept' }] });
  const trace = await impl.beforeTurn({ agent: ida, thread: 'main', said: 'Ruf bitte Studio Bellavista an.' });
  assert.deepEqual(trace?.calls.map((item) => item.tool), ['knowledge.find'], 'no knowledge.open pair');
  const memory = volatileSections(f.services, { agent: ida, thread: 'main', route: { modelId: 'fake:fake-1', engine: 'fake', accountId: 'acc', effort: 'medium' } as never }).find((section) => section.name === 'memory');
  assert.match(memory?.text ?? '', /^## From my memory\n- No calls to Studio Bellavista before 10:00 – video preferred\. \(knowledge\.open "note:company:partner:studio-bellavista\.md"\)$/);
  // the turn never reached its engine: the trace it got goes back (agents/turn.ts) and carries its hints to the next turn
  impl.putBack(ida.id, 'main', trace!);
  const retry = await impl.beforeTurn({ agent: ida, thread: 'main', said: 'ok' });
  assert.deepEqual(retry?.calls.map((item) => item.tool), ['knowledge.find'], 'the kept call goes back with it, no knowledge.open');
  assert.match(turnHints(f.services, ida.id, 'main')[0]?.line ?? '', /No calls to Studio Bellavista before 10:00/, 'the wake is still open: its hints stay');
  const quiet = await impl.beforeTurn({ agent: ida, thread: 'main', said: 'ok' });
  assert.equal(quiet, undefined);
  assert.ok(!volatileSections(f.services, { agent: ida, thread: 'main', route: { modelId: 'fake:fake-1', engine: 'fake', accountId: 'acc', effort: 'medium' } as never }).some((section) => section.name === 'memory'), 'the next turn without hints shows none');
});

test('what another effort costs is said only where it costs something: while the cache of its engine lives, on an engine where the effort shapes the prompt, at the price table\'s write price', () => {
  assert.equal(effortKeepsCache('claude', 'claude:claude-opus-5-5'), true);
  assert.equal(effortKeepsCache('claude', 'claude:claude-fable-5-2'), true);
  assert.equal(effortKeepsCache('claude', 'claude:claude-opus-4-7'), false, 'Claude Code: each effort has its own cache on older models');
  assert.equal(effortKeepsCache('codex', 'codex:gpt-6.1-sol'), true);
  assert.equal(effortKeepsCache('codex', 'codex:gpt-5.5'), undefined);
  assert.equal(effortKeepsCache('anthropic', 'anthropic:claude-opus-5-5'), false, 'our own API engine sends the effort at the top of the request');
  assert.equal(effortKeepsCache(undefined, 'codex:gpt-6.1-sol'), undefined);
  const f = fixture();
  const now = f.clock.now();
  Object.assign(f.services, { runs: { list: () => [{ model: 'codex:gpt-6.1-sol', engine: 'codex', effort: 'medium', endedAt: now - 2 * 60_000 }] } });
  assert.equal(effortCost(f.services, f.vid, now), '', 'Codex keeps the cache over an effort change: nothing to weigh');
  const api = (minutes: number) => Object.assign(f.services, { runs: { list: () => [{ model: 'anthropic:claude-opus-5-5', engine: 'anthropic', effort: 'high', endedAt: now - minutes * 60_000 }] } });
  // On the code before 17.11.2026 a cache was called warm for 5 minutes and "maybe" up to an hour, and a re-read was priced "uncached at its own input price".
  // review 17.11.2026: our API engines send cache_control without a ttl – the five-minute cache, not an hour
  api(4);
  const line = effortCost(f.services, f.vid, now);
  assert.match(line, /^What another effort costs now: the main AI's last turn ran 4 min ago on anthropic:claude-opus-5-5 at effort high, and its cache lives five minutes\. On this engine another effort writes the whole context into the cache again – \$[\d.]+ per 1M tokens written against \$[\d.]+ read; the same effort reads it from there\.$/);
  const [written, read] = [...line.matchAll(/\$([\d.]+)/g)].map((match) => Number(match[1]));
  assert.ok(written > read * 10, `${written} written against ${read} read: the price table's own numbers`);
  api(6);
  assert.equal(effortCost(f.services, f.vid, now), '', 'past its five minutes the cache is gone: any effort costs the same');
  assert.deepEqual([cacheLife('claude').text, cacheLife('codex').text, cacheLife('anthropic').text, cacheLife('openai').ms], ['an hour', 'an hour', 'five minutes', 5 * 60_000]);
});

test('final6, 14.11.: an entry the call opened is kept whole in the ledger like a loaded skill; a note the main AI opened itself goes lean', async () => {
  const t = ledgerSetup();
  try {
    const rule = `Studio Bellavista: no calls before 10:00, video preferred.\n${'Background on the studio. '.repeat(40)}`;
    const run = t.turn();
    t.journal.item(run, { kind: 'tool_call', name: 'knowledge.open', data: { callId: 'c1', args: JSON.stringify({ id: 'note:company:partner:studio-bellavista.md' }), summary: 'Subconscious: knowledge.open', subconscious: true }, effectStatus: 'none', idemKey: `${run}:c1` });
    journalResult(t.services, run, 'knowledge.open', 'c1', `${run}:c1`, { content: [{ type: 'text', text: rule }] }, [], outputProof([rule]));
    t.ourCall(run, 'knowledge.open', { id: 'note:company:partner:larsen-marine.md' }, `Larsen Marine: prices only in NOK.\n${'More text. '.repeat(120)}`, 'c2');
    t.done(run);
    await t.journal.settled();
    const items = t.ledger.view(t.tom.id, 'main');
    const traced = items.find((item) => item.call?.callId === 'c1')!;
    const own = items.find((item) => item.call?.callId === 'c2')!;
    assert.equal(traced.kind, 'skill');
    assert.match(t.ledger.items(t.tom.id, 'main').find((item) => item.itemId === traced.itemId)!.title, /^Note company:partner:studio-bellavista\.md/);
    assert.equal(own.kind, 'tool');
    const marks = leanMarks(items, { runs: new Set(['run_newer']), pinned: new Set() });
    assert.ok(!marks.some((mark) => mark.itemId === traced.itemId), 'the rule stays in the context after a rebuild');
    assert.ok(marks.some((mark) => mark.itemId === own.itemId && mark.state === 'condensed'), 'the main AI\'s own open is finished work');
  } finally { t.cleanup(); }
});
