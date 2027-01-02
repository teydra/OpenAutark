// Parser tests: fence segmentation, streaming, stable indexes, lenient JSON (B-076: German and curly
// quotes inside strings stay), aliases, coercions, validation, repair notes (named by id, counted from 1)
// and limits – including typical malformed model output.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  appHtmlOf, appTodosOf, blockKey, parseAppInfo, parseMessage, parseUiFence,
  repairStreamingTail, uiBlocksOf,
} from '../../../src/shared/blocks/parse.ts';
import { repairNotesOf } from '../../../src/runtime/agents/repair-notes.ts';
import type { Part } from '../../../src/shared/blocks/parse.ts';
import { LIMITS } from '../../../src/shared/blocks/catalog.ts';

const F = '```';
const ui = (json: string): string => `${F}ui\n${json}\n${F}`;

function one(json: string) {
  const results = parseUiFence(json);
  assert.equal(results.length, 1);
  return results[0];
}
function ok(json: string) {
  const result = one(json);
  assert.ok(result.ok, result.ok ? '' : `expected ok, got: ${result.error}`);
  return result.block;
}
function kinds(parts: Part[]): string[] {
  return parts.map(p => p.kind);
}

// ---------------------------------------------------------------- segmentation

test('text, ui, text, mermaid, code are split in order', () => {
  const body = `Intro\n\n${ui('{"type":"callout","text":"Hi"}')}\n\nMiddle\n\n${F}mermaid\nflowchart LR\nA-->B\n${F}\n\n${F}ts\nconst a = 1;\n${F}\nEnd`;
  assert.deepEqual(kinds(parseMessage(body)), ['markdown', 'ui', 'markdown', 'mermaid', 'code', 'markdown']);
});

test('html and json fences are never live UI', () => {
  const parts = parseMessage(`${F}html\n<b>x</b>\n${F}\n${F}json\n{"type":"callout","text":"x"}\n${F}`);
  assert.deepEqual(kinds(parts), ['code', 'code']);
  assert.equal((parts[0] as { lang: string }).lang, 'html');
});

test('CRLF line endings are handled', () => {
  const parts = parseMessage(`a\r\n${F}ui\r\n{"type":"callout","text":"x"}\r\n${F}\r\nb`);
  assert.deepEqual(kinds(parts), ['markdown', 'ui', 'markdown']);
});

// ---------------------------------------------------------------- streaming

test('unclosed ui fence in a final message is accepted when the JSON is complete', () => {
  const parts = parseMessage(`${F}ui\n{"type":"callout","text":"x"}`);
  assert.equal(parts[0].kind, 'ui');
  assert.ok((parts[0] as { result: { ok: boolean } }).result.ok);
});

test('unclosed ui fence in a final message with cut JSON reports cut off', () => {
  const parts = parseMessage(`${F}ui\n{"type":"choice","question":"x","options":["a",`);
  const result = (parts[0] as Extract<Part, { kind: 'ui' }>).result;
  assert.equal(result.ok, false);
  if (!result.ok) { assert.match(result.error, /cut off/); assert.equal(result.ask, true); }
});

// ---------------------------------------------------------------- lenient JSON

test('JSON5-ish input: comments, trailing commas, single quotes, unquoted keys', () => {
  const block = ok(`{
    // a comment
    type: 'callout', /* inline */ tone: "success",
    text: 'It\\'s done',
  }`);
  assert.equal(block.type, 'callout');
  assert.equal(block.tone, 'success');
  assert.equal(block.text, "It's done");
});

test('smart quotes and Python literals are accepted', () => {
  const block = ok('{“type”: “choice”, “question”: “Go?”, “options”: [“Yes”, “No”], “multi”: False}');
  assert.equal(block.multi, false);
  assert.equal((block.options as unknown[]).length, 2);
});

test('German and curly quotes inside strings stay as written (B-076)', () => {
  const block = ok('{"type":"choice","id":"zuerst","question":"Was zuerst?","options":["Buch „Vom Modell zum Produkt“ fertig bekommen","Den “Launch” planen","Kurs ″Basics″"]}');
  assert.deepEqual((block.options as Array<{ label: string }>).map((option) => option.label), ['Buch „Vom Modell zum Produkt“ fertig bekommen', 'Den “Launch” planen', 'Kurs ″Basics″']);
  const titled = ok('{"type":"callout","text":"Er sagte: „Los geht’s“ – und ging."}');
  assert.equal(titled.text, 'Er sagte: „Los geht’s“ – und ging.');
});

test('an array produces one result per element; one bad element does not kill the others', () => {
  const results = parseUiFence('[{"type":"callout","text":"a"},{"type":"nope"},{"type":"callout","text":"c"}]');
  assert.deepEqual(results.map(r => r.ok), [true, false, true]);
});

test('__proto__ keys are dropped', () => {
  const block = ok('{"type":"callout","text":"x","__proto__":{"polluted":true}}');
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
  assert.equal(block.text, 'x');
});

// ---------------------------------------------------------------- types, aliases, validation

test('required props are enforced with a short error; ask errors produce repair notes', () => {
  const result = one('{"type":"choice","question":"Which?"}');
  assert.equal(result.ok, false);
  if (!result.ok) { assert.equal(result.error, '"options" missing in choice'); assert.equal(result.ask, true); }
  const notes = repairNotesOf(ui('{"type":"callout","text":"x"}') + '\n' + ui('{"type":"choice","question":"Which?"}'));
  assert.deepEqual(notes, ['[ui-error block "Which?" (2nd block): "options" missing in choice] I send that block again, fixed.']);
});

test('a repair note names the block by its id (else its question), counted from 1 – also when its JSON is broken (B-076)', () => {
  const body = [
    ui('{"type":"callout","text":"Plan"}'),
    ui('{"type":"choice","id":"tempo","question":"Wie schnell?","options":["Sofort","Später"]}'),
    ui('{"type":"choice","id":"zuerst","question":"Was zuerst?","options":["Buch “Vom Modell" fertig"]}'),
    ui('{"type":"approve"}'),
  ].join('\n');
  const notes = repairNotesOf(body);
  assert.equal(notes.length, 2);
  assert.match(notes[0], /^\[ui-error block "zuerst" \(3rd block\): invalid JSON: .+\] I send that block again, fixed\.$/);
  assert.equal(notes[1], '[ui-error block (4th block, approve): "action" missing in approve] I send that block again, fixed.');
});

test('unknown props are dropped; host-only props cannot be injected', () => {
  const block = ok('{"type":"approve","action":"Pay","approvalId":"apr_123","binding":true,"onClick":"x"}');
  assert.equal(block.approvalId, undefined);
  assert.equal(block.binding, undefined);
  assert.equal(block.onClick, undefined);
});

// ---------------------------------------------------------------- coercions per type

test('table: object rows infer columns, rows become arrays, rows limited', () => {
  const block = ok('{"type":"table","rows":[{"Name":"A","Price":3},{"Name":"B","Price":4}]}');
  assert.deepEqual((block.columns as Array<{ key: string }>).map(c => c.key), ['Name', 'Price']);
  assert.deepEqual(block.rows, [['A', '3'], ['B', '4']]);
  const rows = Array.from({ length: LIMITS.tableRows + 5 }, (_, i) => `[${i}]`).join(',');
  const big = ok(`{"type":"table","columns":["n"],"rows":[${rows}]}`);
  assert.equal((big.rows as unknown[]).length, LIMITS.tableRows);
  assert.equal(big.truncated, LIMITS.tableRows + 5);
});

test('form: field kinds aliased, names slugged, secret values never kept', () => {
  const block = ok('{"type":"form","fields":[{"label":"API Key","type":"password","value":"sk-123"},"Company name",{"name":"n","label":"Count","kind":"int","required":"true"}]}');
  const fields = block.fields as Array<Record<string, unknown>>;
  assert.equal(fields[0].kind, 'secret');
  assert.equal(fields[0].value, undefined);
  assert.equal(fields[1].name, 'company-name');
  assert.equal(fields[2].kind, 'number');
  assert.equal(fields[2].required, true);
});

test('tabs validate nested blocks and refuse nested ask blocks', () => {
  const block = ok('{"type":"tabs","tabs":[{"label":"A","blocks":[{"type":"callout","text":"x"}]},{"label":"B","blocks":[{"type":"choice","question":"q","options":["a"]}]}]}');
  const tabs = block.tabs as Array<{ blocks: Array<{ type: string; tone?: string }> }>;
  assert.equal(tabs[0].blocks[0].type, 'callout');
  assert.equal(tabs[1].blocks[0].tone, 'warning');
});

test('ui JSON larger than the limit is refused', () => {
  const huge = `{"type":"callout","text":"${'x'.repeat(LIMITS.uiJsonBytes)}"}`;
  const result = one(huge);
  assert.equal(result.ok, false);
});

// ---------------------------------------------------------------- app fences

// ---------------------------------------------------------------- consumer helpers

test('a typical messy model answer parses into the expected parts', () => {
  const body = [
    "Here's the plan:",
    '',
    '```ui',
    "[ { type: 'steps', items: ['Script', 'Record', 'Edit'], },",
    "  { type: 'teleprompter', id: 'Intro Video', script: 'Hi!', bullets: 'Smile', due: 'PT3H' }, ]",
    '```',
    '',
    '```mermaid',
    'flowchart LR',
    '  A[Script] --> B[Record]',
    '```',
    'Done soon.',
  ].join('\n');
  const parts = parseMessage(body);
  assert.deepEqual(kinds(parts), ['markdown', 'ui', 'ui', 'mermaid', 'markdown']);
  const blocks = uiBlocksOf(body);
  assert.deepEqual(blocks.map(b => [b.index, b.block.type]), [[0, 'steps'], [1, 'record']]);
  assert.equal(blocks[1].block.id, 'intro-video');
  assert.equal(blocks[1].block.mode, 'video');
});
