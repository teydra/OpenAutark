// The Context view's one text (shared/text/context-text.ts): system prompt, tools, then the messages as the request has them –
// nothing sorted, merged or renamed –, the app's own record of an engine's session marked as that; the file holds the same.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chatShown, contextBlocks, contextFile, contextJson, contextTokens, engineInput, oneLine, type ContextBlock, type EngineContext } from '../../../src/shared/text/context-text.ts';

const read = (body: unknown) => contextBlocks(JSON.stringify(body));
const short = (blocks: ContextBlock[]) => blocks.map((block) => `${block.area}/${block.kind}: ${block.title}`);
/** The JSON a field of a block's text shows, read back. */
const field = (block: ContextBlock | undefined, key: string): unknown => JSON.parse(new RegExp(`(?:^|\\n)${key}:\\s([\\s\\S]*)$`).exec(block?.text ?? '')![1]!);

const SCHEMA = { type: 'object', required: ['url'], properties: { url: { type: 'string', description: 'The page' }, kind: { enum: ['text', 'html'] }, parts: { type: 'array', items: { type: 'object', properties: { data: { type: 'string' } } } } } };

test('an Anthropic request: the system prompt, the tools, then every message part in its order and under its own name', () => {
  const input = { url: 'https://x', note: 'a\nb', deep: { list: [1, { two: null }] } };
  const blocks = read({
    model: 'claude-opus', max_tokens: 8000, metadata: { user_id: 'user_123' }, stream: true,
    tools: [{ name: 'mcp__workforce__web__fetch', description: 'Fetches a page', input_schema: SCHEMA, cache_control: { type: 'ephemeral' } }],
    messages: [
      { role: 'user', content: [{ type: 'text', text: 'Hello "there"\nline two', cache_control: { type: 'ephemeral' } }, { type: 'text', text: 'And this' }] },
      { role: 'assistant', content: [{ type: 'thinking', thinking: 'I look it up.', signature: 'sig' }, { type: 'text', text: 'One moment.' }, { type: 'tool_use', id: 't1', name: 'mcp__workforce__web__fetch', input }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', is_error: true, content: [{ type: 'text', text: 'Not found' }] }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: '[masked]' } }] },
      { role: 'assistant', content: 'Not there.' },
    ],
    system: [{ type: 'text', text: 'I am Anton.' }, { type: 'text', text: 'I answer in German.' }],
  });
  assert.deepEqual(short(blocks), [
    'system/system: system', 'system/system: text', 'tools/tool: tool', 'chat/user: user', 'chat/user: text',
    'chat/work: assistant · thinking', 'chat/agent: text', 'chat/call: tool_use', 'chat/result: user · tool_result', 'chat/user: image', 'chat/agent: assistant',
  ]);
  assert.deepEqual(blocks.slice(0, 2).map((block) => block.text), ['I am Anton.', 'I answer in German.']);
  assert.ok(blocks[2]!.text.startsWith('name: mcp__workforce__web__fetch\ndescription: Fetches a page\ninput_schema:\n{'));
  assert.deepEqual(field(blocks[2], 'input_schema'), SCHEMA, 'the whole schema, nested parts too');
  assert.equal(blocks[3]!.text, 'Hello "there"\nline two', 'as written, no JSON escapes');
  assert.equal(blocks[5]!.text, 'I look it up.\nsignature: sig');
  assert.ok(blocks[7]!.text.startsWith('id: t1\nname: mcp__workforce__web__fetch\ninput:\n{'));
  assert.deepEqual(field(blocks[7], 'input'), input);
  assert.deepEqual(blocks[8], { area: 'chat', kind: 'result', title: 'user · tool_result', text: 'tool_use_id: t1\nis_error: true\ncontent: Not found', ok: false, line: 'Not found' });
  assert.match(blocks[9]!.text, /^source:\n\{[\s\S]*image\/png/);
  assert.doesNotMatch(JSON.stringify(blocks), /user_123|8000|ephemeral/, 'request settings are no context');
});

test("nothing the model had is left out: Claude Code's own billing header and identity line stand as the system blocks they are", () => {
  const body = {
    system: [
      { type: 'text', text: 'x-anthropic-billing-header: cc_version=2.1.322; cc_entrypoint=sdk-cli;' },
      { type: 'text', text: "You are a Claude agent, built on Anthropic's Claude Agent SDK." },
      { type: 'text', text: '# Autark\nI work in Autark.' },
    ],
    messages: [
      { role: 'user', content: [{ type: 'text', text: '<system-reminder>\nAs you answer the user\'s questions, you can use the following context:\n# userEmail\n…</system-reminder>' }, { type: 'text', text: 'Hello' }] },
      { role: 'system', content: '# Environment\nPlatform: win32' },
    ],
  };
  const blocks = read(body);
  assert.deepEqual(short(blocks), ['system/system: system', 'system/system: text', 'system/system: text', 'chat/user: user', 'chat/user: text', 'chat/system: system']);
  assert.deepEqual(blocks.slice(0, 3).map((block) => block.text), body.system.map((part) => part.text));
  assert.match(blocks[3]!.text, /^<system-reminder>/, "what the CLI puts into a message stands where it is");
  assert.equal(blocks.filter((block) => block.kind === 'note').length, 0);
});

test('a tool, a call, a result and thinking carry one line to stand folded: the name, then what it does or holds; the rest stands whole', () => {
  const long = `start ${'x'.repeat(400)}`;
  const blocks = read({
    system: 'I am Anton.', tools: [{ name: 'mcp__workforce__web__fetch', description: 'Fetches a page.\nAs text.', input_schema: SCHEMA }, { type: 'web_search_20250305', name: 'web_search', max_uses: 8 }],
    messages: [
      { role: 'user', content: 'Go' },
      { role: 'assistant', content: [{ type: 'thinking', thinking: '<REDACTED>', signature: 'c2ln' }, { type: 'tool_use', id: 't1', name: 'Read', input: { file_path: 'C:\\a.txt', limit: 5 } }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: [{ type: 'text', text: '1\tfirst\n2\tsecond' }] }] },
      { role: 'assistant', content: [{ type: 'tool_use', id: 't2', name: 'Grep', input: { pattern: long } }] },
      { role: 'assistant', content: 'Done.' },
    ],
  });
  assert.deepEqual(blocks.map((block) => block.line), [
    undefined, 'mcp__workforce__web__fetch Fetches a page. As text.', 'web_search max_uses: 8', undefined, '<REDACTED>',
    'Read {"file_path":"C:\\\\a.txt","limit":5}', '1 first 2 second', blocks[7]!.line, undefined,
  ]);
  assert.equal(blocks[7]!.line!.length, 300, 'a long line is cut');
  assert.ok(blocks[7]!.line!.startsWith('Grep {"pattern":"start xxx') && blocks[7]!.line!.endsWith('…'));
  assert.match(blocks[4]!.text, /signature: c2ln/, 'the folded part keeps its whole text');
  const chat = read({ messages: [{ role: 'assistant', content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 'files__read', arguments: '{"path":"a"}' } }] }, { role: 'tool', tool_call_id: 'c1', content: 'inside' }] });
  assert.deepEqual(chat.map((block) => block.line), ['files__read {"path":"a"}', 'inside']);
  assert.equal(oneLine(`${'a'.repeat(298)}😀b`).length, 299, 'never cut inside a character');
});

test('Copy as JSON is the request itself: settings, cache marks and masked values as kept, nothing added; a cut end gives none', () => {
  const body = {
    model: 'claude-opus', max_tokens: 8000, system: [{ type: 'text', text: 'I am Anton.', cache_control: { type: 'ephemeral' } }],
    tools: [{ name: 'web', input_schema: SCHEMA }], messages: [{ role: 'user', content: 'Key [redacted] "ä"\nline two' }],
  };
  const text = contextJson(JSON.stringify(body))!;
  assert.deepEqual(JSON.parse(text), body);
  assert.ok(text.startsWith('{\n  "model"'), 'pure JSON, laid out to read');
  assert.equal(contextJson(JSON.stringify(body).slice(-60)), undefined);
});

test('parallel calls stay as the request has them: both calls, then both results', () => {
  const blocks = read({ system: 'I am Anton.', messages: [
    { role: 'user', content: 'Both' },
    { role: 'assistant', content: [{ type: 'tool_use', id: 'a', name: 'Read', input: {} }, { type: 'tool_use', id: 'b', name: 'Grep', input: { pattern: 'x' } }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'a', content: 'one' }, { type: 'tool_result', tool_use_id: 'b', content: 'two' }] },
  ] });
  assert.deepEqual(blocks.slice(2).map((block) => [block.title, block.text]), [
    ['assistant · tool_use', 'id: a\nname: Read\ninput: {}'], ['tool_use', 'id: b\nname: Grep\ninput:\n{\n  "pattern": "x"\n}'],
    ['user · tool_result', 'tool_use_id: a\ncontent: one'], ['tool_result', 'tool_use_id: b\ncontent: two'],
  ]);
});

test('an OpenAI Responses request: its developer message is the system prompt, calls and outputs keep their names', () => {
  const blocks = read({
    model: 'gpt', tools: [{ type: 'function', name: 'files__read', description: 'Reads', parameters: SCHEMA, strict: false }],
    input: [
      { role: 'developer', content: [{ type: 'input_text', text: 'I am Anton.' }] },
      { role: 'user', content: [{ type: 'input_text', text: 'Read it' }] },
      { type: 'reasoning', summary: [{ type: 'summary_text', text: 'A file.' }], encrypted_content: '[masked]' },
      { type: 'function_call', call_id: 'c1', name: 'files__read', arguments: '{"path":"a\\nb"}' },
      { type: 'function_call_output', call_id: 'c1', output: 'ERROR: no\nfile' },
      { role: 'developer', content: 'Be brief.' },
      { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Done', annotations: [] }] },
    ],
  });
  assert.deepEqual(short(blocks), [
    'system/system: developer', 'tools/tool: tool', 'chat/user: user', 'chat/work: reasoning', 'chat/call: function_call', 'chat/result: function_call_output',
    'chat/system: developer', 'chat/agent: assistant',
  ]);
  assert.match(blocks[1]!.text, /^name: files__read\ndescription: Reads\nparameters:\n\{[\s\S]*\nstrict: false$/);
  assert.equal(blocks[3]!.text, 'summary: A file.\nencrypted_content: [masked]');
  assert.equal(blocks[4]!.text, 'call_id: c1\nname: files__read\narguments: {"path":"a\\nb"}', 'the arguments are a string in the request and stay one');
  assert.equal(blocks[5]!.text, 'call_id: c1\noutput:\nERROR: no\nfile');
  assert.deepEqual(read({ instructions: 'I am Anton.', input: 'Hi' }).map((block) => [block.title, block.text]), [['instructions', 'I am Anton.'], ['user', 'Hi']]);
});

test('a Chat Completions request: system message, flat tools, calls and tool messages', () => {
  const blocks = read({
    messages: [
      { role: 'system', content: 'I am Anton.' }, { role: 'user', content: 'Read it' },
      { role: 'assistant', content: null, reasoning_content: 'A file.', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'files__read', arguments: '{"path":"a.txt"}' } }, { id: 'c2', type: 'function', function: { name: 'files__read', arguments: '{}' } }] },
      { role: 'tool', tool_call_id: 'c1', content: 'inside' }, { role: 'tool', tool_call_id: 'c2', content: 'too' }, { role: 'assistant', content: 'Done' },
    ],
    tools: [{ type: 'function', function: { name: 'files__read', description: 'Reads', parameters: SCHEMA } }],
  });
  assert.deepEqual(short(blocks), [
    'system/system: system', 'tools/tool: tool', 'chat/user: user', 'chat/work: assistant · reasoning_content', 'chat/call: tool_calls', 'chat/call: tool_calls',
    'chat/result: tool', 'chat/result: tool', 'chat/agent: assistant',
  ]);
  assert.deepEqual(field(blocks[1], 'parameters'), SCHEMA);
  assert.equal(blocks[4]!.text, 'id: c1\nname: files__read\narguments: {"path":"a.txt"}');
  assert.equal(blocks[6]!.text, 'tool_call_id: c1\ncontent: inside');
});

test("content the app has no own form for is shown as it is: a provider's own tools, encrypted thinking, a refusal", () => {
  const blocks = read({ tools: [{ type: 'web_search_20250305', name: 'web_search', max_uses: 8 }], messages: [
    { role: 'user', content: 'Hi' },
    { type: 'web_search_call', id: 'ws_1', status: 'completed', action: { query: 'weather' } },
    { type: 'custom_tool_call_output', call_id: 'c1', output: 'applied' },
    { role: 'assistant', content: [{ type: 'redacted_thinking', data: '[masked]' }, { type: 'refusal', refusal: 'I cannot do that.' }] },
  ] });
  assert.deepEqual(short(blocks), ['tools/tool: tool · web_search_20250305', 'chat/user: user', 'chat/call: web_search_call', 'chat/result: custom_tool_call_output', 'chat/work: assistant · redacted_thinking', 'chat/agent: refusal']);
  assert.equal(blocks[0]!.text, 'name: web_search\nmax_uses: 8');
  assert.match(blocks[2]!.text, /weather/);
  assert.equal(blocks[5]!.text, 'I cannot do that.');
  assert.deepEqual(read({ other: 1 }).map((block) => block.title), ['request']);
});

const ENGINE: EngineContext = {
  context: 1, system: 'I am Anton.', builtIn: ['Read', 'Edit'], unknown: 'From here on this is the record of the app.',
  tools: [{ name: 'mcp__workforce__chat__send', description: 'Sends', input_schema: SCHEMA }],
  earlier: [{ input: ['First', 'More'], work: [{ kind: 'call', name: 'mcp__workforce__chat__send', args: '{"text":"Hi"}', result: 'sent', ok: true }, { kind: 'answer', text: 'Sent.' }] }],
  input: ['Second'],
  work: [{ kind: 'thought', text: 'Hm' }, { kind: 'compacted', text: 'Shortened here.' }, { kind: 'said', text: 'Faster' }, { kind: 'update', text: 'On it' }, { kind: 'plan', text: '- one' },
    { kind: 'call', name: 'Write', args: '{"text":"abc…', cut: true, result: 'no', ok: false }, { kind: 'call', name: 'Read', args: '{}', script: true }],
};

test("an engine's session: prompt and tools first, then one line that says whose record this is, then the turns", () => {
  const blocks = read(ENGINE);
  assert.deepEqual(short(blocks), [
    'system/system: system', 'tools/tool: tool', 'chat/note: note',
    'chat/user: user', 'chat/user: text', 'chat/call: assistant · tool call', 'chat/result: tool result', 'chat/agent: assistant', 'chat/user: user',
    'chat/work: assistant · reasoning, summarized', 'chat/note: note', 'chat/user: user', 'chat/agent: assistant', 'chat/work: assistant · plan',
    'chat/call: assistant · tool call · shortened here', 'chat/result: tool result', 'chat/call: assistant · tool call · inside a script',
  ], "plain names: what the parts are called in the engine's request isn't known");
  assert.equal(blocks[2]!.text, "From here on this is the record of the app. Built into the engine, texts not known here: Read, Edit.");
  assert.equal(blocks[5]!.text, 'name: mcp__workforce__chat__send\narguments:\n{\n  "text": "Hi"\n}');
  assert.equal(blocks[14]!.text, 'name: Write\narguments: {"text":"abc…','cut arguments stay as they are kept');
  assert.deepEqual([blocks[6]!.ok, blocks[15]!.ok], [undefined, false]);
  assert.deepEqual([blocks[6]!.text, blocks[15]!.text], ['output: sent', 'error: true\noutput: no'], 'a failed result says so in the text, so the file has it too');
  assert.equal(blocks.at(-1)!.kind, 'call', 'a call that still runs has no result');
  const gap = read({ ...ENGINE, earlier: [], gap: 'Earlier turns are missing.', left_out: 2 });
  assert.deepEqual(gap.slice(3, 5).map((block) => block.text), ['Earlier turns are missing.', '2 older items are left out here: the context is too long to keep whole. The model had them.']);
  const lines = read({ ...ENGINE, earlier: [] }).filter((block) => block.line !== undefined).map((block) => [block.kind, block.line]);
  assert.deepEqual(lines, [
    ['tool', 'mcp__workforce__chat__send Sends'], ['work', 'Hm'], ['work', '- one'], ['call', 'Write {"text":"abc…'], ['result', 'no'], ['call', 'Read {}'],
  ], "the app's record folds the same parts");
});

test('the turns a fresh session was given read as turns: mine as my answers, the others as what was said to me', () => {
  const given = engineInput({ system: 'I am Anton.', earlier: [{ role: 'assistant', text: 'Earlier.' }, { role: 'user', text: 'One' }, { role: 'assistant', text: 'Did it.' }, { role: 'user', text: 'Two' }, { role: 'tool' }], stdin: { type: 'user', message: { role: 'user', content: [{ type: 'text', text: 'Hi' }] } } })!;
  assert.deepEqual(given.earlier, [
    { input: [], work: [{ kind: 'answer', text: 'Earlier.' }] },
    { input: ['One'], work: [{ kind: 'answer', text: 'Did it.' }] },
    { input: ['Two'], work: [] },
  ]);
  assert.deepEqual(given.input, ['Hi']);
  const blocks = read({ ...ENGINE, earlier: given.earlier, input: given.input, work: [] }).slice(3);
  assert.deepEqual(blocks.map((block) => [block.kind, block.text]), [['agent', 'Earlier.'], ['user', 'One'], ['agent', 'Did it.'], ['user', 'Two'], ['user', 'Hi']]);
  assert.deepEqual(engineInput({ stdin: { message: { content: 'Hi' } } })?.earlier, []);
});

test('a row from an older version still reads: what the engine was handed, and one line that says what is missing', () => {
  const claude = read({ system: 'I am Anton.', stdin: { type: 'user', session_id: 'ses_1', message: { role: 'user', content: [{ type: 'text', text: 'Hi' }] } } });
  const codex = read({ baseInstructions: 'I am Anton.', method: 'turn/start', params: { threadId: 'thr_1', input: [{ type: 'text', text: 'Hi' }] } });
  const acp = read({ method: 'session/prompt', params: { sessionId: 'ses_1', prompt: [{ type: 'text', text: '<my-instructions>\nI am Anton.\n</my-instructions>\n\nHi' }] } });
  for (const blocks of [claude, codex, acp]) {
    assert.deepEqual(short(blocks), ['system/system: system', 'chat/note: note', 'chat/user: user']);
    assert.deepEqual([blocks[0]!.text, blocks[2]!.text], ['I am Anton.', 'Hi']);
    assert.doesNotMatch(JSON.stringify(blocks), /ses_1|thr_1/);
  }
  assert.deepEqual(short(contextBlocks('…tail of a cut request')), ['chat/note: note', 'chat/user: end of the request']);
  assert.deepEqual(contextBlocks(''), []);
  assert.deepEqual(read({ system: 'I am Anton.', messages: [{ role: 'user', content: 'Hi' }], tools: [{ name: 'Read' }], left_out: 1 }).map((block) => block.title), ['system', 'tool', 'note', 'user']);
});

test('the file is the same text in the same order under the same names', () => {
  const blocks = read(ENGINE);
  const file = contextFile('Opus · claude', blocks);
  assert.ok(file.startsWith('Opus · claude\n\n--- system ---\nI am Anton.\n\n--- tool ---\nname: mcp__workforce__chat__send\n'));
  let at = 0;
  for (const block of blocks) {
    const part = block.kind === 'note' ? `\n(${block.text})\n` : `\n--- ${block.title} ---\n${block.text}\n`;
    const next = file.indexOf(part, at);
    assert.ok(next >= at, part);
    at = next + part.length - 1;
  }
  assert.equal(file.length, at + 1, 'and nothing else');
});

test('Beta: the view shows a chat.send call as the agent\'s line to its chat, in every engine\'s form; the file keeps the call', () => {
  const blocks = read({
    system: 'I am Anton.',
    messages: [
      { role: 'user', content: 'Hi' },
      { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'mcp__workforce__chat__send', input: { to: '1.1.2', text: 'Done: the file is fixed.', push: true, done: true } }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'sent' }] },
      { role: 'assistant', content: [{ type: 'tool_use', id: 't2', name: 'mcp__workforce__tools__call', input: { name: 'chat.send', args: { to: ['1.1.2', '3.4'], text: 'Both', files: ['a.png'] } } }] },
      { role: 'assistant', content: [{ type: 'tool_use', id: 't3', name: 'mcp__workforce__web__fetch', input: { url: 'https://x', text: 'not a chat' } }] },
    ],
  });
  const shown = blocks.map(chatShown);
  assert.deepEqual(shown.slice(2).map((block) => [block.kind, block.title, block.text]).filter(([kind]) => kind !== 'result'), [
    ['agent', 'assistant · chat to 1.1.2 · push', 'Done: the file is fixed.'],
    ['agent', 'assistant · chat to 1.1.2, 3.4 · 1 file', 'Both'],
    ['call', 'assistant · tool_use', blocks[5]!.text],
  ], 'another tool, also with a text field, stays a call');
  assert.equal(shown[2]!.size, blocks[2]!.size, 'counted as it was sent');
  assert.ok(blocks[2]!.line !== undefined && shown[2]!.line === undefined, 'the call folds, the line stands open like a chat line');
  assert.equal(contextTokens(shown), contextTokens(blocks));
  const file = contextFile('Opus · claude', blocks);
  assert.match(file, /--- assistant · tool_use ---\nid: t1\nname: mcp__workforce__chat__send\ninput:\n\{\n {2}"to": "1.1.2"/, 'the file has the real call');
  assert.doesNotMatch(file, /chat to 1\.1\.2/);
  const responses = read({ input: [{ role: 'user', content: 'Hi' }, { type: 'function_call', call_id: 'c1', name: 'chat__send', arguments: '{"text":"Hello","quiet":true}' }] }).map(chatShown);
  assert.deepEqual([responses[1]!.kind, responses[1]!.title, responses[1]!.text], ['agent', 'assistant · chat · quiet', 'Hello'], 'no to: the turn\'s chat');
  const completions = read({ messages: [{ role: 'assistant', content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'chat__send', arguments: '{"to":"2.1","text":"Hey"}' } }] }] }).map(chatShown);
  assert.deepEqual([completions[0]!.kind, completions[0]!.title, completions[0]!.text], ['agent', 'assistant · chat to 2.1', 'Hey']);
  const own = read({ ...ENGINE, earlier: [], work: [{ kind: 'call', name: 'chat.send', args: '{"to":"1.1.2","text":"Mine"}', result: 'sent' }, { kind: 'call', name: 'chat.send', args: '{"to":"1.1', cut: true }] }).map(chatShown);
  assert.deepEqual(own.slice(-3).map((block) => [block.kind, block.title]), [['agent', 'assistant · chat to 1.1.2'], ['result', 'tool result'], ['call', 'assistant · tool call · shortened here']]);
  assert.equal(chatShown(blocks[0]!), blocks[0], 'any other block is the same object');
});

test('the token estimate counts a tool and a call as they are sent, not as they are indented here; the notes are no context', () => {
  const tool = { name: 'web__fetch', description: 'Fetches "a page"', input_schema: SCHEMA }, use = { type: 'tool_use', id: 't1', name: 'web__fetch', input: { url: 'https://x', deep: { list: [1, 2, 3] } } };
  const call = { type: 'function_call', call_id: 'c1', name: 'web__fetch', arguments: '{"url":"a"}' };
  const chars = (...parts: unknown[]) => Math.round(parts.reduce((sum: number, part) => sum + (typeof part === 'string' ? part : JSON.stringify(part)).length, 0) / 4);
  const marked = { cache_control: { type: 'ephemeral' } };
  assert.equal(contextTokens(read({ system: 'I am Anton.', tools: [{ ...tool, ...marked }], messages: [{ role: 'user', content: 'Hi' }, { role: 'assistant', content: [{ ...use, ...marked }] }], left_out: 3 })), chars('I am Anton.', tool, 'Hi', use));
  assert.equal(contextTokens(read({ input: [{ role: 'user', content: 'Hi' }, call] })), chars('Hi', call));
  const own = read({ ...ENGINE, earlier: [], work: [{ kind: 'call', name: 'Read', args: '{ "file": "a" }', result: 'text' }] });
  assert.equal(contextTokens(own), chars('I am Anton.', ENGINE.tools[0], 'Second', { name: 'Read', arguments: { file: 'a' } }, 'output: text'));
  assert.ok(contextTokens(own) < own.reduce((sum, block) => sum + (block.kind === 'note' ? 0 : block.text.length), 0) / 4 * 0.8, 'the indented text is much longer');
});
