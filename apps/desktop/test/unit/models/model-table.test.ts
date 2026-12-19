// The model table (scripts/model-priors/table.mts, sources.mts) on recorded answers: names meet only exactly, a source
// that fails or changes shape leaves its last good figures in place, one source says so, the figure with and without AA,
// and which effort step earns a note. Arena and Epoch rows are small credited excerpts, AA's values are invented
// (scripts/model-priors/table-fixture/README.md). No network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { buildTable, chooseAnswers, effortSteps, fitLine, guideText, main, tableText } from '../../../../../scripts/model-priors/table.mts';
import type { Got, Row } from '../../../../../scripts/model-priors/table.mts';
import { fetchArena, fetchEpoch, matchModels, readAa, readArena, readEpoch, statedEffort, versionOf } from '../../../../../scripts/model-priors/sources.mts';
import type { Answer, Figure, Matched, SourceId } from '../../../../../scripts/model-priors/sources.mts';
import { tempDir } from '../store/helpers.ts';

const SCRIPT = path.resolve(import.meta.dirname, '../../../../../scripts/model-priors/table.mts');
const FIXTURE = path.resolve(import.meta.dirname, '../../../../../scripts/model-priors/table-fixture');
const recorded = (name: string) => readFileSync(path.join(FIXTURE, name), 'utf8');
interface ArenaPage { num_rows_total: number; partial: boolean; rows: Array<{ row_idx: number; row: Record<string, unknown> }> }
const arenaPage = () => JSON.parse(recorded('arena.json')) as ArenaPage;
const answers = (): Record<SourceId, Answer> => ({
  arena: readArena([arenaPage()]),
  epoch: readEpoch(recorded('epoch.csv')),
  aa: readAa(JSON.parse(recorded('aa.json')), '2026-12-19'),
});
const row = (rows: readonly Row[], name: string) => {
  const found = rows.filter((entry) => entry.name === name);
  assert.equal(found.length, 1, `${name} stands once in the table`);
  return found[0];
};

/** Twenty models on which Arena and Epoch follow AA exactly: aa = 30 + 100 × arena = 2 × epoch − 280. */
const even = (): Record<SourceId, Answer> => {
  const figures = (score: (index: number) => number): Figure[] => Array.from({ length: 20 }, (_, index) => ({ name: `Nova ${index + 1}`, score: score(index + 1) }));
  return {
    arena: { date: '2026-12-18', figures: figures((index) => index / 100) },
    epoch: { date: '2026-12-17', figures: figures((index) => 155 + index / 2) },
    aa: { date: '2026-12-19', figures: figures((index) => 30 + index) },
  };
};

test('one command builds the table from recorded answers without network', () => {
  const { dir, cleanup } = tempDir('model-table-');
  try {
    const offline = 'data:text/javascript,globalThis.fetch=()=>{console.error("NETWORK");process.exit(9)}';
    const run = spawnSync(process.execPath, ['--import', offline, SCRIPT, '--recorded', FIXTURE, '--out', dir], { encoding: 'utf8', env: { ...process.env, ARTIFICIAL_ANALYSIS_API_KEY: '' } });
    assert.equal(run.status, 0, run.stderr);
    assert.deepEqual(readdirSync(dir).sort(), ['lines.md', 'report.md', 'table.json', 'table.md']);
    const text = readFileSync(path.join(dir, 'table.md'), 'utf8');
    assert.match(text, /^\| Claude Opus 5\.5 \| \d+ \(max\) \| 3 \| high \$2\.41 · max \$7\.60 \| high → max: \+7 points for 3\.2× the cost, better value than usual \|$/m);
    const { rows } = JSON.parse(readFileSync(path.join(dir, 'table.json'), 'utf8')) as { rows: Row[] };
    assert.deepEqual(row(rows, 'GPT-6 Luna').costByEffort, { low: 0.010670470000000001, medium: 0.029060185000000002, max: 0.0991964 }, 'cost stays apart from intelligence, per effort');
  } finally {
    cleanup();
  }
});

test('names meet only on the same model, version and effort; what meets nothing is reported', () => {
  assert.equal(statedEffort('Qwen4-Max (xHigh)'), 'xhigh');
  assert.equal(statedEffort('Qwen3.8-Max'), undefined, 'the Max of a name is no effort');
  assert.equal(versionOf('DeepSeek-V4.1-Flash-20261017 (Max)'), '1017');
  assert.equal(versionOf('DeepSeek V4.1 Flash 1017'), '1017');
  assert.notEqual(versionOf('Qwen3.8-Max'), versionOf('Qwen3.8'));

  const { models } = matchModels(answers());
  const flash = models.filter((model) => model.key.startsWith('deepseekv41flash')).map((model) => [model.key, model.arena.length, model.epoch?.score]);
  assert.deepEqual(flash.sort(), [['deepseekv41flash 1017', 1, 159.03], ['deepseekv41flash 1214', 1, undefined], ['deepseekv41flash', 0, 156.9]],'three versions are three models');
  const hy4 = models.filter((model) => /hy4/.test(model.key));
  assert.deepEqual(hy4.map((model) => [model.name, model.arena.length, model.aa.length, model.epoch?.score]), [['Tencent Hy4', 1, 1, 160.77]], 'with and without its maker it is one model');

  const { dir, cleanup } = tempDir('model-table-');
  try {
    assert.equal(spawnSync(process.execPath, [SCRIPT, '--recorded', FIXTURE, '--out', dir]).status, 0);
    const report = readFileSync(path.join(dir, 'report.md'), 'utf8');
    assert.match(report, /^- Only in Arena: DeepSeek-V4\.1-Flash-20261214, MiMo-V2\.6-Flash$/m);
    assert.match(report, /^- Only in Artificial Analysis: Example Solo$/m);
  } finally {
    cleanup();
  }
});

test("AA's figure of another effort, a name twice and a base of several versions are left out and reported", () => {
  const other = even();
  other.arena.figures[4] = { ...other.arena.figures[4], name: 'Nova 5 (max)', effort: 'max' };
  other.aa.figures[4] = { name: 'Nova 5 (low)', effort: 'low', score: 99 };
  const table = buildTable(other);
  assert.deepEqual(row(table.rows, 'Nova 5').sources, ['arena', 'epoch']);
  assert.equal(row(table.rows, 'Nova 5').intelligence, 35);
  assert.ok(table.report.some((line) => line.includes('Nova 5') && line.includes("AA's figure left out")), table.report.join('\n'));

  const twice = even();
  twice.arena.figures.push({ name: 'nova-5', score: 0.9 });
  const matched = matchModels(twice);
  assert.equal(matched.models.find((model) => model.key === 'nova5')?.arena.length, 0);
  assert.ok(matched.report.some((line) => line.includes('Nova 5 and nova-5')), matched.report.join('\n'));

  const feed = readAa({ aaIndex: Object.fromEntries([...even().aa.figures.map((figure) => [figure.name.toLowerCase().replace(' ', ''), figure.score]), ['deepseekv41flash', 38]]) }, '2026-12-19');
  const bases = matchModels({ ...answers(), aa: feed });
  assert.ok(bases.models.filter((model) => model.key.startsWith('deepseekv41flash')).every((model) => model.aa.length === 0), 'never guessed which of three versions AA means');
  assert.ok(bases.report.some((line) => line.startsWith('aa: deepseekv41flash 38 could be any of')), bases.report.join('\n'));
});

test('an answer that is empty, cut or shaped differently throws instead of giving figures', async () => {
  const changed = (change: (page: ArenaPage) => void) => () => {
    const page = arenaPage();
    change(page);
    return readArena([page]);
  };
  assert.throws(() => readArena([{ error: 'dataset is loading' }]), /no list of rows/);
  assert.throws(changed((page) => { page.rows = []; page.num_rows_total = 0; }), /Arena/);
  assert.throws(changed((page) => { page.rows.pop(); }), /cut/);
  assert.throws(changed((page) => { page.partial = true; }), /cut/);
  assert.throws(changed((page) => { for (const { row: cells } of page.rows) { cells.price = cells.cost_per_task_p50; delete cells.cost_per_task_p50; } }), /no column "cost_per_task_p50"/);
  assert.throws(changed((page) => { page.rows[0].row.leaderboard_publish_date = '2026-12-11'; }), /more than one release/);
  assert.throws(changed((page) => { for (const { row: cells } of page.rows.slice(0, 5)) cells.score = 'n/a'; }), /without a name or a score/);
  assert.throws(() => readEpoch('<html><body>Not found</body></html>'), /no column/);
  assert.throws(() => readEpoch(''), /no column/);
  assert.throws(() => readEpoch(recorded('epoch.csv').replace(',eci,', ',index,')), /no column "eci"/);
  assert.throws(() => readEpoch(recorded('epoch.csv').split('\n').slice(0, 5).join('\n')), /only 4 usable rows/);
  assert.throws(() => readAa({ aaIndex: { nova1: 40 } }, '2026-12-19'), /only 1 usable rows/);
  const down = () => Promise.reject(new Error('HTTP 503'));
  await assert.rejects(fetchArena(down), /503/);
  await assert.rejects(fetchEpoch(down), /503/);
  assert.equal((await fetchArena(() => Promise.resolve(recorded('arena.json')))).figures.length, 27, 'the same reader takes the whole answer');
});

test('a source that is down, shrunk, older or no longer follows AA leaves its last good answer in use', () => {
  const last = even();
  const fresh = (change: Partial<Record<SourceId, Got>>): Record<SourceId, Got> => {
    const now = even();
    return { arena: { answer: now.arena }, epoch: { answer: now.epoch }, aa: { answer: now.aa }, ...change };
  };
  const usesLast = (id: SourceId, got: Got, why: RegExp) => {
    const used = chooseAnswers(fresh({ [id]: got }), last);
    assert.equal(used[id].answer, last[id], `${id} ${why}`);
    assert.equal(used[id].lastGood, true);
    assert.match(used[id].why ?? '', why);
  };
  for (const id of ['arena', 'epoch', 'aa'] as const) {
    usesLast(id, { error: 'HTTP 503' }, /503/);
    usesLast(id, { answer: { ...last[id], figures: last[id].figures.slice(0, 9) } }, /9 rows, 20 the last time/);
  }
  usesLast('arena', { answer: { ...even().arena, date: '2026-12-01' } }, /older than the last good one/);
  const turned = even().epoch;
  for (const [index, figure] of turned.figures.entries()) figure.score = index % 2 ? 160 : 150;
  usesLast('epoch', { answer: turned }, /does not follow AA/);

  const good = chooseAnswers(fresh({}), last);
  assert.deepEqual([good.arena.lastGood, good.arena.why], [false, undefined], 'a good fresh answer is used');
  assert.equal(chooseAnswers(fresh({ arena: { error: 'HTTP 503' } }), {}).arena.answer, undefined, 'no last answer: the source is absent');
});

test('a broken answer never replaces good figures in the file; without any usable source nothing is written', async () => {
  const { dir, cleanup } = tempDir('model-table-');
  const print = () => undefined;
  try {
    const [input, out] = [path.join(dir, 'in'), path.join(dir, 'out')];
    cpSync(FIXTURE, input, { recursive: true });
    const table = () => JSON.parse(readFileSync(path.join(out, 'table.json'), 'utf8')) as { rows: Row[]; sources: Record<SourceId, Answer> };
    await main(['--recorded', input, '--out', out], {}, print);
    const good = table();

    writeFileSync(path.join(input, 'arena.json'), '{"error":"down"}');
    const said: string[] = [];
    await main(['--recorded', input, '--out', out], {}, (line) => said.push(line));
    assert.deepEqual(table().rows, good.rows, "Arena's last good figures stay");
    assert.deepEqual(table().sources.arena, good.sources.arena, 'and stay for the run after');
    assert.ok(said.some((line) => line.startsWith('Arena left out of this run')), said.join('\n'));
    assert.match(readFileSync(path.join(out, 'report.md'), 'utf8'), /2026-12-18, the LAST GOOD answer – Arena: no list of rows/);
    await main(['--recorded', input, '--out', out], {}, print);
    assert.deepEqual(table().rows, good.rows, 'also when it stays down');

    const nothing = path.join(dir, 'nothing');
    writeFileSync(path.join(input, 'epoch.csv'), '');
    await assert.rejects(main(['--recorded', input, '--out', nothing], {}, print), /no table/);
    assert.equal(existsSync(nothing), false);
    cpSync(FIXTURE, input, { recursive: true });
    writeFileSync(path.join(input, 'aa.json'), '[]');
    await assert.rejects(main(['--recorded', input, '--out', nothing], {}, print), /no scale/);
    assert.equal(existsSync(nothing), false, 'without AA there is no scale and no file');
  } finally {
    cleanup();
  }
});

test('intelligence is the plain mean on AA\'s scale, with and without AA; a single source says so', () => {
  const line = fitLine([[0, 10], [1, 20], [2, 60]]);
  assert.ok(Math.abs(line.offset + line.slope - 30) < 1e-9, 'the same mean as AA');
  assert.ok(Math.abs(line.slope - Math.sqrt(700)) < 1e-9, 'the same spread as AA, not pulled to the middle');

  const input = even();
  input.aa.figures[9].score = 46; // Nova 10: the other two say 40
  input.aa.figures.push({ name: 'Solo (high)', effort: 'high', score: 44 });
  input.epoch.figures.push({ name: 'Recent', score: 160, released: '2026-10-01' }, { name: 'Ancient', score: 160, released: '2025-10-01' });
  const table = buildTable(input);
  const nova = row(table.rows, 'Nova 10');
  assert.ok(Math.abs(nova.withoutAa! - 40) < 1, `without AA ${nova.withoutAa}`);
  assert.ok(Math.abs(nova.intelligence - 42) < 1, `with AA ${nova.intelligence}`);
  assert.equal(table.misses.worst[0], 'Nova 10 -6.0', 'measured with the model left out of the lines');
  assert.equal(table.misses.models, 20);

  const solo = row(table.rows, 'Solo');
  assert.deepEqual([solo.intelligence, solo.withoutAa, solo.sources, solo.effort], [44, undefined, ['aa'], 'high']);
  assert.deepEqual(row(table.rows, 'Recent').sources, ['epoch']);
  assert.equal(table.rows.some((entry) => entry.name === 'Ancient'), false, 'an old model of Epoch alone stays out');
  const used = { aa: { answer: input.aa, lastGood: false }, arena: { answer: input.arena, lastGood: false }, epoch: { answer: input.epoch, lastGood: true } };
  const text = tableText(table, used);
  assert.match(text, /^\| Solo \| 44 \(high\) \| 1 \(Artificial Analysis only\) \| – \|  \|$/m);
  assert.match(text, /^\| Recent \| 40 \| 1 \(Epoch only\) \|/m);
  assert.match(text, /^\| Nova 10 \| 42 \| 3 \|/m);

  const guide = guideText(table, used);
  for (const part of ['Arena', 'Epoch', 'Artificial Analysis', '2026-12-17 (last good answer)', 'demanding agent work', 'simple jobs', 'your experience counts']) assert.ok(guide.includes(part), part);
});

test('an effort step earns a note only when clearly better or worse than usual, and never one that flips', () => {
  const step = (name: string, gain: number, half = 0.005): Matched => ({
    key: name, name, aa: [],
    arena: [
      { name, effort: 'max', score: 0.1 + gain, low: 0.1 + gain - half, high: 0.1 + gain + half, cost: 2 },
      { name, effort: 'medium', score: 0.1, low: 0.1 - half, high: 0.1 + half, cost: 1 },
    ],
  });
  const usual = ['a', 'b', 'c', 'd', 'e'].map((name, index) => step(name, 0.028 + index / 1000));
  const verdicts = (models: Matched[]) => Object.fromEntries(effortSteps(models, 100).steps.map((entry) => [entry.name, [entry.verdict, entry.flips]]));
  const seen = verdicts([...usual, step('much', 0.08), step('little', 0.001), step('unsure', 0.08, 0.05)]);
  assert.deepEqual([seen.much, seen.little, seen.unsure, seen.c], [['better', false], ['worse', false], ['usual', false], ['usual', false]]);
  assert.equal(Math.round(effortSteps([...usual, step('much', 0.08)], 100).steps.at(-1)!.value * 10) / 10, 8, 'points for twice the cost, from medium up to max');

  const wide = [1, 2, 4, 5, 6].map((points) => step(`wide${points}`, points / 100, 0.001));
  assert.deepEqual(verdicts([...wide, step('edge', 0.035, 0.001)]).edge, ['worse', true]);
  assert.deepEqual(effortSteps(usual.slice(0, 4), 100).usual, undefined, 'too few steps have no usual');

  const input = answers();
  const noted = buildTable(input).rows.filter((entry) => entry.note).map((entry) => entry.name);
  assert.deepEqual(noted, ['Claude Opus 5.5'], 'GPT-6 Luna medium → max flips: in the report, not in the table');
  input.arena.figures.find((figure) => figure.name === 'GPT-6.1 Sol (Max)')!.cost = 60;
  assert.match(row(buildTable(input).rows, 'GPT-6.1 Sol').note ?? '', /^medium → max: \+2 points for 140\.5× the cost, worse value than usual$/);
});
