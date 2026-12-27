// Checks the model table's raw figures against the sources as they stand now (20.12.2026): for every model in the table, or
// the ones --model names, each source's figures as the table was built from them – table.json's `sources`; AA's from the answer given with --aa (the
// openrouter-aa.json a table.mts --save run kept on this PC), as no AA figure is published (21.12.2026) – beside the same
// source read now, and the table's Arena first places beside Arena's. Each raw value is printed with its link; exit 1 when
// one differs or a source cannot be read.
//   node scripts/model-priors/check.mts [--table <table.json>] [--aa <openrouter-aa.json>] [--model <name>]…
//   --live <dir>  read "now" from a recorded folder (table.mts --recorded) instead of the network
// AA comes via OpenRouter as in table.mts: with OPENROUTER_API_KEY from its Data API, else from its public model list; the
// key is never printed, and in GitHub Actions, whose log is public, neither are AA's figures: only whether they are the
// same. Without --aa, AA is not checked, which fails the check: no source passes unchecked. An --aa answer whose figures do not match the table's aaDigest fails as well. A source that lists a model neither then nor now marks
// nothing ("–"); a model no source lists fails, and so does a table without a model.
// The workflow .github/workflows/model-priors.yml runs it once a day and after each change of the table's scripts (22.12.2026).
// Owns: the comparison and its exit code. Never: writes a file, or changes the table.

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { AA_VIA, fetchText, FIRSTS, matchModels, RECORDS, SOURCE_IDS, SOURCES, statedEffort, URLS } from './sources.mts';
import type { Answer, Answers, Env, Figure, First, SourceId } from './sources.mts';
import { aaDigest, firstsText, readLast } from './table.mts';
import type { Row } from './table.mts';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ARENA_DATA = 'https://huggingface.co/datasets/lmarena-ai/leaderboard-dataset';
/** Arena's dataset server answers 503 now and then: a read is tried this often, a little longer apart each time. */
const TRIES = 4;
const WAIT_MS = 5000;

/** A source's link for its raw values. */
export const linkOf = (id: SourceId) => (id === 'aa' ? AA_VIA.models : URLS[id]);
/** One raw figure as the source gave it: its score, cost per task and cost per solved task. */
export const figureText = (figure: Figure) => [`${figure.score}`, ...(figure.cost !== undefined ? [`$${figure.cost} per task`] : []), ...(figure.solved !== undefined ? [`$${figure.solved} per solved task`] : [])].join(', ');

/**
 * A model's figures in one answer by their name there; the effort stands beside a name that does not state it (DeepSWE keeps
 * it in a column of its own), and two rows of one name stand together, in one order whichever came first.
 */
function figuresOf(answer: Answer, mine: (figure: Figure) => boolean): Map<string, string> {
  const texts = new Map<string, string[]>();
  for (const figure of answer.figures.filter(mine)) {
    const name = figure.effort && !statedEffort(figure.name) ? `${figure.name} (${figure.effort})` : figure.name;
    texts.set(name, [...(texts.get(name) ?? []), figureText(figure)]);
  }
  return new Map([...texts].map(([name, found]) => [name, found.sort().join(' and ')]));
}

/** What was read now: an answer, or why there is none. */
export type Now<T> = T | { error: string };
const failed = <T,>(now: Now<T>): now is { error: string } => typeof now === 'object' && now !== null && 'error' in now && typeof (now as { error: unknown }).error === 'string';

/**
 * The raw figures of each model in `models` (a name, or a row of the table: two snapshots of one model can share a name,
 * never a key), source by source, as stored and as read now, and Arena's first places as the table names them and as Arena
 * ranks now; `differ` counts each figure that changed, came, went or could not be read. A
 * source in `unnamed` shows only that its figures are the same or differ, not what they are.
 */
export function compare(stored: Answers, now: Partial<Record<SourceId, Now<Answer>>>, models: readonly (string | Row)[], rows: readonly Row[], firsts: Now<readonly First[]>, unnamed: readonly SourceId[] = []): { lines: string[]; differ: number } {
  const lines: string[] = [];
  let differ = 0;
  const mark = (same: boolean) => {
    if (!same) differ += 1;
    return same ? '✔' : '✖';
  };
  // the keys the table gave: a name without its maker meets its row as it did there ("Hy4 (High)" → "tencent hy4")
  const { keyFor } = matchModels(stored);
  for (const model of models) {
    const { name, key } = typeof model === 'string' ? { name: model, key: keyFor(model) } : model;
    const row = rows.find((entry) => entry.key === key);
    lines.push('', `${name}${row ? '' : ' – not in the table'}`);
    if (!row) differ += 1;
    // a source not compared is already counted once; "no source lists it" then would count the same gap again
    let listed = 0, unread = 0;
    for (const id of SOURCE_IDS) {
      const source = SOURCES[id].name, read = now[id], link = linkOf(id);
      if (!stored[id] && read === undefined) continue;
      if (read === undefined || failed(read)) {
        unread += 1;
        lines.push(`  ${mark(false)} ${source}: not read now (${read?.error ?? 'not asked'}) – ${link}`);
        continue;
      }
      if (!stored[id]) {
        unread += 1;
        lines.push(`  ${mark(false)} ${source}: no stored answer to compare – ${link}`);
        continue;
      }
      const mine = (figure: Figure) => keyFor(figure.name) === key;
      const before = figuresOf(stored[id], mine), after = figuresOf(read, mine);
      const names = [...new Set([...before.keys(), ...after.keys()])].sort();
      listed += names.length;
      if (!names.length) lines.push(`  – ${source}: none listed, then or now – ${link}`);
      for (const figure of names) {
        const was = before.get(figure), is = after.get(figure);
        const shown = unnamed.includes(id) ? (was === is ? 'the same' : 'differs') : `${was ?? 'none'}${was === is ? '' : ` → now ${is ?? 'none'}`}`;
        lines.push(`  ${mark(was === is)} ${source} "${figure}": ${shown} – ${link}`);
      }
    }
    if (!listed && !unread) lines.push(`  ${mark(false)} no source lists it: a name that changed, or a model the sources dropped`);
    if (failed(firsts)) lines.push(`  ${mark(false)} Arena rank 1: not read now (${firsts.error}) – ${ARENA_DATA}`);
    else {
      const was = row?.firsts ?? 'none', is = firstsText(firsts, key, keyFor) ?? 'none';
      lines.push(`  ${mark(was === is)} Arena rank 1 on: ${was}${was === is ? '' : ` → now ${is}`} – ${ARENA_DATA}`);
    }
  }
  return { lines, differ };
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
async function reading<T>(read: () => Promise<T>, tries = 1): Promise<Now<T>> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await read();
    } catch (error) {
      if (attempt >= tries) return { error: error instanceof Error ? error.message : String(error) };
      await sleep(WAIT_MS * attempt);
    }
  }
}

/** The command; returns the exit code. */
export async function main(args: readonly string[], env: Env, print: (line: string) => void = console.log): Promise<number> {
  const { values } = parseArgs({ args: [...args], options: { table: { type: 'string' }, aa: { type: 'string' }, live: { type: 'string' }, model: { type: 'string', multiple: true } } });
  const file = path.resolve(values.table ?? path.join(HERE, 'model-table.json'));
  const stored: Answers = readLast(file);
  const { rows = [], aaDigest: digest } = JSON.parse(readFileSync(file, 'utf8')) as { rows?: Row[]; aaDigest?: string };
  const recorded = values.live && path.resolve(values.live);
  const now: Partial<Record<SourceId, Now<Answer>>> = {};
  let notBuiltFrom = false;
  if (values.aa) {
    stored.aa = RECORDS.aa.read(readFileSync(values.aa, 'utf8'));
    // the table keeps only a digest of AA's figures: it shows whether --aa is the answer the table was built from
    notBuiltFrom = digest !== aaDigest(stored.aa);
  }
  for (const id of SOURCE_IDS) {
    if (id === 'aa' && !values.aa) {
      now.aa = { error: 'no --aa: the AA answer the table was built from is not kept beside it' };
      continue;
    }
    const { file: recordedFile, read } = RECORDS[id];
    now[id] = await reading(async () => read(recorded ? readFileSync(path.join(recorded, recordedFile), 'utf8') : await fetchText(id, undefined, env)), recorded ? 1 : TRIES);
  }
  const firsts = await reading(async () => FIRSTS.read(recorded ? readFileSync(path.join(recorded, FIRSTS.file), 'utf8') : await FIRSTS.text()), recorded ? 1 : TRIES);
  // no model is named here: a new one is checked from the day the table has it (26.12.2026)
  const models = values.model?.length ? values.model : rows;
  const compared = compare(stored, now, models, rows, firsts, env.GITHUB_ACTIONS === 'true' ? ['aa'] : []);
  const differ = compared.differ + (notBuiltFrom ? 1 : 0) + (models.length ? 0 : 1);
  const shown = path.relative(process.cwd(), file);
  print(`The raw figures of ${shown && !shown.startsWith('..') ? shown : file} against the sources now${recorded ? ` (as recorded in ${recorded})` : ''}: stored → now.`);
  if (notBuiltFrom) print(`✖ ${SOURCES.aa.name}: ${values.aa} is not the answer the table was built from (${digest ? 'its digest differs' : 'the table names none'}) – ${linkOf('aa')}`);
  if (!models.length) print('✖ no model to check: the table has no row.');
  for (const line of [...compared.lines, '']) print(line);
  print(differ ? `✖ ${differ} value(s) differ from the sources now or could not be read: rebuild the table (table.mts) or look into the source.` : '✔ Every raw value matches the sources now.');
  return differ ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main(process.argv.slice(2), process.env).then(
    (code) => { process.exitCode = code; },
    (error: unknown) => { console.error(`model-table check: ${error instanceof Error ? error.message : String(error)}`); process.exitCode = 1; },
  );
}
