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
import { crc32, deflateRawSync } from 'node:zlib';
import { BLENDED, buildTable, chooseAnswers, costColumns, currentRows, effortNotes, effortSteps, firstsText, fitLine, guideText, main, notedSteps, readLast, shortText, tableText, taskCostsOf } from '../../../../../scripts/model-priors/table.mts';
import type { Got, Row, Used } from '../../../../../scripts/model-priors/table.mts';
import { AA_LIST_LICENCE, AA_VIA, FETCH, fetchText, FIRSTS, keyOf, LISTED_CREDIT, matchModels, RETRY, readAaVia, readArena, readDeepswe, readEpoch, readLlmbenchmark, readSwerebench, readVotes, SOURCE_IDS, SOURCES, statedEffort, unzipped, versionOf } from '../../../../../scripts/model-priors/sources.mts';
import { compare, main as check } from '../../../../../scripts/model-priors/check.mts';
import { CREDITS } from '../../../src/runtime/routing/model-facts.ts';
import type { Answer, Answers, First, Figure, Get, Matched, SourceId } from '../../../../../scripts/model-priors/sources.mts';
import { tempDir } from '../store/helpers.ts';

const SCRIPT = path.resolve(import.meta.dirname, '../../../../../scripts/model-priors/table.mts');
const FIXTURE = path.resolve(import.meta.dirname, '../../../../../scripts/model-priors/table-fixture');
const WORKFLOW = path.resolve(import.meta.dirname, '../../../../../.github/workflows/model-priors.yml');
const recorded = (name: string) => readFileSync(path.join(FIXTURE, name), 'utf8');
interface Page { num_rows_total: number; partial: boolean; rows: Array<{ row_idx: number; row: Record<string, unknown> }> }
const page = (name: string) => JSON.parse(recorded(name)) as Page;
const answers = (): Record<SourceId, Answer> => ({
  aa: readAaVia(recorded('openrouter-aa.json')),
  epoch: readEpoch(recorded('epoch.csv')),
  arena: readArena([page('arena.json')]),
  swerebench: readSwerebench(recorded('swerebench.html')),
  deepswe: readDeepswe(recorded('deepswe.csv')),
  llmbenchmark: readLlmbenchmark(recorded('llmbenchmark.html')),
  votes: readVotes([page('votes.json')]),
});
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

test("Arena's first places: board by board, its categories counted, only the board's own release", () => {
  const first = (board: First['board'], category: string, name: string): First => ({ board, category, name, date: '2026-12-18' });
  const firsts = [
    first('agent', 'overall', 'Claude Fable 5.2 (Max)'),
    first('agent_capability', 'overall', 'Claude Fable 5.2 (Max)'), first('agent_capability', 'coding', 'Claude Fable 5.2 (Max)'),
    first('text_style_control', 'overall', 'GPT-6.3 Astra (Max)'), first('text_style_control', 'mathematical', 'Gemini 4 Neon (xHigh)'),
    first('webdev', 'overall', 'GPT-6.3 Astra (Max)'), first('webdev', 'webdev-html', 'GPT-6.3 Astra (Max)'), first('webdev', 'webdev-react', 'Claude Fable 5.2 (Max)'),
    first('vision_style_control', 'overall', 'Claude Fable 5 (High)'),
  ];
  assert.equal(firstsText(firsts, keyOf('Claude Fable 5.2')), 'agent; agent capability (overall and its one category); webdev: webdev-react', 'another version keeps its own first place');
  assert.equal(firstsText(firsts, keyOf('GPT-6.3 Astra')), 'text with style control; webdev (overall and 1 of 2 categories: webdev-html)');
  assert.equal(firstsText(firsts, keyOf('Gemini 4 Neon')), 'text with style control: mathematical');
  assert.equal(firstsText(firsts, keyOf('Claude Fable 5')), 'vision with style control');
  assert.equal(firstsText(firsts, keyOf('Claude Opus 5.5')), undefined, 'first on none');
  assert.equal(firstsText([...firsts, ...['a', 'b', 'c', 'd'].map((category) => first('agent', category, 'Claude Fable 5.2 (Max)'))], keyOf('Claude Fable 5.2'))?.split('; ')[0], 'agent (overall and all 4 categories)');
  assert.equal(firstsText([first('webdev', 'overall', 'X 1'), ...['a', 'b', 'c', 'd'].map((category) => first('webdev', category, 'Y 1'))], keyOf('Y 1')), 'webdev: a, b, c, …', 'three named, the rest in "…"');

  const recorded = readFileSync(path.join(FIXTURE, FIRSTS.file), 'utf8');
  const read = FIRSTS.read(recorded);
  const releases = Object.fromEntries(Object.keys(JSON.parse(recorded)).map((board) => [board, [...new Set(read.filter((entry) => entry.board === board).map((entry) => entry.date))]]));
  assert.deepEqual(releases.webdev, ['2026-12-18'], 'each board as of its own release');
  assert.deepEqual(releases.vision_style_control, [], 'a board Arena released weeks before the others is left out: it ranks none of the newer models');
  const vision = (boards: Record<string, unknown>, date: string) => JSON.stringify({ ...boards, vision_style_control: (boards.vision_style_control as { rows: { row: object }[] }[]).map((page) => ({ ...page, rows: page.rows.map((item) => ({ ...item, row: { ...item.row, leaderboard_publish_date: date } })) })) });
  assert.ok(FIRSTS.read(vision(JSON.parse(recorded) as Record<string, unknown>, '2026-12-12')).some((entry) => entry.board === 'vision_style_control'), 'a board a few days older still counts');
  assert.equal(read.some((entry) => entry.category === 'image_to_webdev'), false, 'a category Arena last ranked in an earlier release is left out');
  const boards = JSON.parse(recorded) as Record<string, unknown>;
  assert.throws(() => FIRSTS.read(JSON.stringify({ ...boards, webdev: undefined })), /no board webdev/);
  const withoutOverall = (page: unknown) => {
    const rows = (page as { rows: { row: { category: string } }[] }).rows.filter((item) => item.row.category !== 'overall');
    return { ...(page as object), rows, num_rows_total: rows.length };
  };
  assert.throws(() => FIRSTS.read(JSON.stringify({ ...boards, agent_capability: (boards.agent_capability as { rows: unknown[] }[]).map((page) => ({ ...page, rows: page.rows.slice(1) })) })), /agent_capability is cut \(\d+ rows\)/, 'fewer rows than Arena counts: cut');
  const exclude = (boards.text_style_control as { rows: { row: { category: string } }[] }[])[0].rows.find((item) => item.row.category !== 'overall')!;
  const withTies = { ...boards, text_style_control: (boards.text_style_control as { rows: unknown[]; num_rows_total: number }[]).map((page, index) => (index ? page : { ...page, rows: [...page.rows, { ...exclude, row: { ...exclude.row, rank: 1, category: 'exclude_ties' } }], num_rows_total: page.num_rows_total + 1 })) };
  assert.equal(FIRSTS.read(JSON.stringify(withTies)).some((entry) => entry.category === 'exclude_ties'), false, 'a filter of the votes is no category');
  assert.throws(() => FIRSTS.read(JSON.stringify({ ...boards, agent: (boards.agent as unknown[]).map(withoutOverall) })), /agent has no first place overall/);
  assert.throws(() => FIRSTS.read(JSON.stringify({ ...boards, agent: (boards.agent as object[]).map((page) => ({ ...page, partial: true })) })), /agent is cut/);
});

test('the workflow builds the table several times a day from the last good one and runs the check on it', { skip: !existsSync(WORKFLOW) && 'a sparse checkout without .github' }, () => {
  const text = readFileSync(WORKFLOW, 'utf8');
  const hours = [...text.matchAll(/- cron: '\d+ ([\d,]+) \* \* \*'/g)].flatMap((match) => match[1].split(',').map(Number)).sort((a, b) => a - b);
  assert.ok(hours.length >= 6, `only at ${hours.join(', ')}`);
  assert.ok(hours.every((hour, index) => (index ? hour - hours[index - 1] : hour + 24 - hours.at(-1)!) <= 4), `a gap of more than four hours: ${hours.join(', ')}`);
  const table = text.indexOf('table.mts --out'), upload = text.indexOf('wrangler r2 object put'), checked = text.indexOf('node scripts/model-priors/check.mts --table "$TABLE" --aa');
  assert.ok(table > text.indexOf('actions/cache/restore@') && upload > table && checked > upload, 'the last good table first, then the build, the upload and the check');
  assert.doesNotMatch(text, /upload-artifact/, "the answers kept for the check hold AA's own figures and stay on the runner");
});

test('the check: each stored raw figure beside the source now, with its link; any change, gap or unread source fails it', async () => {
  const { dir, cleanup } = tempDir('model-table-check-');
  try {
    assert.equal(await main(['--recorded', FIXTURE, '--out', dir], NO_KEY, () => {}), 0);
    const table = path.join(dir, 'table.json');
    const aa = path.join(FIXTURE, 'openrouter-aa.json');
    const printed: string[] = [];
    assert.equal(await check(['--table', table, '--aa', aa, '--live', FIXTURE, '--model', 'Claude Fable 5.2'], NO_KEY, (line) => printed.push(line)), 0, printed.join('\n'));
    const text = printed.join('\n');
    assert.match(text, /^ {2}✔ Arena "Claude Fable 5\.2 \(Max\)": [\d.]+(, \$[\d.]+ per task)? – https:\/\/datasets-server\.huggingface\.co\/rows\?dataset=lmarena-ai%2Fleaderboard-dataset&config=agent&split=latest$/m);
    assert.match(text, /^ {2}✔ Arena rank 1 on: agent; agent capability \(overall and all 3 categories\); .* – https:\/\/huggingface\.co\/datasets\/lmarena-ai\/leaderboard-dataset$/m);
    assert.match(text, /^ {2}✔ Artificial Analysis ".*": .* – https:\/\/openrouter\.ai\/api\/v1\/models$/m);
    assert.match(text, /✔ Every raw value matches the sources now\.$/);

    // without --model: every model the table has, so a new one is checked by itself (26.12.2026)
    const { rows: built } = JSON.parse(readFileSync(table, 'utf8')) as { rows: Row[] };
    const every: string[] = [];
    assert.equal(await check(['--table', table, '--aa', aa, '--live', FIXTURE], NO_KEY, (line) => every.push(line)), 0, every.join('\n'));
    assert.ok(built.some((entry) => entry.sources.length === 1) && built.some((entry) => !entry.taskCosts.length), 'the fixture has a model of one source and one without a cost');
    assert.deepEqual(every.filter((_, index) => every[index - 1] === '').slice(0, -1), built.map((entry) => entry.name), 'each row of the table');
    const empty = path.join(dir, 'empty.json');
    writeFileSync(empty, JSON.stringify({ ...JSON.parse(readFileSync(table, 'utf8')), rows: [] }));
    const none: string[] = [];
    assert.equal(await check(['--table', empty, '--aa', aa, '--live', FIXTURE], NO_KEY, (line) => none.push(line)), 1, 'a table without rows never passes');
    assert.match(none.join('\n'), /✖ no model to check/);

    // the log of a workflow run is public: there AA's lines say the same or differs, never a figure (21.12.2026)
    const aaLines = async (table: string, env: Record<string, string>) => {
      const lines: string[] = [];
      const code = await check(['--table', table, '--aa', aa, '--live', FIXTURE, '--model', 'Claude Fable 5.2'], { ...NO_KEY, ...env }, (line) => lines.push(line));
      return { code, lines: lines.filter((line) => line.includes('Artificial Analysis "')) };
    };
    const open = await aaLines(table, { GITHUB_ACTIONS: 'true' });
    assert.equal(open.code, 0);
    assert.ok(open.lines.length > 0);
    for (const line of open.lines) assert.match(line, /^ {2}✔ Artificial Analysis "[^"]+": the same – https:\/\/openrouter\.ai\/api\/v1\/models$/);
    const moved = compare({ aa: { date: '2026-12-20', figures: [{ name: 'Claude Fable 5.2', score: 61.5 }] } }, { aa: { date: '2026-12-21', figures: [{ name: 'Claude Fable 5.2', score: 62.5 }] } }, ['Claude Fable 5.2'], [{ key: keyOf('Claude Fable 5.2'), name: 'Claude Fable 5.2' }] as Row[], [], ['aa']);
    assert.equal(moved.differ, 1);
    assert.ok(moved.lines.some((line) => line.startsWith('  ✖ Artificial Analysis "Claude Fable 5.2": differs – ')), moved.lines.join('\n'));
    assert.doesNotMatch(moved.lines.join('\n'), /6[12]\.5/);

    const unchecked: string[] = [];
    assert.equal(await check(['--table', table, '--live', FIXTURE, '--model', 'Claude Fable 5.2'], NO_KEY, (line) => unchecked.push(line)), 1, 'without the AA answer AA is not checked, and that fails');
    assert.match(unchecked.join('\n'), /✖ Artificial Analysis: not read now \(no --aa/);

    const kept = JSON.parse(readFileSync(table, 'utf8')) as { aaDigest?: string; firsts?: First[] };
    assert.match(kept.aaDigest ?? '', /^[0-9a-f]{64}$/, "of AA's figures the table keeps only a digest");
    assert.ok(kept.firsts?.length, "Arena's first places are kept for the next run");
    const other = path.join(dir, 'other.json');
    writeFileSync(other, JSON.stringify({ ...kept, aaDigest: '0'.repeat(64) }));
    const wrong: string[] = [];
    assert.equal(await check(['--table', other, '--aa', aa, '--live', FIXTURE, '--model', 'Claude Fable 5.2'], NO_KEY, (line) => wrong.push(line)), 1, 'an AA answer the table was not built from fails');
    assert.match(wrong.join('\n'), /✖ Artificial Analysis: .*openrouter-aa\.json is not the answer the table was built from \(its digest differs\)/);
  } finally {
    cleanup();
  }

  const answer = (score: number, cost?: number): Answer => ({ date: '2026-12-20', figures: [{ name: 'Claude Fable 5.2 (Max)', effort: 'max', score, ...(cost ? { cost } : {}) }, { name: 'Other 1', score: 1 }] });
  const rows = [{ key: keyOf('Claude Fable 5.2'), name: 'Claude Fable 5.2', firsts: 'agent' }] as Row[];
  const firsts: First[] = [{ board: 'agent', category: 'overall', name: 'Claude Fable 5.2 (Max)', date: '2026-12-18' }];
  assert.deepEqual(compare({ arena: answer(1, 2) }, { arena: answer(1, 2) }, ['Claude Fable 5.2'], rows, firsts).differ, 0);
  const changed = compare({ arena: answer(1, 2), epoch: answer(150) }, { arena: answer(1, 3), epoch: { error: 'HTTP 503' } }, ['Claude Fable 5.2', 'Claude Opus 5.5'], rows, []);
  assert.equal(changed.differ, 5, 'a changed cost, an unread source, a first place gone, a model not in the table – and its unread source, counted once');
  assert.ok(changed.lines.includes('  ✖ Arena "Claude Fable 5.2 (Max)": 1, $2 per task → now 1, $3 per task – https://datasets-server.huggingface.co/rows?dataset=lmarena-ai%2Fleaderboard-dataset&config=agent&split=latest'), changed.lines.join('\n'));
  assert.ok(changed.lines.includes('  ✖ Epoch: not read now (HTTP 503) – https://epoch.ai/data/eci_scores.csv'));
  assert.ok(changed.lines.includes('  ✖ Arena rank 1 on: agent → now none – https://huggingface.co/datasets/lmarena-ai/leaderboard-dataset'));
  assert.ok(changed.lines.includes('Claude Opus 5.5 – not in the table'));
  assert.ok(changed.lines.some((line) => line.startsWith('  – Arena: none listed, then or now')), 'a source without the model marks nothing');
  assert.ok(!changed.lines.includes('  ✖ no source lists it: a name that changed, or a model the sources dropped'), 'not while a source was not read');
  const dropped = compare({ arena: answer(1, 2) }, { arena: answer(1, 2) }, ['Claude Opus 5.5'], rows, []);
  assert.ok(dropped.lines.includes('  ✖ no source lists it: a name that changed, or a model the sources dropped'), 'every source read and none lists it');
  assert.equal(dropped.differ, 2, 'not in the table, and no source lists it');

  // DeepSWE names the effort beside the model, not in its name, and a list may name one model twice (27.12.2026)
  const opus = [{ key: keyOf('claude-opus-5.6'), name: 'Claude Opus 5.6' }] as Row[];
  const deepswe = (high: number): Answers => ({ deepswe: { date: '2026-12-22', figures: [{ name: 'claude-opus-5.6', effort: 'high', score: high }, { name: 'claude-opus-5.6', effort: 'max', score: 70 }] } });
  const step = compare(deepswe(60), deepswe(61), ['Claude Opus 5.6'], opus, []);
  assert.equal(step.differ, 1, 'one effort of several changed');
  assert.ok(step.lines.some((line) => line.startsWith('  ✖ DeepSWE "claude-opus-5.6 (high)": 60 → now 61 – ')) && step.lines.some((line) => line.startsWith('  ✔ DeepSWE "claude-opus-5.6 (max)": 70 – ')), step.lines.join('\n'));
  const twice = (...scores: number[]): Answers => ({ votes: { date: '2026-12-22', figures: scores.map((score) => ({ name: 'claude-opus-5.6', score })) } });
  assert.equal(compare(twice(1400, 1420), twice(1420, 1400), ['Claude Opus 5.6'], opus, []).differ, 0, 'the order of two rows of one name is no change');
  for (const now of [[1410, 1420], [1420], [1420, 1420]]) assert.equal(compare(twice(1400, 1420), twice(...now), ['Claude Opus 5.6'], opus, []).differ, 1, `1400 and 1420 → ${now.join(' and ')}`);

  // two snapshots of one model share a name in the table, not a key: each row is compared with its own figures
  const nova = (snapshot: number): Answers => ({ arena: { date: '2026-12-22', figures: [{ name: 'Nova 5 (High)', effort: 'high', score: 1 }, { name: 'Nova 5 (20261101, High)', effort: 'high', score: snapshot }] } });
  const novas = matchModels(nova(2)).models as unknown as Row[];
  assert.deepEqual(novas.map((entry) => entry.name), ['Nova 5', 'Nova 5']);
  assert.equal(compare(nova(2), nova(2), novas, novas, []).differ, 0);
  assert.equal(compare(nova(2), nova(9), novas, novas, []).differ, 1, 'the snapshot changed');

  // a name without its maker meets its row as in the table: Arena's "Hy4 (High)" is AA's "Tencent Hy4"
  const hy: Answers = { aa: { date: '2026-12-19', figures: [{ name: 'Tencent Hy4', score: 40 }] }, arena: { date: '2026-12-18', figures: [{ name: 'Hy4 (High)', org: 'tencent', effort: 'high', score: 0.5 }] } };
  const { keyFor } = matchModels(hy);
  assert.equal(firstsText([{ board: 'agent', category: 'overall', name: 'Hy4 (High)', date: '2026-12-18' }], keyFor('Tencent Hy4'), keyFor), 'agent');
  const hyRows = [{ key: keyFor('Tencent Hy4'), name: 'Tencent Hy4', firsts: 'agent' }] as Row[];
  assert.equal(compare(hy, hy, ['Tencent Hy4'], hyRows, [{ board: 'agent', category: 'overall', name: 'Hy4 (High)', date: '2026-12-18' }]).differ, 0, 'the check keys it as the table did');
});

test("Arena's first places that cannot be read now: the last good ones stay", async () => {
  const { dir, cleanup } = tempDir('model-table-firsts-');
  try {
    const before = path.join(dir, 'before'), broken = path.join(dir, 'broken'), after = path.join(dir, 'after');
    assert.equal(await main(['--recorded', FIXTURE, '--out', before], NO_KEY, () => {}), 0);
    cpSync(FIXTURE, broken, { recursive: true });
    writeFileSync(path.join(broken, FIRSTS.file), '{}');
    const printed: string[] = [];
    assert.equal(await main(['--recorded', broken, '--out', after, '--last', path.join(before, 'table.json')], NO_KEY, (line) => printed.push(line)), 0);
    assert.ok(printed.some((line) => /^Arena firsts left out of this run \(Arena firsts: no board agent\): the last good ones of .*2026-12-18 stay$/.test(line)), printed.join('\n'));
    const rowsOf = (folder: string) => (JSON.parse(readFileSync(path.join(folder, 'table.json'), 'utf8')) as { rows: Row[] }).rows.map((entry) => [entry.name, entry.firsts]);
    assert.deepEqual(rowsOf(after), rowsOf(before));
  } finally {
    cleanup();
  }
});

test('names meet only on the same model, version and effort', () => {
  assert.equal(statedEffort('Qwen4-Max (xHigh)'), 'xhigh');
  assert.equal(statedEffort('Opus 5.5 [high]'), 'high');
  assert.equal(statedEffort('Qwen3.8-Max'), undefined, 'the Max of a name is no effort');
  assert.equal(versionOf('DeepSeek-V4.1-Flash-20261017 (Max)'), '1017');
  assert.equal(versionOf('DeepSeek V4.1 Flash 1017'), '1017');
  assert.notEqual(versionOf('Qwen3.8-Max'), versionOf('Qwen3.8'));

  const { models } = matchModels(answers());
  const flash = models.filter((model) => model.key.startsWith('deepseekv41flash')).map((model) => [model.key, Object.keys(model.figures).sort()]);
  assert.deepEqual(Object.fromEntries(flash), { deepseekv41flash: ['epoch', 'swerebench'], 'deepseekv41flash 1017': ['aa', 'arena', 'epoch'], 'deepseekv41flash 1214': ['arena'] }, 'three versions are three models');
  const hy4 = models.filter((model) => /hy4/.test(model.key));
  assert.deepEqual(hy4.map((model) => [model.name, Object.keys(model.figures).sort()]), [['Tencent Hy4', ['aa', 'arena', 'epoch']]], 'with and without its maker it is one model');
  const opus = models.find((model) => model.name === 'Claude Opus 5.5');
  assert.deepEqual(opus?.figures.swerebench?.map((figure) => [figure.name, figure.effort]), [['Claude Opus 5.5 [high]', 'high']], 'SWE-rebench leaves Claude out');
});

test('a figure of another effort and a name twice are left out and reported', () => {
  const other: Answers = { ...even(), deepswe: { date: '2026-09-03', figures: novas((index) => 10 + 3 * index) } };
  other.arena!.figures[4] = { ...other.arena!.figures[4], name: 'Nova 5 (max)', effort: 'max' };
  other.deepswe!.figures[4] = { name: 'Nova 5 (low)', effort: 'low', score: 25 };
  const table = buildTable(other);
  assert.deepEqual(row(table.rows, 'Nova 5').sources, ['aa', 'epoch', 'arena']);
  near(row(table.rows, 'Nova 5').overall, 35, 1, "DeepSWE's figure at low counts for nothing at max");
  assert.ok(table.report.includes('Nova 5: DeepSWE rates it at low, the table at max – not in its overall score'), table.report.join('\n'));

  const twice = even();
  twice.arena.figures.push({ name: 'nova-5', score: 0.9 });
  const matched = matchModels(twice);
  assert.equal(matched.models.find((model) => model.key === 'nova5')?.figures.arena, undefined);
  assert.ok(matched.report.includes('Arena: Nova 5 and nova-5 are one name – left out'), matched.report.join('\n'));
});

test('an answer that is empty, cut or shaped differently throws instead of giving figures', () => {
  const changed = (change: (answer: Page) => void) => () => {
    const answer = page('arena.json');
    change(answer);
    return readArena([answer]);
  };
  assert.throws(() => readArena([{ error: 'dataset is loading' }]), /no list of rows/);
  assert.throws(changed((answer) => { answer.rows = []; answer.num_rows_total = 0; }), /Arena/);
  assert.throws(changed((answer) => { answer.rows.pop(); }), /cut/);
  assert.throws(changed((answer) => { answer.partial = true; }), /cut/);
  assert.throws(changed((answer) => { for (const { row: cells } of answer.rows) { cells.price = cells.cost_per_task_p50; delete cells.cost_per_task_p50; } }), /no column "cost_per_task_p50"/);
  assert.throws(changed((answer) => { answer.rows[0].row.leaderboard_publish_date = '2026-12-11'; }), /more than one release/);
  assert.throws(changed((answer) => { for (const { row: cells } of answer.rows.slice(0, 5)) cells.score = 'n/a'; }), /without a name or a score/);
  assert.throws(() => readVotes([page('arena.json')]), /Arena votes: no column "rating"/);
  assert.throws(() => readEpoch('<html><body>Not found</body></html>'), /no column/);
  assert.throws(() => readEpoch(''), /no column/);
  assert.throws(() => readEpoch(recorded('epoch.csv').replace(',eci,', ',index,')), /no column "eci"/);
  assert.throws(() => readEpoch(recorded('epoch.csv').split('\n').slice(0, 5).join('\n')), /only 4 usable rows/);
  assert.throws(() => readDeepswe(recorded('deepswe.csv').replace('Reasoning effort', 'Effort')), /no column "Reasoning effort"/);
  assert.throws(() => readDeepswe(recorded('deepswe.csv').replace(/,0\.(\d\d)/g, ',$1.')), /DeepSWE: only 0 usable rows/, 'percent instead of a share');
  assert.throws(() => readSwerebench('<html><body>Moved</body></html>'), /no results in the page/);
  assert.throws(() => readSwerebench(recorded('swerebench.html').replaceAll('resolvedRate', 'rate')), /no results in the page/);
  assert.throws(() => readLlmbenchmark('<table><tr><th>Model</th></tr></table>'), /no column "Model"/);
  assert.throws(() => readLlmbenchmark(recorded('llmbenchmark.html').replace('Cost per solved task', 'Price')), /no column "Cost per solved task"/);
  assert.throws(() => readLlmbenchmark(recorded('llmbenchmark.html').replace(/<time[^>]*>/, '')), /no date/);
});

test("SWE-rebench's figures all come from its newest window, DeepSWE's from the CSV in Epoch's archive", () => {
  const rebench = readSwerebench(recorded('swerebench.html'));
  assert.deepEqual([rebench.date, rebench.figures.length], ['2026-11-01', 10], 'of the windows with the newest end the one with the most models');
  assert.deepEqual(rebench.figures[0], { name: 'Claude Opus 5.5 [high]', effort: 'high', score: 66, low: 66 - 1.96 * 1.5, high: 66 + 1.96 * 1.5, cost: 1.5, solved: 1.5 / 0.66 });

  const csv = Buffer.from(recorded('deepswe.csv'));
  const packed = deflateRawSync(csv);
  const name = Buffer.from('data/deepswe_external.csv');
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(name.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(8, 10);
  central.writeUInt32LE(crc32(csv), 16);
  central.writeUInt32LE(packed.length, 20);
  central.writeUInt32LE(csv.length, 24);
  central.writeUInt16LE(name.length, 28);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(local.length + name.length + packed.length, 16);
  const zip = Buffer.concat([local, name, packed, central, name, end]);
  assert.deepEqual(unzipped(zip, 'deepswe_external.csv'), csv);
  assert.throws(() => unzipped(zip, 'other.csv'), /no other\.csv in the archive/);
  assert.throws(() => unzipped(Buffer.from('<html>'), 'deepswe_external.csv'), /no zip archive/);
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

test('the short table keeps the newest version of each line that has two tests and a cost measured in Arena', () => {
  const entry = (name: string, sources: SourceId[] = ['epoch', 'arena'], test: Row['taskCosts'][number]['test'] = 'arena'): Row => ({ key: name, name, overall: 40, intelligence: 40, sources, taskCosts: [{ test, dollars: 1 }], solved: [] }) as Row;
  const rows = [
    entry('GPT-6.3 Astra'), entry('GPT-6 Astra'), entry('GPT-6.9 Sol'), entry('GPT-6.10 Sol'), entry('Claude Opus 5'), entry('Claude Opus 5.5'), entry('Claude 6 Opus', ['arena']),
    entry('Kimi K3'), entry('Kimi K3.1', undefined, 'deepswe'), entry('Flash V4.1 1017'), entry('Flash V4.1-20261214'), entry('Flash V4'),
  ];
  assert.deepEqual(currentRows(rows).map((row) => row.name), ['GPT-6.3 Astra', 'GPT-6.10 Sol', 'Claude Opus 5.5', 'Kimi K3', 'Flash V4.1 1017', 'Flash V4.1-20261214'], 'a newer one without a second test or a cost in Arena pushes nobody out');
  const on = (name: string, released?: string): Row => ({ ...entry(name), ...(released ? { released } : {}) });
  assert.deepEqual(currentRows([on('Grok 4.20', '2026-02-17'), on('Grok 4.7', '2026-11-01')]).map((row) => row.name), ['Grok 4.7'], 'the later release day decides');
  assert.deepEqual(currentRows([on('Grok 4.20'), on('Grok 4.7')]).map((row) => row.name), ['Grok 4.20'], 'without days the numbers do');
  assert.deepEqual(currentRows([on('Flash V4.1 1017', '2026-10-17'), on('Flash V4.1-20261214', '2026-12-14')]).length, 2, 'snapshots of one version stay side by side');

  const columns = costColumns(rows);
  assert.deepEqual(columns.shown.map((column) => column.head), ['Cost per task, Arena']);
  assert.deepEqual(columns.dropped.map(({ column, count }) => `${column.head} ${count}`), ['Cost per task, SWE-rebench 0', 'Cost per task, DeepSWE 1', 'Cost per solved task, SWE-rebench 0', 'Cost per solved task, DeepSWE 0', 'Cost per solved task, LLMBenchmark 0'], 'one model of twelve is no column: never filled from another test');
  assert.ok(tableText(rows, usedOf({})).includes('Cost per task, DeepSWE (1 of 12)'), 'a column left out is named');

  const many = Array.from({ length: 30 }, (_, index) => entry(`Model ${String.fromCharCode(97 + Math.floor(index / 26))}${String.fromCharCode(97 + (index % 26))}`));
  const shortTable = shortText([...many, entry('Model solo', ['epoch'])], usedOf({}));
  assert.equal(shortTable.match(/^\| Model [a-z]{2} \|/gm)?.length, 25, 'cut at 25 rows');
  assert.match(shortTable, /^The 25 best of the 30 models that have two tests or more and a measured cost, each in its newest version; 31 in all: table-all\.md\.$/m);
});

test('a score below the end of the scale reads <0; an overall at or below 0 leaves the table', () => {
  // Wider than even(), so one model off the line leaves the others' fit standing: aa = 2 × (epoch − 100) = 100 × arena.
  const below = {
    aa: { date: '2026-12-19', figures: novas((index) => 5 * index) },
    epoch: { date: '2026-12-17', figures: novas((index) => 100 + 2.5 * index) },
    arena: { date: '2026-12-18', figures: novas((index) => index / 20) },
  };
  below.epoch.figures.push({ name: 'Weak', score: 95, released: '2026-10-01' }); // −10 on AA's scale
  below.arena.figures.push({ name: 'Weak', score: 0.25 }); // 25
  below.epoch.figures.push({ name: 'Gone', score: 90, released: '2026-10-01' }); // −20
  const table = buildTable(below);
  const weak = row(table.rows, 'Weak');
  assert.ok(weak.intelligence! < 0 && weak.overall > 0, `intelligence ${weak.intelligence}, overall ${weak.overall}`);
  assert.match(tableText(table.rows, usedOf(below)), /^\| Weak \| ~?\d+ \| <0 \|/m, 'not printed as 0');
  assert.equal(table.rows.some((entry) => entry.name === 'Gone'), false);
  assert.ok(table.report.some((line) => line.endsWith("at or below 0 on AA's scale, left out: Gone")), table.report.join('\n'));
});

test('each skill has one vote; the surer source weighs more, none more than twice the middle one', () => {
  const coding = { swerebench: { date: '2026-11-01', figures: novas((index) => 20 + 2 * index) }, deepswe: { date: '2026-09-03', figures: novas((index) => 10 + 3 * index) } };
  const input = { ...even(), ...coding };
  input.aa.figures.push({ name: 'Coder', score: 40 });
  coding.swerebench.figures.push({ name: 'Coder', score: 52 }); // both coding tests say 46
  coding.deepswe.figures.push({ name: 'Coder', score: 58 });
  near(row(buildTable(input).rows, 'Coder').overall, 43, 0.5, 'two coding tests are one vote beside the general one');

  const { lines } = buildTable(answers());
  const weights = Object.values(lines).map((line) => line.weight).sort((a, b) => a - b);
  assert.equal(lines.arena?.weight, 2 * weights[2], 'capped');
  near(lines.epoch?.weight, 1 / lines.epoch!.error ** 2, 1e-9, 'the inverse of the squared error');
  assert.ok(lines.epoch!.error > lines.arena!.error && lines.epoch!.weight < lines.arena!.weight);
});

test("each cost column holds one test's own figures at its own efforts; a gap stays a gap", () => {
  const input: Answers = { ...even(), deepswe: { date: '2026-09-03', figures: novas((index) => 10 + 3 * index) } };
  for (const [index, figure] of input.arena!.figures.entries()) if (index < 19) figure.cost = index < 10 ? 1 : 4;
  for (const [index, figure] of input.deepswe!.figures.entries()) if (index < 8 || index === 19) Object.assign(figure, { cost: index < 19 ? 3 : 6, solved: 9 });
  const table = buildTable(input);
  assert.deepEqual(row(table.rows, 'Nova 20').taskCosts, [{ test: 'deepswe', dollars: 6 }], "its $6 in DeepSWE, never put into Arena's dollars");
  assert.deepEqual([row(table.rows, 'Nova 1').taskCosts, row(table.rows, 'Nova 1').solved], [[{ test: 'arena', dollars: 1 }, { test: 'deepswe', dollars: 3 }], [{ test: 'deepswe', dollars: 9 }]]);
  assert.deepEqual([row(table.rows, 'Nova 19').taskCosts, row(table.rows, 'Nova 19').solved], [[{ test: 'arena', dollars: 4 }], []], 'a gap stays a gap');
  assert.match(tableText(table.rows, usedOf({})), /^\| Nova 20 \| [^|]+ \| [^|]+ \| [^|]+ \| – \| \$6\.00 \| \$9\.00 \|/m, 'columns Arena, DeepSWE, solved in DeepSWE: SWE-rebench and LLMBenchmark measured none');

  input.swerebench = { date: '2026-12-10', figures: novas((index) => 30 + 5 * index).slice(0, 12).map((figure) => ({ ...figure, cost: 2, solved: 200 / figure.score! })) };
  const { rows } = buildTable(input), nova19 = row(rows, 'Nova 19');
  assert.equal(row(rows, 'Nova 1').estimated, undefined, 'measured');
  assert.deepEqual([nova19.taskCosts, nova19.solved], [[{ test: 'arena', dollars: 4 }], []], 'nor does our estimate stand in it');
  assert.equal(nova19.estimated?.taskCosts[0].dollars, 2, 'it stands apart: $4 in Arena, as Nova 12 before it, which cost $2 in SWE-rebench');

  const apart: Matched = { key: 'a', name: 'a', figures: { arena: [{ name: 'a (high)', effort: 'high', score: 1, cost: 1 }], deepswe: [{ name: 'a (max)', effort: 'max', score: 1, cost: 9 }] } };
  assert.deepEqual(taskCostsOf(apart), [{ test: 'arena', effort: 'high', dollars: 1 }, { test: 'deepswe', effort: 'max', dollars: 9 }], 'each test at the effort it ran');
});

test("people's votes stand beside the scores and in none of them", () => {
  const plain = buildTable(even());
  const votes = { date: '2026-12-18', figures: [...novas((index) => 1500 - 10 * index), { name: 'Talker', score: 1600 }] };
  const table = buildTable({ ...even(), votes });
  const scores = (rows: readonly Row[]) => rows.map((entry) => [entry.name, entry.overall, entry.intelligence]);
  assert.deepEqual(scores(table.rows), scores(plain.rows));
  assert.deepEqual(row(table.rows, 'Nova 3').votes, { rating: 1470 });
  assert.ok(table.report.some((line) => line.startsWith('Arena votes: 1 models no test of the overall score knows, left out: Talker')), table.report.join('\n'));
});

test('an effort step earns a note only when clearly better or worse than usual, never one that flips; tests that disagree both show by name', () => {
  const step = (name: string, gain: number, half = 0.005, id: SourceId = 'arena'): Matched => ({
    key: name, name, figures: { [id]: [
      { name, effort: 'max', score: 0.1 + gain, low: 0.1 + gain - half, high: 0.1 + gain + half, cost: 2 },
      { name, effort: 'medium', score: 0.1, low: 0.1 - half, high: 0.1 + half, cost: 1 },
    ] },
  });
  const usual = (id?: SourceId) => ['a', 'b', 'c', 'd', 'e'].map((name, index) => step(name, 0.028 + index / 1000, 0.005, id));
  const stepsOf = (models: Matched[], id: SourceId = 'arena') => effortSteps(models, id, 100).steps;
  const verdicts = (models: Matched[]) => Object.fromEntries(stepsOf(models).map((entry) => [entry.name, [entry.verdict, entry.flips]]));
  const all = [...usual(), step('much', 0.08), step('little', 0.001), step('unsure', 0.08, 0.05)];
  const seen = verdicts(all);
  assert.deepEqual([seen.much, seen.little, seen.unsure, seen.c], [['better', false], ['worse', false], ['usual', false], ['usual', false]]);
  near(stepsOf([...usual(), step('much', 0.08)]).at(-1)?.value, 8, 1e-9, 'points for twice the cost, from medium up to max');
  assert.deepEqual(notedSteps(stepsOf(all)).map((entry) => entry.name), ['much', 'little']);
  const other = stepsOf([...usual('deepswe'), step('much', 0.001, 0.005, 'deepswe'), step('little', 0.002, 0.005, 'deepswe')], 'deepswe');
  const both = [...stepsOf(all), ...other];
  assert.deepEqual(effortNotes(stepsOf(all), 'much'), ['medium → max: +8 points for 2.0× the cost in Arena (one test), better value than usual']);
  assert.deepEqual(effortNotes(both, 'much'), ['medium → max: +8 points for 2.0× the cost in Arena, better value than usual; +0 points for 2.0× the cost in DeepSWE, worse value than usual'], 'two tests that disagree both show, each by name');
  assert.deepEqual(effortNotes([...stepsOf(all), ...stepsOf([...usual('deepswe'), step('much', 0.03, 0.005, 'deepswe')], 'deepswe')], 'much'), ['medium → max: +8 points for 2.0× the cost in Arena, better value than usual (DeepSWE: usual)']);
  assert.deepEqual(effortNotes(both, 'unsure'), [], 'no test clear, no note');

  const wide = [1, 2, 4, 5, 6].map((points) => step(`wide${points}`, points / 100, 0.001));
  const edge = [...wide, step('edge', 0.035, 0.001)];
  assert.deepEqual(verdicts(edge).edge, ['worse', true]);
  assert.equal(notedSteps(stepsOf(edge)).some((entry) => entry.name === 'edge'), false);
  assert.equal(effortSteps(usual().slice(0, 4), 'arena', 100).usual, undefined, 'too few steps have no usual');

  const twice: Matched = { key: 'two', name: 'Two', figures: { arena: [
    { name: 'Two (medium)', effort: 'medium', score: 40, cost: 1 }, { name: 'Two (high)', effort: 'high', score: 44, cost: 2 },
    { name: 'Two (high, preview)', effort: 'high', score: 41, cost: 3 }, { name: 'Two (max)', effort: 'max', score: 46, cost: 4 },
  ] } };
  assert.deepEqual(effortSteps([twice], 'arena', 1).steps.map((entry) => `${entry.from} → ${entry.to} +${entry.points}`), ['medium → high +4', 'high → max +2'], 'of an effort a test states twice the best counts, as for its scores: never high → high');

  const input = answers();
  const noted = buildTable(input).rows.filter((entry) => entry.note).map((entry) => entry.name);
  assert.deepEqual(noted, ['Claude Opus 5.5'], 'AA via OpenRouter names no effort: only the tests with a cost per effort give steps');
  assert.equal(row(buildTable(input).rows, 'Claude Opus 5.5').note, 'high → max: +6 points for 3.2× the cost in Arena, better value than usual (DeepSWE: usual)');
  input.arena.figures.find((figure) => figure.name === 'GPT-6.1 Sol (Max)')!.cost = 60;
  assert.match(row(buildTable(input).rows, 'GPT-6.1 Sol').note ?? '', /^medium → max: \+2 points for 140\.5× the cost in Arena, worse value than usual \(DeepSWE: usual\)$/, 'Arena prices the step at its own cost; the climb another test found usual is named');
});

test('a climb to the top effort that is clear only as a whole earns a note; it holds no step that is clear by itself', () => {
  const at = (name: string, scores: number[], half = 0.02): Matched => ({ key: name, name, figures: { arena: scores.map((score, index) => ({
    name, effort: (['low', 'medium', 'high', 'max'] as const)[index], score, low: score - half, high: score + half, cost: 2 ** index,
  })) } });
  const usual = ['a', 'b', 'c'].map((name, index) => at(name, [0.1, 0.13 + index / 1000, 0.16 + index / 1000, 0.19 + index / 1000]));
  const { steps } = effortSteps([...usual, at('flat', [0.1, 0.105, 0.11, 0.115])], 'arena', 100);
  assert.deepEqual(notedSteps(steps).map((step) => [step.name, step.from, step.to, step.verdict]), [['flat', 'low', 'max', 'worse']], 'each step alone within its bounds');
  assert.deepEqual(effortNotes(steps, 'flat'), ['low → max: +2 points for 8.0× the cost in Arena (one test), worse value than usual']);
  const jump = effortSteps([...usual, at('jump', [0.1, 0.25, 0.26, 0.27])], 'arena', 100).steps;
  assert.deepEqual(notedSteps(jump).map((step) => [step.name, step.from, step.to, step.verdict]), [['jump', 'low', 'medium', 'better'], ['jump', 'medium', 'max', 'worse']], 'the clear first step alone, then the climb above it: never low → max over both');
});

test("a new version shows its predecessor's effort note by name until a test has measured a step of its own", () => {
  const input = answers();
  const arena = input.arena.figures, old = arena.filter((figure) => figure.name.startsWith('Claude Opus 5.5 ('));
  const note = 'high → max: +6 points for 3.2× the cost in Arena, better value than usual (DeepSWE: usual)';
  arena.push({ ...old.find((figure) => figure.effort === 'high')!, name: 'Claude Opus 5.6 (High)' });
  const rows = buildTable(input).rows;
  assert.equal(row(rows, 'Claude Opus 5.6').note, `Claude Opus 5.5 before it: ${note}`);
  assert.equal(row(rows, 'Claude Opus 5.5').note, note);
  arena.push({ ...old.find((figure) => figure.effort === 'max')!, name: 'Claude Opus 5.6 (Max)' });
  assert.doesNotMatch(row(buildTable(input).rows, 'Claude Opus 5.6').note ?? '', /before it/);
});

test("Arena's figures per effort give the scores at the model's other efforts; AA's one figure counts at the rated effort", () => {
  // Nova 1 … 6 and Luna, measured at low and max by Arena, which prices both efforts, max at twice low; AA and Epoch name no effort
  const input: Answers = even();
  const measured = ['Nova 1', 'Nova 2', 'Nova 3', 'Nova 4', 'Nova 5', 'Nova 6', 'Luna'];
  for (const [index, name] of measured.entries()) {
    const at = name === 'Luna' ? 10 : index + 1;
    input.arena!.figures = input.arena!.figures.filter((figure) => figure.name !== name);
    input.arena!.figures.push(
      { name: `${name} (low)`, effort: 'low', score: (at - 2) / 100, low: (at - 2.5) / 100, high: (at - 1.5) / 100, cost: 1 },
      { name: `${name} (max)`, effort: 'max', score: at / 100, low: (at - 0.5) / 100, high: (at + 0.5) / 100, cost: 2 },
    );
  }
  input.aa!.figures.push({ name: 'Luna', score: 40 });
  input.epoch!.figures.push({ name: 'Luna', score: 160 });
  const table = buildTable(input);
  const luna = row(table.rows, 'Luna');
  assert.equal(luna.effort, 'max');
  assert.deepEqual(luna.efforts?.map((entry) => entry.effort), ['low']);
  assert.ok(luna.efforts![0].overall < luna.overall, `low ${luna.efforts![0].overall} under max ${luna.overall}`);
  assert.equal(luna.efforts![0].intelligence, undefined, 'no general test measured low: no intelligence there');
  assert.equal(luna.note, undefined, 'every step as usual: no note');
  assert.equal(row(table.rows, 'Nova 3').note, undefined);
  assert.match(tableText(table.rows, usedOf(input)), /^\| Luna \| 40 \(max\), 38 \(low\) \| 40 \|/m);
});

test('the prompt names every source of the table with its link', () => {
  for (const credit of [...SOURCE_IDS.map((id) => SOURCES[id].credit), LISTED_CREDIT]) {
    for (const link of credit.match(/https:\/\/[^\s,)]+/g) ?? []) assert.ok(CREDITS.includes(link), `${credit}: ${link}`);
  }
});
