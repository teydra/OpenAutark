// What the Context view rests on besides its blocks: long texts in pieces and their rows, the rail's ticks, and the one "Copy as file" control
// on each platform (ui/team/context-pieces.ts, ui/team/context-file.ts, main/clipboard-file.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, utimesSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { copyAsFile } from '../../../src/main/clipboard-file.ts';
import { contextFileName as allowedName } from '../../../src/main/ipc-args.ts';
import { overlay, wholeText } from '../../../src/shared/text/context-text.ts';
import { contextFileName, copyContextFile, type ContextFileDeps } from '../../../src/ui/team/context-file.ts';
import { blockKeys, railIndex, railTicks, textPieces, textRows } from '../../../src/ui/team/context-pieces.ts';

test('a long text in pieces is the same text, cut at line ends and never inside a character', () => {
  const lines = Array.from({ length: 4000 }, (_, i) => `line ${i}`).join('\n');
  const pieces = textPieces(lines);
  assert.equal(pieces.join(''), lines);
  assert.ok(pieces.length > 5 && pieces.slice(0, -1).every((piece) => piece.endsWith('\n') && piece.length <= 4000));
  const faces = `x${'😀'.repeat(6000)}`;
  assert.equal(textPieces(faces).join(''), faces);
  assert.ok(textPieces(faces).every((piece) => piece.isWellFormed()));
  assert.deepEqual(textPieces('short'), ['short']);
});

test('a context of 1 MB is drawn whole at once: its arithmetic grows with its length, also for a text without line ends', () => {
  const lines = (chars: number) => Array.from({ length: Math.ceil(chars / 60) }, (_, i) => `${String(i).padStart(6)} ${'word '.repeat(10)}`).join('\n');
  const raw = JSON.stringify({ system: lines(150_000), tools: Array.from({ length: 150 }, (_, i) => ({ name: `tool_${i}`, input_schema: { text: lines(1500) } })),
    messages: Array.from({ length: 300 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: i === 100 ? 'x'.repeat(300_000) : lines(1200) })) });
  assert.ok(raw.length > 1_000_000);
  const draw = (read: () => Array<{ kind: string; head: string; body: string }>) => {
    const start = performance.now();
    const blocks = read();
    blockKeys(blocks);
    for (const { body: text } of blocks) {
      const pieces = textPieces(text);
      assert.ok(pieces.join('') === text && pieces.every((piece) => piece.length <= 6001 && textRows(piece) > 0), 'the whole text, in pieces');
    }
    return performance.now() - start;
  };
  const whole = draw(() => overlay(wholeText(raw)));
  assert.ok(whole < 3000, `1 MB took ${Math.round(whole)} ms`);
  const long = draw(() => [{ kind: 'user', head: 'user', body: 'x'.repeat(16_000_000) }]);
  assert.ok(long < 3000, `16 MB without a line end took ${Math.round(long)} ms`); // under 50 ms here; with a look back over the whole text at each piece it was 16 s
});

test('a text\'s rows: one per line, a long line takes several, an empty text one', () => {
  assert.deepEqual(['', 'short', 'a\nb\n\nc', 'x'.repeat(161), `${'x'.repeat(80)}\ny`].map(textRows), [1, 1, 4, 3, 2]);
  const text = Array.from({ length: 900 }, (_, i) => `line ${i}`).join('\n');
  assert.equal(textRows(text), 900);
});

test('a block keeps its key when blocks before it come or go, and equal blocks stay apart', () => {
  const call = { kind: 'call', head: 'tool_use', body: 'name: files__read' }, said = { kind: 'user', head: 'user', body: 'Hi' };
  const before = blockKeys([said, call, call]), after = blockKeys([{ kind: 'plain', head: '', body: 'left out' }, said, call, call, { kind: 'agent', head: 'assistant', body: 'Done' }]);
  assert.deepEqual(after.slice(1, 4), before);
  assert.equal(new Set(after).size, 5);
});

test('the rail: a tick per message while there is room, else neighbours share one; every message is reachable', () => {
  assert.deepEqual(railTicks([true, false, true], 100), [{ at: 0, user: true }, { at: 0.5, user: false }, { at: 1, user: true }]);
  const many = railTicks(Array.from({ length: 5000 }, (_, i) => i % 50 === 0), 100);
  assert.equal(many.length, 100);
  assert.deepEqual([many[0]!.at, many.at(-1)!.at], [0, 1]);
  assert.ok(many.every((tick) => !tick.user), 'shared ticks are all alike, no wall of wide ones');
  assert.deepEqual(railTicks([], 10), []);
  assert.equal(railIndex(0, 5000), 0);
  assert.equal(railIndex(1, 5000), 4999);
  assert.equal(railIndex(-1, 3), 0);
  assert.equal(railIndex(2, 3), 2);
});

test('Copy as file: on the clipboard where the system can, else the phone\'s Downloads, else a download; the line says which', async () => {
  const at = new Date(2026, 11, 18, 9, 5).getTime(), name = 'context-2026-12-18-0905.txt';
  assert.equal(contextFileName(at), name);
  assert.equal(allowedName(name), name, 'main takes the name the page gives');
  const run = async (over: Partial<ContextFileDeps>, type: 'txt' | 'json' = 'txt') => {
    const log: string[] = [];
    await copyContextFile('text', at, type, {
      toClipboard: async () => false, toPhone: async () => false, blobs: () => true,
      saveBlob: (blob, file) => { log.push(`saved ${file} ${blob.size} ${blob.type}`); }, say: (title) => { log.push(title); }, ...over,
    });
    return log;
  };
  assert.deepEqual(await run({ toClipboard: async () => true }), ['File copied']);
  assert.deepEqual(await run({ toPhone: async () => true }), ['Saved to Downloads']);
  assert.deepEqual(await run({}), [`saved ${name} 4 text/plain;charset=utf-8`, 'File downloaded']);
  const json = 'context-2026-12-18-0905.json';
  assert.equal(allowedName(contextFileName(at, 'json')), json, 'main takes the JSON name too');
  assert.deepEqual(await run({}, 'json'), [`saved ${json} 4 application/json`, 'File downloaded']);
  await assert.rejects(run({ blobs: () => false }), /cannot save files/);
});

test('main writes the file and hands its path over outside the script; a failed run or another system answers false', async (t) => {
  const temp = mkdtempSync(path.join(os.tmpdir(), 'ctx-clip-'));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const runs: Array<{ args: string[]; env: NodeJS.ProcessEnv }> = [];
  const deps = { platform: 'win32' as const, env: { SystemRoot: 'C:\\Windows', PSModulePath: 'x' }, temp, run: async (_command: string, args: string[], env: NodeJS.ProcessEnv) => { runs.push({ args, env }); } };
  assert.equal(await copyAsFile('context-1.txt', 'Grüße', deps), true);
  const file = runs[0]!.env.AUTARK_COPY_FILE!;
  assert.equal(readFileSync(file, 'utf8'), 'Grüße');
  assert.equal(runs[0]!.args.join(' ').includes(temp), false);
  assert.equal('PSModulePath' in runs[0]!.env, false);
  utimesSync(path.dirname(file), new Date(0), new Date(0));
  assert.equal(await copyAsFile('context-1.txt', 'zwei', deps), true);
  const second = runs[1]!.env.AUTARK_COPY_FILE!;
  assert.notEqual(second, file, 'two copies of one minute never share a file');
  assert.deepEqual([existsSync(file), readFileSync(second, 'utf8')], [false, 'zwei'], 'a copy older than a day is gone');
  assert.equal(await copyAsFile('context-1.txt', 'x', { ...deps, run: async () => { throw new Error('no'); } }), false);
  assert.equal(await copyAsFile('context-1.txt', 'x', { ...deps, platform: 'linux' }), false);
});
