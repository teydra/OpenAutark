// B-089 (11.11.2026, code audit): what a file tool or a cut output leaves out says truthfully how to get it.
//  - files.read's window stays below the tool-output cap, so a long file keeps its "continue with fromLine" line;
//  - a cut output (shell.exec above 24,000 characters) names the stored text's path and the files.read call that goes on;
//    without a stored copy it names no way; a short first line before one huge line shows the first 6,000 characters and names
//    the line that holds the cut (review fix 11.11.);
//  - at the 8 MB read bound files.read says that the file goes on; files.list counts the entries past its first 500.

import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { tempDir } from '../store/helpers.ts';
import { LIST_ENTRIES } from '../../../src/runtime/tools/builtin/file-list.ts';
import { fileTools } from '../../../src/runtime/tools/builtin/files.ts';
import { LINE_READ_BYTES, WINDOW_CHARS, lineWindow } from '../../../src/runtime/tools/builtin/file-window.ts';
import { finalizeOutput, MAX_TEXT_CHARS } from '../../../src/runtime/tools/outputs.ts';
import type { FileStore, SecretService } from '../../../src/runtime/contracts.ts';
import type { ToolOutput } from '../../../src/runtime/tools/types.ts';

const TEMP = tempDir('wf-files-cut-');
after(() => TEMP.cleanup());

const secrets = { redact: (value: string) => value } as unknown as SecretService;
const textOf = (out: ToolOutput) => out.content.map((part) => ('text' in part ? part.text : '')).join('');
const ctx = () => ({ services: { paths: { workspace: TEMP.dir } }, agent: { id: 'ag_1' }, runId: 'run_1', mode: 'general', status: () => undefined }) as never;
const tool = (name: string) => fileTools().find((entry) => entry.name === name)!;
/** A store that keeps blobs as files below the temp folder (as files/store.ts does under blobs/). */
const store = (): FileStore => {
  const dir = path.join(TEMP.dir, 'blobs');
  mkdirSync(dir, { recursive: true });
  let n = 0;
  return {
    put: async (data: Uint8Array) => { const id = `blob${++n}`; writeFileSync(path.join(dir, id), data); return { id } as never; },
    path: (id: string) => path.join(dir, id),
  } as unknown as FileStore;
};
const numbered = (count: number, width = 60) => Array.from({ length: count }, (_, i) => `line ${i + 1} ${'x'.repeat(width)}`).join('\n');

test('files.read of a long file: the window fits under the tool-output cap, so its continuation line reaches the model', async () => {
  assert.ok(WINDOW_CHARS < MAX_TEXT_CHARS);
  const file = path.join(TEMP.dir, 'long.log');
  writeFileSync(file, numbered(2_000)); // ~140k characters
  const read = await tool('files.read').run({ path: file } as never, ctx()) as ToolOutput;
  const { output } = await finalizeOutput(read, { secrets, files: store() }, 'files.read');
  const shown = textOf(output);
  assert.ok(!shown.includes('[output truncated'), 'not cut again');
  const next = Number(/continue with files\.read fromLine: (\d+)/.exec(shown)?.[1]);
  assert.ok(next > 200, `continues at ${next}`);
  const again = textOf(await tool('files.read').run({ path: file, fromLine: next } as never, ctx()) as ToolOutput);
  assert.ok(again.startsWith(`line ${next} `));
});

test('a cut output names the stored text and the files.read call that goes on after the shown lines', async () => {
  const long = numbered(600); // ~40k characters, as a shell.exec output
  // identity-sync P4: the stored copy lies on this PC – the note names it by its number (device: 3).
  const { output, blobIds } = await finalizeOutput({ content: [{ type: 'text', text: long }] }, { secrets, files: store(), numbers: { self: () => ({ user: 1, device: 3 }) } }, 'shell.exec');
  const shown = textOf(output);
  assert.equal(blobIds.length, 1);
  assert.ok(shown.length < 7_000);
  const note = /\[output truncated: (\d+) chars, \d+ left out here between the first (\d+) and the last \d+; all (\d+) lines are stored – files\.read path: ("[^"]+"), device: 3, fromLine: (\d+), or context\.restore of this call\] …\n/.exec(shown);
  assert.ok(note, shown.slice(-300));
  const [, total, head, lines, stored, from] = note!;
  const tail = shown.slice(shown.indexOf('] …\n') + 4);
  assert.ok(long.endsWith(`\n${tail}`) && tail.length > 1_000, 'the tail shows whole lines up to the end');
  assert.deepEqual([Number(total), Number(lines)], [long.length, 600]);
  assert.ok(shown.startsWith(long.slice(0, Number(head))) && long[Number(head)] === '\n', 'the head ends at a whole line');
  const rest = textOf(await tool('files.read').run({ path: JSON.parse(stored), fromLine: Number(from) } as never, ctx()) as ToolOutput);
  assert.ok(rest.startsWith(`line ${from} `), 'the named call opens what comes next');
});

test('a short first line and one line far past the cap: the first 4,000 and last 2,000 characters show and the note reads on from the line that holds the cut', async () => {
  const long = `Status: 200\n${'y'.repeat(100_000)}`;
  const { output } = await finalizeOutput({ content: [{ type: 'text', text: long }] }, { secrets, files: store() }, 'shell.exec');
  const shown = textOf(output);
  const note = /\[output truncated: (\d+) chars, (\d+) left out here between the first (\d+) and the last (\d+); all (\d+) lines are stored – files\.read path: "[^"]+", fromLine: (\d+), or context\.restore of this call; the cut is inside line 2, so use the shell to read the stored path from character offset 4000\] …\n/.exec(shown); // no number here yet: no device part
  assert.ok(note, shown.slice(-300));
  assert.deepEqual(note!.slice(1, 5).map(Number), [long.length, long.length - 6_000, 4_000, 2_000], 'not just "Status: 200"');
  assert.ok(shown.startsWith(long.slice(0, 4_000)) && shown.endsWith(long.slice(-2_000)));
  assert.equal(Number(note![5]), 2);
  assert.equal(Number(note![6]), 2, 'line 2 holds the cut – it is the one to read on from');

  const lines = numbered(600);
  const whole = textOf((await finalizeOutput({ content: [{ type: 'text', text: lines }] }, { secrets, files: store() }, 'shell.exec')).output);
  const head = Number(/the first (\d+) and/.exec(whole)?.[1]);
  assert.equal(lines[head], '\n', 'ordinary lines: the head ends at a whole line');
  assert.equal(Number(/fromLine: (\d+), or context/.exec(whole)?.[1]), lines.slice(0, head).split('\n').length + 1, 'and the next line is named');
});

test('a long output that fails at its end: the exit code and the error at the end reach the model', async () => {
  const log = `${numbered(600)}\nError: build failed in step 7\nexit code: 2`;
  const shown = textOf((await finalizeOutput({ content: [{ type: 'text', text: log }] }, { secrets, files: store() }, 'shell.exec')).output);
  assert.ok(shown.length < 7_000, 'still cut');
  assert.ok(shown.endsWith('Error: build failed in step 7\nexit code: 2'), shown.slice(-300));
});

test('a cut output without a stored copy says how much was cut and names no way', async () => {
  const failing = { put: async () => { throw new Error('disk full'); }, path: () => '' } as unknown as FileStore;
  const { output } = await finalizeOutput({ content: [{ type: 'text', text: numbered(600) }] }, { secrets, files: failing }, 'shell.exec');
  const shown = textOf(output);
  assert.match(shown, /\[output truncated: \d+ chars, \d+ left out here between the first \d+ and the last \d+; no stored copy of the rest\] …\n/);
  assert.ok(!/files\.read/.test(shown));
});

test('at the 8 MB read bound files.read says the file goes on instead of "nothing from line N on"', () => {
  const start = numbered(1_000);
  const size = 20 * 1024 * 1024;
  const past = lineWindow(start, { fromLine: 5_000 }, { size, readBytes: LINE_READ_BYTES });
  assert.ok(!/nothing from line/.test(past), past);
  assert.match(past, /Line 5000 lies further on: the first 8\.0 MB of this 20\.0 MB file hold 999 lines, and files\.read reads no further/);
  const end = lineWindow(start, { fromLine: 990 }, { size, readBytes: LINE_READ_BYTES });
  assert.match(end, /\[Lines 990–999 of at least 999 shown – the file goes on: the first 8\.0 MB/);
  assert.ok(!/fromLine: 1000/.test(end), 'no continuation that would only say the same');
  const whole = lineWindow('a\nb', { fromLine: 9 }, { size: 3, readBytes: 3 });
  assert.equal(whole, '[The file has 2 lines; nothing from line 9 on.]', 'a file read to its end says so as before');
  const big = lineWindow(start, {}, { size: 2 * 1024 * 1024, readBytes: 256 * 1024 });
  assert.ok(!/files\.search/.test(big), 'files.search reads no content of a file above 1 MB');
});

test('files.list counts the entries past its first 500', async () => {
  const dir = path.join(TEMP.dir, 'many');
  mkdirSync(dir, { recursive: true });
  for (let i = 0; i < LIST_ENTRIES + 37; i++) writeFileSync(path.join(dir, `f${i}.txt`), '');
  const shown = textOf(await tool('files.list').run({ path: dir } as never, ctx()) as ToolOutput).split('\n');
  assert.equal(shown.length, LIST_ENTRIES + 1);
  assert.equal(shown.at(-1), `[${LIST_ENTRIES} of ${LIST_ENTRIES + 37} entries shown; 37 more are in this folder – files.search with a part of a name and this path finds them.]`);
});

test('files.read cut inside line 1: the line is named partial and read again with more bytes, never skipped to line 2', async () => {
  const file = path.join(TEMP.dir, 'rate.txt');
  writeFileSync(file, 'rate=45\nnext');
  const read = async (args: Record<string, unknown>) => textOf(await tool('files.read').run({ path: file, ...args } as never, ctx()) as ToolOutput);
  const first = await read({ maxBytes: 4 });
  assert.ok(!/fromLine: 2/.test(first), first);
  assert.match(first, /^rate\n\[Line 1 is only partly shown/);
  assert.equal(await read({ maxBytes: Number(/files\.read maxBytes: (\d+)/.exec(first)?.[1]) }), 'rate=45\nnext', 'the named call shows the whole line');

  writeFileSync(file, `${'y'.repeat(300_000)}\nnext`); // longer than one window: no retry that would only say the same
  const huge = await read({});
  assert.ok(huge.length < MAX_TEXT_CHARS && !/maxBytes:/.test(huge), huge.slice(-300));
  assert.match(huge, /files\.read shows no more of line 1/);
});
