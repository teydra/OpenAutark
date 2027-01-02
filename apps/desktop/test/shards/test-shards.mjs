// Which test files each shard of a CI round runs, spread by measured time so that the shards take about as long as each
// other (node --test-shard deals the files out in name order and knows nothing about time).
//
// Use, from apps/desktop (.github/workflows/build.yml, jobs `suite` and `window`):
//   node test/shards/test-shards.mjs <suite|window> <shard> <shards>   prints the files of that shard, one per line
// Longest first onto the shard with the least so far. A file that is not in test-times.json beside it counts with the
// set's `other` seconds, so a new test file runs without anyone listing it.
//
// Renew the times when the shards of a round drift apart: each shard's log has one line `test-file-time <s> <file>` per
// file (test-file-times.mjs). Save the logs of the suite and window jobs of one green round
// (gh api --allow-escape-sequences repos/<owner>/<repo>/actions/jobs/<job id>/logs > <file>) and run
//   node test/shards/test-shards.mjs renew <log file> ...
//
// Owns: the split of the test files over the shards. Never: leaves a file out or runs one twice – all shards together
// are exactly the files of the set's glob, and a shard with no file is an error, not a green job.

import { globSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..', '..');
const table = path.join(here, 'test-times.json');

export const SETS = { suite: 'test/unit/**/*.test.ts', window: 'test/ui/**/*.test.mjs' };

// The table lists a file from this many seconds on; the shorter ones count with the middle of their own times.
const LISTED_FROM = { suite: 3, window: 0 };

const byName = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

export function filesOf(set) {
  if (!Object.hasOwn(SETS, set)) throw new Error(`unknown set of tests: ${set}`);
  const files = globSync(SETS[set], { cwd: root }).map((file) => file.replaceAll('\\', '/')).sort(byName);
  // node --test reads its arguments as globs: a name with such a character could match nothing and silently not run.
  const odd = files.find((file) => !/^[\w./-]+$/.test(file));
  if (odd) throw new Error(`a test file name may hold letters, digits, _ . - only: ${odd}`);
  return files;
}

export const timesOf = (set) => JSON.parse(readFileSync(table, 'utf8'))[set];

export function split(files, times, shards) {
  if (!Number.isInteger(shards) || shards < 1) throw new Error(`not a number of shards: ${shards}`);
  const seconds = (file) => times.files[file] ?? times.other;
  const result = Array.from({ length: shards }, () => ({ seconds: 0, files: [] }));
  for (const file of [...files].sort((a, b) => seconds(b) - seconds(a) || byName(a, b))) {
    const least = result.reduce((best, shard) => (shard.seconds < best.seconds ? shard : best));
    least.files.push(file);
    least.seconds += seconds(file);
  }
  if (result.some((shard) => shard.files.length === 0)) throw new Error(`${files.length} files leave one of ${shards} shards empty`);
  return result;
}

export function timesFromLogs(logs) {
  const measured = new Map();
  for (const log of logs) {
    for (const [, time, file] of log.matchAll(/test-file-time (\d+(?:\.\d+)?) (test\/\S+)/g)) measured.set(file, Number(time));
  }
  return measured;
}

function renew(logFiles) {
  const measured = timesFromLogs(logFiles.map((file) => readFileSync(file, 'utf8')));
  const tables = JSON.parse(readFileSync(table, 'utf8'));
  for (const set of Object.keys(SETS)) {
    const files = filesOf(set).filter((file) => measured.has(file));
    if (files.length === 0) continue;
    const sorted = files.map((file) => measured.get(file)).sort((a, b) => a - b);
    const short = sorted.filter((time) => LISTED_FROM[set] === 0 || time < LISTED_FROM[set]);
    const other = Math.max(1, Math.round(short[Math.floor(short.length / 2)] ?? 1));
    const listed = files.filter((file) => measured.get(file) >= LISTED_FROM[set]);
    listed.sort((a, b) => measured.get(b) - measured.get(a) || byName(a, b));
    tables[set] = { other, files: Object.fromEntries(listed.map((file) => [file, Math.max(1, Math.round(measured.get(file)))])) };
    console.log(`${set}: times of ${files.length} of ${filesOf(set).length} files, ${listed.length} listed, others ${other} s`);
  }
  writeFileSync(table, `${JSON.stringify(tables, null, 1)}\n`);
}

function main([first, ...rest]) {
  if (first === 'renew') return renew(rest);
  const [shard, shards] = rest.map(Number);
  const files = filesOf(first);
  const mine = split(files, timesOf(first), shards)[shard - 1];
  if (!mine) throw new Error(`no shard ${rest[0]} of ${rest[1]}`);
  console.error(`${first} shard ${shard} of ${shards}: ${mine.files.length} of ${files.length} files, about ${Math.round(mine.seconds)} s by test/shards/test-times.json`);
  process.stdout.write(`${mine.files.join('\n')}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2));
