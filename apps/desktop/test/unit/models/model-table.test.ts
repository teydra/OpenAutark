// The model table (scripts/model-priors/table.mts, sources.mts) on recorded answers: names meet only exactly, a source
// that fails or changes shape leaves its last good figures in place, one source says so, AA's index comes through
// OpenRouter and no value rests on it alone, each skill one vote, each cost column one test's own figures, and which
// effort step earns a note. Arena, Epoch and LLMBenchmark rows are small credited excerpts, the values of the others are
// invented (scripts/model-priors/table-fixture/README.md). No network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { BLENDED, buildTable, chooseAnswers, currentRows, fitLine, guideText, main, readLast, tableText } from '../../../../../scripts/model-priors/table.mts';
import type { Got, Row, Used } from '../../../../../scripts/model-priors/table.mts';
import { AA_LIST_LICENCE, AA_VIA, FETCH, fetchText, RETRY, readAaVia, SOURCE_IDS, SOURCES } from '../../../../../scripts/model-priors/sources.mts';
import type { Answer, Answers, Figure, Get, SourceId } from '../../../../../scripts/model-priors/sources.mts';
import { tempDir } from '../store/helpers.ts';

const SCRIPT = path.resolve(import.meta.dirname, '../../../../../scripts/model-priors/table.mts');
const FIXTURE = path.resolve(import.meta.dirname, '../../../../../scripts/model-priors/table-fixture');
const recorded = (name: string) => readFileSync(path.join(FIXTURE, name), 'utf8');
const row = (rows: readonly Row[], name: string) => {
  const found = rows.filter((entry) => entry.name === name);
  assert.equal(found.length, 1, `${name} stands once in the table`);
  return found[0];
};
const near = (actual: number | undefined, expected: number, within: number, what: string) => assert.ok(Math.abs((actual ?? NaN) - expected) < within, `${what}: ${actual}, not ${expected}`);
/** No key: AA's index from OpenRouter's public list, as a run without the repo secret reads it. */
const NO_KEY = { OPENROUTER_API_KEY: '' };

/** The scores of Nova 1 … Nova 20 in one source. */
const novas = (score: (index: number) => number): Figure[] => Array.from({ length: 20 }, (_, index) => ({ name: `Nova ${index + 1}`, score: score(index + 1) }));
/** Twenty models on which Arena and Epoch follow AA exactly: aa = 30 + 100 × arena = 2 × epoch − 280. */
const even = () => ({
  arena: { date: '2026-12-18', figures: novas((index) => index / 100) },
  epoch: { date: '2026-12-17', figures: novas((index) => 155 + index / 2) },
  aa: { date: '2026-12-19', figures: novas((index) => 30 + index) },
});
const usedOf = (input: Answers, lastGood?: SourceId) => Object.fromEntries(SOURCE_IDS.map((id) => [id, { answer: input[id], lastGood: id === lastGood }])) as Record<SourceId, Used>;

test('one command builds the table from recorded answers without network', () => {
  const { dir, cleanup } = tempDir('model-table-');
  try {
    const offline = 'data:text/javascript,globalThis.fetch=()=>{console.error("NETWORK");process.exit(9)}';
    const run = spawnSync(process.execPath, ['--import', offline, SCRIPT, '--recorded', FIXTURE, '--out', dir], { encoding: 'utf8', env: { ...process.env, ...NO_KEY } });
    assert.equal(run.status, 0, run.stderr);
    assert.deepEqual(readdirSync(dir).sort(), ['lines.md', 'report.md', 'table-all.md', 'table.json', 'table.md']);
    const text = readFileSync(path.join(dir, 'table.md'), 'utf8');
    assert.match(text, /^\| Claude Opus 5\.5 \| \d+ \(max\), \d+ \(high\), \d+ \(medium\), \d+ \(low\) \| \d+ \| 4 \(AA, Epoch, Arena, DeepSWE\) \| high \$2\.41 · max \$7\.60 \| high \$1\.50 \| low \$2\.10 · medium \$4\.00 · high \$7\.58 · max \$18\.25 \| high \$2\.27 \| max \$23\.08 \| 1511 \(high\) \| none \| high → max: \+6 points for 3\.2× the cost in Arena, better value than usual \(DeepSWE: usual\) \|$/m, "each effort its own scores; each cost column one test's own figures at its own efforts");
    assert.doesNotMatch(text, /~\$|worked out from/, 'no cost filled in from another test');
    assert.ok(text.includes('Left out, as fewer than a quarter of these models have a figure there: Cost per solved task, LLMBenchmark (0 of 18).'), 'a column that covers almost none of the rows is dropped and named');
    assert.doesNotMatch(text, /^\| Claude Opus 4\.8 \|/m, 'no cost measured: not in the short table');
    const all = readFileSync(path.join(dir, 'table-all.md'), 'utf8');
    assert.match(all, /^\| Claude Opus 4\.8 \| \d+ \| \d+ \| 2 \(AA, Epoch\) \| – \| – \| – \| – \| – \| – \| none \|  \|$/m, 'what nobody measured stays empty; first on no Arena board: "none"');

    const built = JSON.parse(readFileSync(path.join(dir, 'table.json'), 'utf8')) as Record<string, unknown> & { $source: string; rows: Row[]; sources: object; usualStep: object; notes: Record<string, string>; listed: { models: unknown[] } };
    assert.equal('aa' in built.sources, false, "AA's answer is not kept: it has no last good one");
    assert.deepEqual(Object.keys(built).filter((key) => /^aa/i.test(key)), ['aaDigest'], 'of AA only a digest of the answer the table was built from');
    assert.equal('aa' in built.usualStep, false);
    assert.ok(built.listed.models.length > 20 && built.notes.claudeopus56, "OpenRouter's public list is kept for a run that cannot read it, and the texts made with it stand beside the rows");
    assert.ok(built.rows.some((entry) => entry.scaled?.arena !== undefined) && built.rows.every((entry) => !entry.scaled || !('aa' in entry.scaled)), "each open source on AA's scale, AA's own figure not");
    assert.ok(built.rows.some((entry) => entry.sources.includes('aa')), 'AA counts inside the averages');
    assert.ok(built.rows.every((entry) => entry.sources.some((id) => id !== 'aa')), 'no row rests on AA alone');
    assert.ok(built.rows.every((entry) => entry.intelligence === undefined || entry.sources.includes('epoch')), 'no intelligence rests on AA alone');
    assert.ok(built.rows.every((entry) => !/\bAA\b/.test(entry.note ?? '')), 'no note from AA');
    assert.equal(built.rows.some((entry) => entry.name === 'Example Solo'), false, 'a model only AA knows is not in it');
    assert.ok(built.$source.endsWith(BLENDED) && built.$source.includes(`${SOURCES.aa.credit}, 2026-12-19, licence: ${SOURCES.aa.licence}`), built.$source);

    const current = currentRows(built.rows).length;
    assert.ok(current < built.rows.length, 'the fixture has rows the short table leaves out');
    assert.equal(text.match(/^\| .* \(.*, .*\) \|/gm)?.length, Math.min(current, 25));
    assert.match(text, new RegExp(`^The ${Math.min(current, 25)} best of the ${current} models that have two tests or more and a measured cost, each in its newest version; ${built.rows.length} in all: table-all\\.md\\.$`, 'm'));
    assert.ok(text.includes('it says nothing about coding; there the nearest figure is its cost per solved task in SWE-rebench or DeepSWE'), 'lead 1 in the header');
    assert.match(text, /^\| Claude Fable 5\.2 \| .* \| agent; agent capability \(overall and all 3 categories\); .*; text with style control: french \| /m, 'where Arena ranks it first');
    assert.ok(text.includes(`\n- AA: ${SOURCES.aa.credit}, 2026-12-19 – licence: ${SOURCES.aa.licence}\n`), 'AA credited with the licence of the route it came by');
    assert.match(text, /^- Arena rank 1: Arena \(lmarena-ai\), the first places \(field rank\) .*, 2026-12-18, licence: CC BY 4\.0$/m);
    assert.match(readFileSync(path.join(dir, 'lines.md'), 'utf8'), /usual for twice the cost: \d+ points in Arena/);
    const report = readFileSync(path.join(dir, 'report.md'), 'utf8');
    assert.match(report, /^- Only in Arena: DeepSeek-V4\.1-Flash-20261214, MiMo-V2\.6-Flash$/m);
    assert.match(report, /^- Only in SWE-rebench: Kimi K9$/m);
    assert.match(report, /^- Only in DeepSWE: invented-coder$/m);
    assert.doesNotMatch(report, /Only in Artificial Analysis/);
    assert.match(report, /^- rated by AA alone, left out \(no value rests on AA alone\): 1 models – Example Solo$/m);
    assert.doesNotMatch(report.match(/^All together: .*$/m)?.[0] ?? 'none', / in Artificial Analysis [−+]/, "of AA no single value is named: beside the averages it would tell AA's own figure");
  } finally {
    cleanup();
  }
});

test("AA's index comes through OpenRouter: its Data API with a key, else its public list; the key goes into no answer", async () => {
  const aa = readAaVia(recorded('openrouter-aa.json'));
  assert.deepEqual([aa.date, aa.figures.length, aa.skipped, aa.licence], ['2026-12-19', 20, 1, undefined], "one figure per model, OpenRouter's \":free\" copy left out; the Data API's licence is the one SOURCES names");
  assert.deepEqual(aa.figures.find((figure) => figure.name === 'Claude Fable 5.2'), { name: 'Claude Fable 5.2', org: 'anthropic', score: 70 }, 'no "Anthropic: " before the name, the maker from the id, no effort');

  const twenty = novas((index) => 30 + index).map((figure, index) => ({ id: `maker/nova-${index + 1}`, name: `Maker: ${figure.name}`, score: figure.score }));
  const list = (models: unknown, via: unknown = 'models') => JSON.stringify({ via, date: '2026-12-21', models });
  assert.equal(readAaVia(list(twenty)).licence, AA_LIST_LICENCE, 'from the public list: its own licence words');
  assert.equal(readAaVia(list([...twenty, { id: 'maker/nova-1-again', name: 'Nova 1', score: 60 }])).figures.find((figure) => figure.name === 'Nova 1')?.score, 60, 'of one name twice the higher counts');
  const off = readAaVia(list([...twenty, { id: 'maker/x', name: 'X', score: 0 }, { id: 'maker/y', name: 'Y', score: 130 }]));
  assert.deepEqual([off.figures.length, off.skipped], [20, 2], 'a score off the 0–100 scale is no figure');
  assert.throws(() => readAaVia(list(twenty.slice(0, 1))), /Artificial Analysis: only 1 usable rows/);
  assert.throws(() => readAaVia(list(twenty, null)), /no route named/);
  assert.throws(() => readAaVia(list({})), /no list of models/);

  const asked: Array<[string, Record<string, string> | undefined]> = [];
  const serve = (body: unknown): Get => async (url, _bytes, headers) => {
    asked.push([url, headers]);
    return Buffer.from(JSON.stringify(body));
  };
  const scored = (entry: (typeof twenty)[number]) => ({ id: entry.id, name: entry.name, benchmarks: { artificial_analysis: { intelligence_index: entry.score } } });
  const models = { data: [...twenty.map(scored), { ...scored(twenty[0]), id: 'maker/nova-1:free' }, { id: 'maker/plain', name: 'Maker: Plain', benchmarks: {} }] };
  const open = await FETCH.aa(serve(models), NO_KEY);
  assert.deepEqual([asked[0], open.figures.length, open.licence], [[AA_VIA.models, undefined], 20, AA_LIST_LICENCE], 'without a key: the public list, no header');
  await assert.rejects(FETCH.aa(serve({ error: 'down' }), NO_KEY), /no list in OpenRouter's models/);

  asked.length = 0;
  const api = {
    data: twenty.map((entry) => ({ model_permaslug: entry.id, display_name: entry.name, intelligence_index: entry.score })),
    meta: { source: 'artificial-analysis', as_of: '2026-12-20T04:00:00.000Z', citation: 'Source: Artificial Analysis (artificialanalysis.ai) via OpenRouter (openrouter.ai/rankings).' },
  };
  const text = await fetchText('aa', serve(api), { OPENROUTER_API_KEY: ' test-key ' });
  assert.deepEqual(asked[0], [AA_VIA.benchmarks, { Authorization: 'Bearer test-key' }], 'with a key: the Data API');
  assert.ok(!text.includes('test-key'), 'the key goes into the request alone, never into the recorded answer');
  const keyed = readAaVia(text);
  assert.deepEqual([keyed.date, keyed.figures.length, keyed.licence], ['2026-12-20', 20, undefined], "dated by the Data API's as_of");
  assert.match(AA_VIA.benchmarks, /&max_results=100$/, 'the most one answer carries: its default of 50 would cut the list');

  // a lapsed key or a new shape: the public list instead, never the committed table day after day, and the warning names no key
  const said: string[] = [];
  const log = console.log;
  console.log = (line: unknown) => { said.push(String(line)); };
  try {
    const route = (byUrl: Record<string, () => unknown>): Get => async (url, _bytes, headers) => {
      asked.push([url, headers]);
      return Buffer.from(JSON.stringify(byUrl[url]()));
    };
    asked.length = 0;
    const lapsed = await FETCH.aa(route({ [AA_VIA.benchmarks]: () => { throw new Error('HTTP 401 for Bearer test-key'); }, [AA_VIA.models]: () => models }), { OPENROUTER_API_KEY: 'test-key' });
    assert.deepEqual([asked.map(([url, headers]) => [url, Boolean(headers)]), lapsed.figures.length, lapsed.licence], [[[AA_VIA.benchmarks, true], [AA_VIA.models, false]], 20, AA_LIST_LICENCE], 'a failed Data API: the public list, without the key');
    assert.ok(said.length === 1 && said[0].startsWith('::warning::') && said[0].includes('HTTP 401') && !said[0].includes('test-key'), `one warning without the key: ${said.join(' | ')}`);
    const shaped = await FETCH.aa(route({ [AA_VIA.benchmarks]: () => ({ ...api, meta: { source: 'other' } }), [AA_VIA.models]: () => models }), { OPENROUTER_API_KEY: 'test-key' });
    assert.ok(shaped.licence === AA_LIST_LICENCE && /an answer of another shape/.test(said[1] ?? ''), 'an answer of another shape: the public list, warned');
    said.length = 0;
    const full = { ...api, data: Array.from({ length: 100 }, (_, index) => ({ model_permaslug: `maker/m-${index}`, display_name: `M ${index}`, intelligence_index: 20 + index / 2 })) };
    assert.equal((await FETCH.aa(route({ [AA_VIA.benchmarks]: () => full }), { OPENROUTER_API_KEY: 'test-key' })).figures.length, 100);
    assert.ok(said.some((line) => line.startsWith('::warning::') && /100 models, the most one answer carries/.test(line)), 'a full answer is named: the models below it have no AA figure');
  } finally {
    console.log = log;
  }
});

test('a connection that hangs or a server busy for now (503) gets another try, an answer of refusal does not', async (t) => {
  const pause = RETRY.ms;
  RETRY.ms = 0;
  t.after(() => { RETRY.ms = pause; });
  let calls = 0;
  const serve = (replies: Array<() => Response>) => {
    calls = 0;
    t.mock.method(globalThis, 'fetch', async () => replies[Math.min(calls++, replies.length - 1)]());
  };
  const hangs = (): Response => { throw new Error('aborted due to timeout'); };
  serve([hangs, () => new Response(recorded('votes.json'))]);
  assert.equal((await FETCH.votes()).figures.length, 22);
  assert.equal(calls, 2);
  serve([hangs]);
  await assert.rejects(FETCH.epoch(), /timeout/);
  assert.equal(calls, 3);
  serve([() => new Response('later', { status: 503 })]);
  await assert.rejects(FETCH.arena(), /HTTP 503/);
  assert.equal(calls, 3);
  serve([() => new Response('later', { status: 503 }), () => new Response(recorded('votes.json'))]);
  assert.equal((await FETCH.votes()).figures.length, 22);
  assert.equal(calls, 2);
  serve([() => new Response('no', { status: 403 })]);
  await assert.rejects(FETCH.arena(), /HTTP 403/);
  assert.equal(calls, 1);
});

test('a source that is down, shrunk, older or no longer follows the others leaves its last good answer in use; AA has none', () => {
  const { aa: _, ...last } = even(); // table.json keeps no answer of AA
  const fresh = (change: Partial<Record<SourceId, Got>>) => {
    const now: Answers = even();
    return { ...Object.fromEntries(SOURCE_IDS.map((id) => [id, now[id] ? { answer: now[id] } : { error: 'HTTP 404' }])), ...change } as Record<SourceId, Got>;
  };
  const usesLast = (id: 'arena' | 'epoch', got: Got, why: RegExp) => {
    const used = chooseAnswers(fresh({ [id]: got }), last);
    assert.equal(used[id].answer, last[id], `${id} ${why}`);
    assert.equal(used[id].lastGood, true);
    assert.match(used[id].why ?? '', why);
    for (const other of ['arena', 'epoch', 'aa'] as const) if (other !== id) assert.equal(used[other].lastGood, false, `${other} stays fresh beside ${id}`);
  };
  for (const id of ['arena', 'epoch'] as const) {
    usesLast(id, { error: 'HTTP 503' }, /503/);
    usesLast(id, { answer: { ...last[id], figures: last[id].figures.slice(0, 9) } }, /9 rows, 20 the last time/);
  }
  usesLast('arena', { answer: { ...even().arena, date: '2026-12-01' } }, /older than the last good one/);
  const turned = even().epoch;
  for (const [index, figure] of turned.figures.entries()) figure.score = index % 2 ? 160 : 150;
  usesLast('epoch', { answer: turned }, /Epoch: does not follow the others/);

  const down = chooseAnswers(fresh({ aa: { error: 'HTTP 503' } }), last);
  assert.deepEqual([down.aa.answer, down.aa.lastGood, down.aa.why], [undefined, false, 'HTTP 503'], 'AA down: no last good answer of it, so no scale and no new table');
  const dropped = chooseAnswers(fresh({ epoch: { answer: turned } }), {});
  assert.deepEqual([dropped.epoch.answer, dropped.epoch.lastGood], [undefined, false], 'without a last good answer the broken source drops out');
  assert.ok(dropped.arena.answer && dropped.aa.answer, 'the others stay');
  const good = chooseAnswers(fresh({}), last);
  assert.deepEqual([good.arena.lastGood, good.arena.why], [false, undefined], 'a good fresh answer is used');
  assert.equal(chooseAnswers(fresh({ arena: { error: 'HTTP 503' } }), {}).arena.answer, undefined, 'no last answer: the source is absent');
});

test('a broken answer never replaces good figures in the file; without AA or any open source nothing is written', async () => {
  const { dir, cleanup } = tempDir('model-table-');
  const print = () => undefined;
  try {
    const [input, out] = [path.join(dir, 'in'), path.join(dir, 'out')];
    cpSync(FIXTURE, input, { recursive: true });
    const table = () => JSON.parse(readFileSync(path.join(out, 'table.json'), 'utf8')) as { rows: Row[]; sources: Record<SourceId, Answer> };
    await main(['--recorded', input, '--out', out], NO_KEY, print);
    const good = table();

    writeFileSync(path.join(input, 'arena.json'), '{"error":"down"}');
    writeFileSync(path.join(input, 'swerebench.html'), '<html></html>');
    const said: string[] = [];
    await main(['--recorded', input, '--out', out], NO_KEY, (line) => said.push(line));
    assert.deepEqual(table().rows, good.rows, 'the last good figures stay');
    assert.deepEqual(table().sources, good.sources, 'and stay for the run after');
    assert.ok(said.some((line) => line.startsWith('Arena left out of this run')), said.join('\n'));
    assert.match(readFileSync(path.join(out, 'report.md'), 'utf8'), /2026-12-18, the LAST GOOD answer – Arena: no list of rows/);
    await main(['--recorded', input, '--out', out], NO_KEY, print);
    assert.deepEqual(table().rows, good.rows, 'also when they stay down');

    const older = path.join(dir, 'older.json');
    writeFileSync(older, JSON.stringify({ sources: { ...good.sources, aa: { date: '2026-12-19', figures: [{ name: 'Nova 1', score: 31 }] } } }));
    assert.deepEqual(Object.keys(readLast(older)).sort(), Object.keys(good.sources).sort(), 'AA figures an older file holds are never used again');

    const nothing = path.join(dir, 'nothing');
    for (const file of ['epoch.csv', 'deepswe.csv']) writeFileSync(path.join(input, file), '');
    await assert.rejects(main(['--recorded', input, '--out', nothing], NO_KEY, print), /no table/);
    assert.equal(existsSync(nothing), false);
    cpSync(FIXTURE, input, { recursive: true });
    writeFileSync(path.join(input, 'openrouter-aa.json'), '[]');
    await assert.rejects(main(['--recorded', input, '--out', nothing], NO_KEY, print), /no scale/);
    assert.equal(existsSync(nothing), false, 'without AA there is no scale and no file');
  } finally {
    cleanup();
  }
});

test("scores are on AA's scale; a single open source says so; no value rests on AA alone", () => {
  const line = fitLine([[0, 10], [1, 20], [2, 60]]);
  near(line.offset + line.slope, 30, 1e-9, 'the same mean as the others');
  near(line.slope, Math.sqrt(700), 1e-9, 'the same spread as the others, not pulled to the middle');

  const input = even();
  input.aa.figures[9].score = 46; // Nova 10: the other two say 40
  input.aa.figures.push({ name: 'Solo', score: 44 }, { name: 'Agent Only', score: 42 });
  input.arena.figures.push({ name: 'Agent Only', score: 0.12 }); // 42 on the line
  input.epoch.figures.push({ name: 'Recent', score: 160, released: '2026-10-01' }, { name: 'Ancient', score: 160, released: '2025-10-01' }, { name: 'Far', score: 170, released: '2026-10-01' });
  const table = buildTable(input);
  const nova = row(table.rows, 'Nova 10');
  near(nova.intelligence, 43, 0.8, 'intelligence: AA and Epoch, without Arena');
  near(nova.overall, 41.5, 0.8, 'overall: the general skill at 43, the agentic one at 40');
  assert.deepEqual(Object.keys(nova.scaled ?? {}), ['epoch', 'arena'], "AA's own figure is not repeated");
  assert.equal(table.misses.count, 60);
  assert.ok(table.misses.worst.every((entry) => !entry.includes('Artificial Analysis')), table.misses.worst.join(', '));
  assert.match(table.misses.worst[0], /^Nova 10 in (Epoch|Arena) [−+]\d/, 'measured with the hidden value left out of the lines');

  assert.equal(table.rows.some((entry) => entry.name === 'Solo'), false, 'a model only AA rates is left out');
  assert.deepEqual(table.aaAlone, { rows: ['Solo'], intelligence: ['Agent Only'] });
  const agent = row(table.rows, 'Agent Only');
  assert.deepEqual([agent.intelligence, agent.sources], [undefined, ['aa', 'arena']], 'AA the only general test: no intelligence');
  near(agent.overall, 42, 0.5, 'its overall averages AA with Arena');
  assert.ok(table.report.includes('rated by AA alone, left out (no value rests on AA alone): 1 models – Solo'), table.report.join('\n'));
  assert.ok(table.report.includes('intelligence from AA alone, left out: 1 models – Agent Only'), table.report.join('\n'));
  assert.equal(table.rows.some((entry) => entry.name === 'Ancient'), false, 'an old model of Epoch alone stays out');
  const used = usedOf(input, 'epoch');
  const text = tableText(table.rows, used);
  assert.doesNotMatch(text, /^\| Solo \|/m);
  assert.match(text, /^\| Agent Only \| 42 \| – \| 2 \(AA, Arena\) \|/m);
  assert.match(text, /^\| Recent \| 40 \| 40 \| 1 \(Epoch only\) \|/m);
  assert.match(text, /^\| Far \| ~6[01] \|/m, 'beyond the models its source was compared on');
  assert.match(text, /^\| Nova 11 \| 41 \| 41 \| 3 \(AA, Epoch, Arena\) \|/m);

  const guide = guideText(table, used);
  for (const part of ['without SWE-rebench or DeepSWE it says nothing about coding; there the nearest figure is its cost per solved task in SWE-rebench or DeepSWE', 'Arena', 'Epoch', 'Artificial Analysis', '2026-12-17 (last good answer)', 'demanding work', 'simple jobs', 'your experience counts', 'not a forecast']) assert.ok(guide.includes(part), part);
});
