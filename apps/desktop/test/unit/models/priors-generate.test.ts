// 14.11. global model rating: the generator (scripts/model-priors/generate.mts) – our judgement passes through unchanged, the
// model table goes in as `scores`, the file is one the app takes. 21.12.2026 (Stanislaus): no figure of Artificial Analysis of
// its own – no aaIndex, no AA price, no AA score per row; Artificial Analysis counts only inside the table's averages. No network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { Priors } from '../../../src/runtime/models/priors.ts';
import { feedCopy } from '../../../src/runtime/models/priors-feed.ts';
import { buildFeed, main, readJudgment, SHIPPED } from '../../../../../scripts/model-priors/generate.mts';
import { tempDir } from '../store/helpers.ts';

const SCRIPT = path.resolve(import.meta.dirname, '../../../../../scripts/model-priors/generate.mts');
const judgment = readJudgment(SHIPPED);
const shipped = Priors.load(SHIPPED);
const JUDGEMENT_FIELDS = ['match', 'name', 'tier', 'smarts', 'strengths', 'caps', 'efforts', 'defaultEffort', 'priceInputPerM', 'priceOutputPerM', 'priceCachedInputPerM', 'priceCacheWritePerM', 'relCost'] as const;
/** Any key of Artificial Analysis' own at any depth of the file. */
const aaKeys = (value: unknown, at = ''): string[] => (!value || typeof value !== 'object' ? [] : Object.entries(value).flatMap(([key, inner]) => [...(/^aa/i.test(key) ? [`${at}${key}`] : []), ...aaKeys(inner, `${at}${key}.`)]));

const TABLE_JSON = {
  $source: 'Artificial Analysis (https://artificialanalysis.ai) via OpenRouter; Epoch AI; Arena', built: '2026-12-21',
  rows: [
    { key: 'claudeopus55', overall: 56.7, intelligence: 53.94, effort: 'max', sources: ['aa', 'epoch', 'arena'], scaled: { epoch: 51.6, arena: 61.4, aa: 59 },
      taskCosts: [{ test: 'arena', effort: 'high', dollars: 2.41234 }, { test: 'arena', effort: 'max', dollars: 7.6 }, { test: 'swerebench', effort: 'high', dollars: 1.3123 }, { test: 'aa', dollars: 3 }, { test: 'arena', dollars: 0 }],
      solved: [{ test: 'swerebench', effort: 'high', dollars: 1.9234 }, { test: 'aa', dollars: 3 }], votes: { rating: 1510.6, effort: 'high' }, firsts: 'agent | webdev:\nwebdev-react',
      efforts: [{ effort: 'high', overall: 52.84, intelligence: 50.06 }, { effort: 'max', overall: 1 }, { effort: 'nope', overall: 3 }], note: 'high → max: +4 points for 3.2× the cost in Arena (one test), | better value than usual\n' },
    { key: 'gpt62sol', overall: 50, sources: ['aa', 'swerebench'], scaled: { swerebench: 48 }, taskCosts: [{ test: 'swerebench', effort: 'high', dollars: 0.51 }], solved: [] },
    { key: 'deepseekv41flash 1017', overall: 40, taskCosts: [], solved: [] },
    { key: 'nothing', overall: 0, taskCosts: [], solved: [] },
  ],
  notes: { claudeopus55: 'for leading; strong at games', 'deepseekv41flash 1017': 'a dated snapshot', gpt62sol: ' \n' },
};

test('the built file: our judgement unchanged, prices and relCost ours, the texts from the table, no AA field anywhere', () => {
  const { feed, report } = buildFeed({ judgment, table: TABLE_JSON });
  assert.equal(feed.version, judgment.version, "the judgement's version: an app update with a newer judgement wins (review 14.11.)");
  assert.ok(feed.$source.startsWith(`Autark's model rating: our judgement (apps/desktop/resources/model-priors.json, version ${judgment.version}).`));
  assert.ok(feed.$source.includes('built 2026-12-21') && feed.$source.includes(TABLE_JSON.$source), 'the table credits its sources');
  assert.equal(feed.models.length, judgment.models.length);
  for (const [index, entry] of feed.models.entries()) {
    for (const field of JUDGEMENT_FIELDS) assert.deepEqual(entry[field], judgment.models[index][field], `${String(entry.match)} ${field}`);
  }
  const texts = { claudeopus55: 'for leading; strong at games' };
  assert.deepEqual(feed.notes, texts, 'a dated snapshot and an empty text have none');
  assert.deepEqual(feed.models, judgment.models.map((entry) => ({ ...entry, note: entry.note ?? (String(entry.match).startsWith('claude-opus-5-5') ? texts.claudeopus55 : '') })), "the only field added to our judgement is the table's text, where we say nothing ourselves");
  assert.deepEqual(aaKeys(feed), [], 'no aaIndex, no aaDetails, no AA score');
  assert.deepEqual(report, ['Model table: 2 model bases, 1 texts']);
  const copy = feedCopy(feed);
  assert.ok(copy, 'the app takes it');
  assert.equal(copy.forModel('gpt-6.1-sol')!.relCost, shipped.forModel('gpt-6.1-sol')!.relCost);
  assert.equal(copy.forModel('claude-opus-5-5')!.priceInputPerM, shipped.forModel('claude-opus-5-5')!.priceInputPerM);
  assert.equal(copy.scoresOf('claude-opus-5-5')?.overall, 56.7, 'the app finds the scores by the engine id');
});

test('the command: --out is required, the table is read from --table or the committed one, LF only', async () => {
  const temp = tempDir('model-priors-');
  try {
    const out = path.join(temp.dir, 'model-priors.json');
    const table = path.join(temp.dir, 'table.json');
    writeFileSync(table, JSON.stringify(TABLE_JSON));
    const lines: string[] = [];
    assert.equal(await main(['--out', out, '--table', table], (line) => lines.push(line)), 0);
    const text = readFileSync(out, 'utf8');
    assert.equal(text.includes('\r'), false);
    const written = JSON.parse(text);
    assert.ok(feedCopy(written));
    assert.match(String(written.version), /^\d{4}-\d{2}-\d{2}$/);
    assert.deepEqual(Object.keys(written.scores), ['claudeopus55', 'gpt62sol']);
    assert.deepEqual(lines, ['Model table: 2 model bases, 1 texts', `wrote ${out} (version ${judgment.version}, ${judgment.models.length} models)`]);
    await assert.rejects(main([], () => {}), /--out is required/);
    const run = spawnSync(process.execPath, [SCRIPT, '--out', out], { encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr);
    assert.ok(Object.keys(JSON.parse(readFileSync(out, 'utf8')).scores).length >= 20, 'the committed table by default');
    assert.equal(spawnSync(process.execPath, [SCRIPT], { encoding: 'utf8' }).status, 1);
  } finally {
    temp.cleanup();
  }
});
