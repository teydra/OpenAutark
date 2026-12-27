// What the Context view rests on besides its blocks: long texts in pieces and their rows, the rail's ticks, and the one "Copy as file" control
// on each platform (ui/team/context-pieces.ts, ui/team/context-file.ts, main/clipboard-file.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, utimesSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { copyAsFile } from '../../../src/main/clipboard-file.ts';
import { contextFileName as allowedName } from '../../../src/main/ipc-args.ts';
import { overlay, wholeText, type ContextBlock } from '../../../src/shared/text/context-text.ts';
import { contextFileName, copyContextFile, type ContextFileDeps } from '../../../src/ui/team/context-file.ts';
import { blockKeys, foldRows, railIndex, railKind, railTicks, skillNames, textParts, textPieces, textRows, type RailKind } from '../../../src/ui/team/context-pieces.ts';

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
  assert.deepEqual(['', 'short', 'a\nb\n\nc', 'x'.repeat(161), `${'x'.repeat(80)}\ny`, 'a\n', 'a\n\n'].map((text) => textRows(text, 80)), [1, 1, 4, 3, 2, 1, 2]);
  assert.equal(textRows('x'.repeat(161), 40), 5, 'a phone has fewer characters in a row');
  const text = Array.from({ length: 900 }, (_, i) => `line ${i}`).join('\n');
  assert.equal(textRows(text), 900);
});

test('a part drawn in pieces, cut where the rail jumps to and around the models table, which keeps its columns', () => {
  const text = '# Models\nThe models that can run now.\nmodel | overall | note\nOpus | 9 | slow \\| dear\nHaiku | 4 | quick\nFigures: a source (CC BY).';
  const parts = textParts(text, [{ at: 0, to: text.length, name: 'models' }]);
  assert.equal(parts.map((part) => part.text).join(''), text);
  assert.deepEqual(parts.map((part) => [part.section, part.inside, part.table?.rows.length]), [['models', 'models', undefined], [undefined, 'models', 2], [undefined, 'models', undefined]]);
  assert.deepEqual(parts[0]!.rows, { '--wide': 2, '--narrow': 2 });
  assert.deepEqual(parts[1]!.table!.columns, ['model', 'overall', 'note']);
  assert.deepEqual(parts[1]!.table!.rows[0], ['Opus', '9', 'slow \\| dear']);
  // The text behind the cards begins with its words: a line break first would draw an empty line under the last card. A blank line stays one.
  assert.equal(parts[2]!.text, 'Figures: a source (CC BY).');
  const table = 'model | overall\nOpus | 9';
  assert.deepEqual([`${table}\n\n# Now`, `${table}\n`, table].map((one) => textParts(one).map((part) => part.text)), [[`${table}\n`, '\n# Now'], [`${table}\n`], [table]]);
  assert.deepEqual(textParts('model | overall\nno table, its rows do not fit | a | b').map((part) => part.table), [undefined]);
  // Every piece says which part it stands in, a long one's later pieces too, and the text around it none.
  const list = `# My skills\n${'- one – what it is for\n'.repeat(600)}\n`, around = `Before.\n\n${list}# Now\nMonday.`, at = around.indexOf('# My');
  const pieces = textParts(around, [{ at, to: at + list.length, name: 'skills' }]);
  assert.equal(pieces.map((part) => part.text).join(''), around);
  assert.equal(pieces.filter((part) => part.inside).map((part) => part.text).join(''), list);
  assert.deepEqual([pieces.length > 4, pieces.filter((part) => part.section).length, pieces[1]!.section], [true, 1, 'skills']);
});

test("a skill's name is found where its line begins, and the text stays the same", () => {
  const text = '# My skills\nI open it: knowledge.open <name> – then I work.\n- memory – I read this – before I keep something\n- rich-answers – tables - and charts – too\n  - deeper – no name\n(+2 more – see skills.list)\n';
  const bits = skillNames(text);
  assert.equal(bits.join(''), text);
  assert.deepEqual(bits.filter((_, i) => i % 2), ['memory', 'rich-answers']);
  assert.deepEqual(skillNames('no list'), ['no list']);
});

test('a block keeps its key when blocks before it come or go, and equal blocks stay apart', () => {
  const call = { kind: 'call', head: 'tool_use', body: 'name: files__read' }, said = { kind: 'user', head: 'user', body: 'Hi' };
  const before = blockKeys([said, call, call]), after = blockKeys([{ kind: 'plain', head: '', body: 'left out' }, said, call, call, { kind: 'agent', head: 'assistant', body: 'Done' }]);
  assert.deepEqual(after.slice(1, 4), before);
  assert.equal(new Set(after).size, 5);
});

test('the rail: a tick per mark while there is room, else neighbours share one, which looks like the most telling of them', () => {
  assert.deepEqual(railTicks(['person', 'own', 'call'], 100), [{ at: 0, kind: 'person', stop: 0 }, { at: 0.5, kind: 'own', stop: 1 }, { at: 1, kind: 'call', stop: 2 }]);
  assert.deepEqual(railTicks(['result', 'call', 'own', 'input', 'person', 'result'], 1), [{ at: 0, kind: 'person', stop: 4 }]);
  assert.deepEqual(railTicks(['result', 'call', 'own', 'input'], 1), [{ at: 0, kind: 'input', stop: 3 }]);
  // A long chat: 500 blocks, a person speaks to the agent every 100th, it answers every 25th, the rest is its work with tools.
  const long = Array.from({ length: 500 }, (_, i): RailKind => (i % 100 === 3 ? 'person' : i % 25 === 7 ? 'own' : i % 2 ? 'result' : 'call'));
  const ticks = railTicks(long, 100);
  assert.equal(ticks.length, 100);
  assert.deepEqual([ticks[0]!.at, ticks.at(-1)!.at], [0, 1]);
  assert.deepEqual(['person', 'own', 'call', 'result'].map((kind) => ticks.filter((tick) => tick.kind === kind).length), [5, 20, 75, 0], 'nobody who spoke is lost in a shared tick');
  assert.ok(ticks.every((tick) => long[tick.stop] === tick.kind), 'a press lands on the block the tick shows');
  assert.deepEqual(railTicks([], 10), []);
  assert.equal(railIndex(0, 5000), 0);
  assert.equal(railIndex(1, 5000), 4999);
  assert.equal(railIndex(-1, 3), 0);
  assert.equal(railIndex(2, 3), 2);
});

test('what the rail marks, and the rows a folded piece holds', () => {
  const marks = [{ kind: 'user' }, { kind: 'system', area: 'chat' }, { kind: 'system', area: 'system' }, { kind: 'agent' }, { kind: 'call' }, { kind: 'result' }, { kind: 'tool', tools: 1 }, { kind: 'work' }, { kind: 'plain' }]
    .map((block) => railKind({ head: '', body: '', ...block } as ContextBlock));
  assert.deepEqual(marks, ['input', 'input', undefined, 'own', 'call', 'result', 'call', undefined, undefined]);
  // A person's chat line, by its label: the owner, or their device's number behind the name. A colleague has neither.
  const said = (body: string) => railKind({ head: '', body, kind: 'user' } as ContextBlock);
  assert.equal(said('[1.1.2 "Release" · Alex (CEO) · 09:14 #7]\nShip it'), 'person');
  assert.equal(said('As things stand:\n[1.1.2 · Kim 2.1 · 09:14 #8] thanks'), 'person');
  assert.equal(said('[1.4 "Sprint" · Robin (CEO) 1.6 (quiet) · 24.12 #12] news'), 'person');
  assert.equal(said('[1.1.2 · Builder · 09:14 #9]\nDone'), 'input');
  assert.equal(said('[1.1.2 · 09:14 #10] · Release 2.1 is out'), 'input');
  assert.equal(said('You were woken for your task.'), 'input');
  // A tool's row: its name, and its description in two rows at most.
  assert.deepEqual([foldRows('call', 'x'.repeat(300)), foldRows('tool', ''), foldRows('tool', 'short'), foldRows('tool', 'x'.repeat(300))], [1, 1, 2, 3]);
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
