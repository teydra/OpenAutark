// The Context view's one text (shared/text/context-text.ts): the whole request as written, whatever is in it – nothing can be
// missing –, and the overlay that reads its head lines: tints, folded rows and the rail's areas, plain text where it knows nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { contextFile, contextJson, overlay, pieceText, wholeText, type EngineContext } from '../../../src/shared/text/context-text.ts';

const text = (body: unknown) => wholeText(JSON.stringify(body));
const read = (body: unknown) => overlay(text(body));
const file = (body: unknown) => text(body).map(pieceText).join('\n\n');

const SCHEMA = { type: 'object', required: ['url'], properties: { url: { type: 'string', description: 'The page' }, kind: { enum: ['text', 'html'] }, parts: { type: 'array', items: { type: 'object', properties: { data: { type: 'string' } } } } } };
const ANTHROPIC = {
  model: 'claude-opus', max_tokens: 8000, stream: true,
  system: [{ type: 'text', text: 'I am Anton.\n\nI answer in German.', cache_control: { type: 'ephemeral', ttl: '1h' } }, { type: 'text', text: 'Short' }],
  messages: [
    { role: 'user', content: [{ type: 'text', text: 'Hello "there"\nline two' }, { type: 'text', text: 'And this' }] },
    { role: 'assistant', content: [{ type: 'thinking', thinking: 'I look it up.', signature: 'c2ln' }, { type: 'text', text: 'One moment.' }, { type: 'tool_use', id: 't1', name: 'mcp__workforce__web__fetch', input: { url: 'https://x', note: 'a\nb', deep: { list: [1, { two: null }] } } }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', is_error: true, content: [{ type: 'text', text: 'Not found' }] }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: '[masked]' } }] },
    { role: 'assistant', content: 'Not there.' },
  ],
  tools: [{ name: 'mcp__workforce__web__fetch', description: 'Fetches a page', input_schema: SCHEMA, cache_control: { type: 'ephemeral' } }],
  output_config: { effort: 'high' },
};
const RESPONSES = {
  model: 'gpt', instructions: 'I am Anton.',
  input: [
    { role: 'developer', content: [{ type: 'input_text', text: 'Be brief.' }] },
    { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Read it' }] },
    { type: 'reasoning', summary: [{ type: 'summary_text', text: 'A file.' }, { type: 'summary_text', text: 'I read it.' }], encrypted_content: '[masked]' },
    { type: 'function_call', call_id: 'c1', name: 'files__read', arguments: '{"path":"a\\nb"}' },
    { type: 'function_call_output', call_id: 'c1', output: 'ERROR: no\nfile' },
    { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Done', annotations: [] }] },
  ],
  tools: [{ type: 'function', name: 'files__read', description: 'Reads', parameters: SCHEMA, strict: false }, { type: 'web_search' }],
};
const COMPLETIONS = {
  messages: [
    { role: 'system', content: 'I am Anton.' }, { role: 'user', content: 'Read it' },
    { role: 'assistant', content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 'files__read', arguments: '{"path":"a.txt"}' } }, { id: 'c2', type: 'function', function: { name: 'files__read', arguments: '{}' } }] },
    { role: 'tool', tool_call_id: 'c1', content: 'inside' }, { role: 'tool', tool_call_id: 'c2', content: 'too' }, { role: 'assistant', content: 'Done' },
  ],
  tools: [{ type: 'function', function: { name: 'files__read', description: 'Reads', parameters: SCHEMA } }],
};
const ENGINE: EngineContext = {
  context: 1, system: 'I am Anton.', builtIn: ['Read', 'Edit'], unknown: 'From here on this is the record of the app.',
  tools: [{ name: 'mcp__workforce__chat__send', description: 'Sends', input_schema: SCHEMA }],
  earlier: [{ input: ['First', 'More'], work: [{ kind: 'call', name: 'mcp__workforce__web__fetch', args: '{"url":"x"}', result: 'the page', ok: true }, { kind: 'answer', text: 'Read.' }] }],
  input: ['Second'],
  work: [{ kind: 'thought', text: 'Hm' }, { kind: 'compacted', text: 'Shortened here.' }, { kind: 'said', text: 'Faster' }, { kind: 'update', text: 'On it' }, { kind: 'plan', text: '- one' },
    { kind: 'call', name: 'Write', args: '{"text":"abc…', cut: true, result: 'no', ok: false }, { kind: 'call', name: 'Read', args: '{}', script: true }],
};

/** Every name and value in a request, as the text has to have it: a text by its lines, all else as JSON writes it. */
const words = (value: unknown): string[] => (typeof value === 'string' ? value.split('\n')
  : Array.isArray(value) ? value.flatMap(words)
    : value && typeof value === 'object' ? Object.entries(value).flatMap(([key, inner]) => [key, ...words(inner)]) : [String(value)]);
/** What of a request its text lacks. A text deep inside a schema may stand there as JSON writes it. */
const missing = (body: unknown): string[] => {
  const whole = file(body);
  return words(body).filter((word) => !whole.includes(word) && !whole.includes(JSON.stringify(word).slice(1, -1)));
};

test('the text has everything a request holds, in any provider\'s form and in one nobody knows', () => {
  for (const body of [ANTHROPIC, RESPONSES, COMPLETIONS, ENGINE]) assert.deepEqual(missing(body), []);
  assert.deepEqual(missing({ prompt_v9: { layers: [{ glyph: 'one two', more: [[{ x: 'deep down' }, 7], null, false] }], empty: {}, none: [] }, '': 'no name', turns: [['a b', ['c d']]] }), []);
  // Any shape at all: every name and value is a word of its own, so one that got lost is found.
  let n = 0, seed = 7;
  const dice = (sides: number) => { seed = (seed * 48271) % 2147483647; return seed % sides; };
  const any = (deep: number): unknown => {
    const word = `w${++n}w`, kind = dice(deep > 5 ? 4 : 8);
    if (kind < 4) return [word, `${word} with\n${word}lines "quoted"`, n, `${word} ${'long '.repeat(30)}`][kind];
    const items = Array.from({ length: dice(4) }, () => any(deep + 1));
    return kind < 6 ? items : Object.fromEntries(items.map((item) => [['type', 'role', 'content', 'input', 'messages', 'tools', 'text'][dice(9)] ?? `k${++n}k`, item]));
  };
  for (let i = 0; i < 300; i++) {
    const body = { [`k${++n}k`]: any(0), messages: any(1), input: any(1), tools: any(1) };
    assert.deepEqual(missing(body), [], JSON.stringify(body));
  }
});

test('the overlay takes nothing away: what is drawn, joined, is the file', () => {
  for (const body of [ANTHROPIC, RESPONSES, COMPLETIONS, ENGINE, { other: 1 }]) {
    const pieces = text(body);
    assert.deepEqual(read(body).map(({ head, body: below }) => ({ head, body: below })), pieces);
    assert.equal(contextFile('Opus · claude', overlay(pieces)), `Opus · claude\n\n${file(body)}\n`);
  }
});

test('Copy as JSON is the request itself: settings, cache marks and masked values as kept, nothing added; a cut end gives none', () => {
  const out = contextJson(JSON.stringify(ANTHROPIC))!;
  assert.deepEqual(JSON.parse(out), ANTHROPIC);
  assert.ok(out.startsWith('{\n  "model"'), 'pure JSON, laid out to read');
  assert.equal(contextJson(JSON.stringify(ANTHROPIC).slice(-60)), undefined);
});
