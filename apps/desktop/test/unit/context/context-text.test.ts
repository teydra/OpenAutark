// The Context view's blocks (shared/text/context-text.ts): every body an engine or provider is sent reads as tools, system
// prompt and chat, in the model's order; ids and request settings stay out; the file holds the same.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { blockText, contextBlocks, contextFile, contextTokens, type ContextBlock, type EngineContext } from '../../../src/shared/text/context-text.ts';

const read = (body: unknown) => contextBlocks(JSON.stringify(body));
const short = (blocks: ContextBlock[]) => blocks.map((block) => `${block.area}/${block.kind}: ${block.title}`);

const SCHEMA = { type: 'object', required: ['url'], properties: { url: { type: 'string', description: 'The page' }, kind: { enum: ['text', 'html'] }, parts: { type: 'array', items: { type: 'number' } } } };

test('an Anthropic request: tools first, then the prompt, then the chat with each call and its result', () => {
  const blocks = read({
    model: 'claude-opus', max_tokens: 8000, metadata: { user_id: 'user_123' },
    system: [{ type: 'text', text: 'I am Anton.' }, { type: 'text', text: 'I answer in German.' }],
    messages: [
      { role: 'user', content: [{ type: 'text', text: 'Hello "there"\nline two' }] },
      { role: 'assistant', content: [{ type: 'thinking', thinking: 'I look it up.' }, { type: 'text', text: 'One moment.' }, { type: 'tool_use', id: 't1', name: 'web__fetch', input: { url: 'https://x', note: 'a\nb' } }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', is_error: true, content: [{ type: 'text', text: 'Not found' }] }, { type: 'image', source: {} }] },
    ],
    tools: [{ name: 'web__fetch', description: 'Fetches a page', input_schema: SCHEMA }],
  });
  assert.deepEqual(short(blocks), ['tools/tool: web.fetch', 'system/system: System prompt', 'chat/user: To the agent', 'chat/work: Thinking', 'chat/agent: Agent', 'chat/call: web.fetch', 'chat/user: To the agent']);
  assert.deepEqual(blocks[0], { area: 'tools', kind: 'tool', title: 'web.fetch', text: 'Fetches a page', args: [
    { name: 'url', type: 'string', required: true, description: 'The page' },
    { name: 'kind', type: 'text | html', required: false, description: '' },
    { name: 'parts', type: 'number[]', required: false, description: '' },
  ] });
  assert.equal(blocks[1]!.text, 'I am Anton.\n\nI answer in German.');
  assert.equal(blocks[2]!.text, 'Hello "there"\nline two', 'as written, no JSON escapes');
  assert.deepEqual(blocks[5], { area: 'chat', kind: 'call', title: 'web.fetch', text: 'url: https://x\nnote:\na\nb', result: 'Not found', ok: false });
  assert.equal(blocks[6]!.text, '[image]');
  assert.doesNotMatch(JSON.stringify(blocks), /user_123|8000|max_tokens/);
});

test('OpenAI bodies: Responses (instructions, function_call) and Chat Completions (system message, tool_calls) read the same', () => {
  const want = ['tools/tool: files.read', 'system/system: System prompt', 'chat/user: To the agent', 'chat/call: files.read', 'chat/agent: Agent'];
  const responses = read({
    instructions: 'I am Anton.', tools: [{ type: 'function', name: 'files__read', description: 'Reads', parameters: SCHEMA }],
    input: [
      { role: 'user', content: [{ type: 'input_text', text: 'Read it' }] },
      { type: 'function_call', call_id: 'c1', name: 'files__read', arguments: '{"path":"a.txt"}' },
      { type: 'function_call_output', call_id: 'c1', output: 'inside' },
      { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Done' }] },
    ],
  });
  const chat = read({
    messages: [
      { role: 'system', content: 'I am Anton.' }, { role: 'user', content: 'Read it' },
      { role: 'assistant', content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 'files__read', arguments: '{"path":"a.txt"}' } }] },
      { role: 'tool', tool_call_id: 'c1', content: 'inside' }, { role: 'assistant', content: 'Done' },
    ],
    tools: [{ type: 'function', function: { name: 'files__read', description: 'Reads', parameters: SCHEMA } }],
  });
  assert.deepEqual(short(responses), want);
  assert.deepEqual(chat, responses);
  assert.deepEqual(chat[3], { area: 'chat', kind: 'call', title: 'files.read', text: 'path: a.txt', result: 'inside' });
});

test("content the app has no own form for is still shown: a provider's own tools, encrypted thinking, a refusal, a later system message", () => {
  const blocks = read({ messages: [
    { role: 'system', content: 'I am Anton.' }, { role: 'user', content: 'Hi' },
    { type: 'web_search_call', id: 'ws_1', status: 'completed', action: { query: 'weather' } },
    { type: 'custom_tool_call', call_id: 'c1', name: 'patch', input: 'raw text' }, { type: 'custom_tool_call_output', call_id: 'c1', output: 'applied' },
    { role: 'assistant', content: [{ type: 'redacted_thinking', data: 'x' }, { type: 'refusal', refusal: 'I cannot do that.' }] },
    { role: 'system', content: 'Be brief.' },
  ] });
  assert.deepEqual(short(blocks), ['system/system: System prompt', 'chat/user: To the agent', 'chat/call: web_search_call', 'chat/call: patch', 'chat/note: Note', 'chat/agent: Agent', 'chat/user: System message']);
  assert.deepEqual(blocks[3], { area: 'chat', kind: 'call', title: 'patch', text: 'raw text', result: 'applied' });
  assert.match(blocks[2]!.text, /weather/);
  assert.equal(blocks[5]!.text, 'I cannot do that.');
  assert.doesNotMatch(JSON.stringify(blocks), /ws_1/);
});

const ENGINE: EngineContext = {
  context: 1, system: 'I am Anton.', builtIn: ['Read'], unknown: 'It adds notes.',
  tools: [{ name: 'chat.send', description: 'Sends', inputSchema: SCHEMA }],
  earlier: [{ input: ['First'], work: [{ kind: 'call', name: 'mcp__workforce__chat__send', args: '{"text":"Hi"}', result: 'sent', ok: true }, { kind: 'answer', text: 'Sent.' }] }],
  input: ['Second'],
  work: [{ kind: 'thought', text: 'Hm' }, { kind: 'said', text: 'Faster' }, { kind: 'update', text: 'On it' }, { kind: 'plan', text: '- one' }, { kind: 'call', name: 'Read', args: '{}' }],
};

test("an engine's recorded context: offered and built-in tools, the prompt, earlier turns, then this turn's work in order", () => {
  const blocks = read(ENGINE);
  assert.deepEqual(short(blocks), [
    'tools/tool: chat.send', 'tools/tool: Read', 'tools/note: Note', 'system/system: System prompt',
    'chat/user: To the agent', 'chat/call: chat.send', 'chat/agent: Agent', 'chat/user: To the agent',
    'chat/work: Thinking, summarized', 'chat/user: To the agent, while it worked', 'chat/agent: Agent, while working', 'chat/work: Plan', 'chat/call: Read',
  ]);
  assert.match(blocks[1]!.text, /isn't known/, 'a built-in tool says so, nothing is invented');
  assert.equal('result' in blocks.at(-1)!, false, 'a call that still runs has no result');
  const gap = read({ ...ENGINE, earlier: [], gap: 'Earlier turns are missing.', left_out: 2 });
  assert.deepEqual(gap.filter((block) => block.area === 'chat').slice(0, 2).map((block) => block.text), ['Earlier turns are missing.', '2 older items are left out here: the context is too long to keep whole. The model had them.']);
});

test('a row from an older version still reads: what the engine was handed, and one line that says what is missing', () => {
  const claude = read({ system: 'I am Anton.', stdin: { type: 'user', session_id: 'ses_1', message: { role: 'user', content: [{ type: 'text', text: 'Hi' }] } } });
  const codex = read({ baseInstructions: 'I am Anton.', method: 'turn/start', params: { threadId: 'thr_1', input: [{ type: 'text', text: 'Hi' }] } });
  const acp = read({ method: 'session/prompt', params: { sessionId: 'ses_1', prompt: [{ type: 'text', text: '<my-instructions>\nI am Anton.\n</my-instructions>\n\nHi' }] } });
  for (const blocks of [claude, codex, acp]) {
    assert.deepEqual(short(blocks), ['system/system: System prompt', 'chat/note: Note', 'chat/user: To the agent']);
    assert.deepEqual([blocks[0]!.text, blocks[2]!.text], ['I am Anton.', 'Hi']);
    assert.doesNotMatch(JSON.stringify(blocks), /ses_1|thr_1/);
  }
  assert.deepEqual(short(contextBlocks('…tail of a cut request')), ['chat/note: Note', 'chat/user: End of the request']);
  assert.deepEqual(contextBlocks(''), []);
});

test('the file holds every area, tool argument, call and result as readable text', () => {
  const blocks = read(ENGINE);
  const file = contextFile('Opus · claude', blocks);
  const order = ['Opus · claude', 'TOOLS', '--- chat.send ---', '  url (string, required): The page', '(It adds notes.)', 'SYSTEM PROMPT', 'I am Anton.', 'CHAT', 'First', '--- Tool call: chat.send ---', 'text: Hi', 'Result:', 'sent', 'Sent.', 'Second', 'On it'];
  let at = -1;
  for (const line of order) { const next = file.indexOf(line, at + 1); assert.ok(next > at, line); at = next; }
  for (const block of blocks) assert.ok(file.includes(blockText(block)));
  assert.ok(contextTokens(blocks) > 50 && contextTokens(blocks) < file.length / 3);
});
