// The Context view's one text (shared/text/context-text.ts): the whole request as written, whatever is in it – nothing can be
// missing –, and the overlay that reads its head lines: tints, folded rows and the rail's areas, plain text where it knows nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { contextFile, contextJson, contextTokens, engineInput, liveSections, oneLine, overlay, pieceText, toolName, wholeText, type ContextBlock, type EngineContext } from '../../../src/shared/text/context-text.ts';
import { WHERE_I_STAND } from '../../../src/runtime/context/fresh-start.ts';
import { PROJECTION } from '../../../src/runtime/context/projection.ts';

const text = (body: unknown) => wholeText(JSON.stringify(body));
const read = (body: unknown) => overlay(text(body));
const file = (body: unknown) => text(body).map(pieceText).join('\n\n');
const drawn = (blocks: ContextBlock[]) => blocks.map((block) => `${block.area ?? '-'}/${block.kind}${block.failed ? ' failed' : ''}: ${block.head}`);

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

test('an Anthropic request: settings, system prompt and tools as they come, the messages last, every part under its own names', () => {
  const blocks = read(ANTHROPIC);
  assert.deepEqual(drawn(blocks), [
    '-/plain: model: claude-opus · max_tokens: 8000 · stream: true · output_config.effort: high',
    'system/system: system 1 · type: text · cache_control.type: ephemeral · cache_control.ttl: 1h · text:',
    'system/system: system 2 · type: text · text:',
    'tools/tool: tools 1 · name: mcp__workforce__web__fetch · cache_control.type: ephemeral · description:',
    'chat/user: messages 1 · role: user · content 1 · type: text · text:',
    'chat/user: messages 1 · content 2 · type: text · text:',
    'chat/work: messages 2 · role: assistant · content 1 · type: thinking · signature: c2ln · thinking:',
    'chat/agent: messages 2 · content 2 · type: text · text:',
    'chat/call: messages 2 · content 3 · type: tool_use · id: t1 · name: mcp__workforce__web__fetch · input.url: https://x · input.note:',
    'chat/result failed: messages 3 · role: user · content 1 · type: tool_result · tool_use_id: t1 · is_error: true',
    'chat/user: messages 3 · content 2 · type: image · source.type: base64 · source.media_type: image/png · source.data: [masked]',
    'chat/agent: messages 4 · role: assistant · content:',
  ]);
  assert.equal(blocks[9]!.body, 'content 1 · type: text · text:\nNot found');
  assert.equal(blocks[1]!.body, 'I am Anton.\n\nI answer in German.', 'text as it is, no JSON escapes');
  assert.equal(blocks[4]!.body, 'Hello "there"\nline two');
  assert.match(blocks[3]!.body, /^Fetches a page\ninput_schema/);
});

test('an OpenAI Responses request: developer lines are system text, calls and outputs keep their names', () => {
  const blocks = read(RESPONSES);
  assert.deepEqual(blocks.map((block) => `${block.area}/${block.kind}`), [
    'undefined/plain', 'system/system', 'tools/tool', 'tools/tool', 'chat/system', 'chat/user', 'chat/work', 'chat/work', 'chat/call', 'chat/result', 'chat/agent',
  ]);
  assert.deepEqual([blocks[9]!.head, blocks[9]!.body], ['input 5 · type: function_call_output · call_id: c1 · output:', 'ERROR: no\nfile']);
  assert.match(pieceText(blocks[8]!), /\{"path":"a\\nb"\}/, 'the arguments are a string in the request and stay one');
  const small = read({ instructions: 'I am Anton.', input: 'Hi' });
  assert.deepEqual(small.map((block) => [block.kind, block.head, block.body]), [['system', 'instructions:', 'I am Anton.'], ['user', 'input:', 'Hi']]);
});

test('a Codex request: the tools stand in the first item of its input and read as tools, the developer lines after them as system text', () => {
  const tools = [{ type: 'namespace', name: 'functions', description: '', tools: [{ type: 'custom', name: 'exec', description: 'Runs JavaScript' }] }];
  const blocks = read({ model: 'gpt', input: [{ type: 'additional_tools', role: 'developer', tools }, RESPONSES.input[0], RESPONSES.input[1], { type: 'function_call', call_id: 'c1', name: 'exec', arguments: '{"tools":1}' }] });
  assert.deepEqual(blocks.map((block) => `${block.area}/${block.kind}${block.name ? ` ${block.name}` : ''}`), ['undefined/plain request settings', 'tools/tool functions', 'system/system', 'chat/user', 'chat/call exec']);
  assert.deepEqual([blocks[1]!.line, blocks[1]!.tools], ['exec', 1], 'a namespace names the tools it holds');
});

test('a Chat Completions request: system message, calls and tool messages', () => {
  assert.deepEqual(read(COMPLETIONS).map((block) => `${block.area}/${block.kind}${block.name ? ` ${block.name}` : ''}`), [
    'tools/tool files__read', 'system/system', 'chat/user', 'chat/call files__read', 'chat/call files__read', 'chat/result files__read result', 'chat/result files__read result', 'chat/agent',
  ]);
});

test('a tool\'s row is its short name, whole, and how its description starts, in every provider\'s form', () => {
  assert.deepEqual(['mcp__workforce__tasks__save', 'mcp__other__do_it', 'Read', 'tasks__save'].map(toolName), ['tasks.save', 'other.do_it', 'Read', 'tasks__save']);
  const rows = (body: unknown) => read(body).filter((block) => block.kind === 'tool').map((block) => [block.name, block.line, block.tools]);
  assert.deepEqual(rows(ANTHROPIC), [['web.fetch', 'Fetches a page', 1]]);
  assert.deepEqual(rows(RESPONSES), [['files__read', 'Reads', 1], ['web_search', '', 1]]);
  assert.deepEqual(rows(COMPLETIONS), [['files__read', 'Reads', 1]]);
  assert.deepEqual(rows(ENGINE), [['chat.send', 'Sends', 1]]);
});

test('what the program says of itself stands folded, so the page opens on what a person can rework', () => {
  const blocks = read({ model: 'claude-opus', max_tokens: 8000, system: [{ type: 'text', text: 'x-anthropic-billing-header: cc_version=1.2; cc_entrypoint=sdk;' }, { type: 'text', text: 'I am Anton.' }], messages: [{ role: 'user', content: 'Go' }] });
  assert.deepEqual(blocks.map((block) => [block.name, block.line]), [
    ['request settings', 'model: claude-opus · max_tokens: 8000'], ['billing header', 'cc_version=1.2; cc_entrypoint=sdk;'], [undefined, undefined], [undefined, undefined],
  ]);
  // What it sends along for the provider only, whatever its form; a part nobody knows yet stays open.
  const edits = [{ type: 'clear_thinking', keep: 'all' }], names = Array.from({ length: 8 }, (_, i) => `feature-${i}-2026-01-01`);
  const body = { model: 'claude-opus', system: 'I am Anton.', betas: names, context_management: { edits, note: 'long enough to stand as a part of its own' }, data_flow: { edges: [{ source: 'tool '.repeat(20) }] }, mystery: { note: 'some new thing '.repeat(8) }, messages: [{ role: 'user', content: 'Go' }] };
  const parts = read(body).filter((block) => block.kind === 'plain').slice(1);
  assert.deepEqual([...new Set(parts.map((block) => block.name))], ['betas', 'context_management', 'data_flow', undefined]);
  assert.ok(parts.every((block) => block.name ? block.line : /mystery/.test(pieceText(block))), 'each folded one has its line');
  for (const word of [...names, 'clear_thinking', 'tool tool', 'some new thing']) assert.ok(file(body).includes(word), `${word} still stands in the text`);
  assert.deepEqual(read({ betas: [{ type: 'one', about: 'a list of parts '.repeat(8) }], messages: [] }).filter((block) => /about/.test(pieceText(block))).map((block) => block.name), ['betas'], 'also as a list of parts');
});

const live = (body: string) => `<live>\n${body}\n</live>`;
const SKILLS = '# My skills\nBefore work of a kind one of these covers, I open it.\n- alpha – one (pages: a, b)\n- beta – two\n- gamma – three';
const MODELS = '# Models\nFor each piece I take as little model as manages it.\nmodel | released | overall\nBig 1 | 2026-01-01 | 60\nSmall 1 | 2026-01-01 | 30\n(+2 more: see models.list)';
const found = (blocks: ContextBlock[]) => liveSections(blocks).map(({ name, count, block, at }) => [name, count, blocks[block]!.kind, blocks[block]!.body.slice(at).split('\n')[0]]);

test('Skills and Models are found in the newest live block that has each, also inside a tool result after a compaction', () => {
  const calls = (from: number) => Array.from({ length: 200 }, (_, i) => [
    { role: 'assistant', content: [{ type: 'tool_use', id: `c${from + i}`, name: 'Read', input: { n: i } }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: `c${from + i}`, content: 'ok' }] },
  ]).flat();
  const blocks = read({ system: 'I am Anton.', messages: [
    { role: 'user', content: [{ type: 'text', text: live(`# Now\nMonday.\n\n${SKILLS}\n\n${MODELS}`) }, { type: 'text', text: 'Go' }] },
    ...calls(0),
    // A file the agent read quotes a live block: not one of its own.
    { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'Read', input: { path: 'notes.md' } }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: live('# My skills\n- quoted – no') }] },
    // Compacted in the middle of a turn: the app brings the block again, in front of a tool's result.
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't2', content: [{ type: 'text', text: `My context was shortened in the middle of this turn, so my live block stands here again, as things are now:\n\n${live(`${SKILLS}\n- delta – four`)}` }, { type: 'text', text: 'ok' }] }] },
    ...calls(200),
    // A later block leaves out what did not change.
    { role: 'user', content: live('# Now\nTuesday.') },
  ] });
  assert.ok(blocks.length > 800);
  assert.deepEqual(found(blocks), [['models', 2, 'user', '# Models'], ['skills', 4, 'result', '# My skills']]);
  // Each to its last line, with the blank line behind it: the rail then marks one of them at every height.
  const whole = (parts: ContextBlock[]) => liveSections(parts).map(({ block, at, to }) => parts[block]!.body.slice(at, to));
  assert.deepEqual(whole(blocks), [`${MODELS}\n`, `${SKILLS}\n- delta – four\n`]);
  assert.deepEqual(whole(read({ messages: [{ role: 'user', content: `${live(`${SKILLS}\n\n${MODELS}\n\n# Now\nMonday.`)}\n\nGo` }] })), [`${SKILLS}\n\n`, `${MODELS}\n\n`]);
  assert.deepEqual(found(read({ messages: [{ role: 'user', content: live('# Now\nMonday.') }, { role: 'user', content: 'About # My skills and\n# Models' }] })), [], 'no heading in a live block, no stop');
});

test('Skills and Models are found where Autark\'s own live text is the system\'s: behind Claude Code\'s label, and in the app record', () => {
  // As Claude Code 2.1.358 sends it: one system message right after the person's, every piece behind its label, the program's own lines around them.
  const label = 'UserPromptSubmit hook additional context: ', where = '# Where I am\nOn a PC.';
  const own = `# Environment\nWindows.\n\n${label}${live(where)}\n\n${label}${live(MODELS)}\n\nToday's date is 2026-12-25.`;
  const sent = read({ system: 'I am Anton.', messages: [{ role: 'user', content: [{ type: 'text', text: live(SKILLS) }, { type: 'text', text: 'Go' }] }, { role: 'system', content: [{ type: 'text', text: own }] }] });
  assert.deepEqual(found(sent), [['skills', 3, 'user', '# My skills'], ['models', 2, 'system', '# Models']]);
  const [, models] = liveSections(sent);
  assert.equal(sent[models!.block]!.body.slice(models!.at, models!.to), `${MODELS}\n`);
  // A later turn's message begins with the label itself.
  assert.deepEqual(found(read({ messages: [{ role: 'user', content: 'Go' }, { role: 'system', content: `${label}${live(MODELS)}` }] })), [['models', 2, 'system', '# Models']]);
  // Codex exposes the role, Claude's hook only the callback text. Neither is the user's. A typed label is not a role.
  const given = [{ type: 'text', text: live(SKILLS) }, { type: 'text', text: 'Go' }], block = live(`${where}\n\n${MODELS}`);
  const record = (body: unknown) => read({ ...ENGINE, earlier: [], input: engineInput(body)!.input, work: [] });
  const codex = record({ developer: { role: 'developer', content: [{ type: 'input_text', text: block }] }, params: { input: given } });
  assert.deepEqual(drawn(codex).filter((line) => line.includes(' input ')), ['chat/system: input 1 · role: developer · text:', 'chat/user: input 2:', 'chat/user: input 3:']);
  assert.deepEqual(found(codex), [['models', 2, 'system', '# Models'], ['skills', 3, 'user', '# My skills']]);
  const claude = record({ hook: [block], stdin: { type: 'user', message: { role: 'user', content: given } } });
  assert.deepEqual(drawn(claude).filter((line) => line.includes(' input ')), ['chat/user: input 1:', 'chat/user: input 2:', 'chat/plain: input 3 · type: UserPromptSubmit · text:']);
  assert.deepEqual(found(claude), [['skills', 3, 'user', '# My skills'], ['models', 2, 'plain', '# Models']]);
  assert.deepEqual(found(record({ stdin: [{ type: 'text', text: '--- developer ---\n\n' + block }] })), [['models', 2, 'user', '# Models']]);
  // The label in the middle of a sentence opens nothing.
  assert.deepEqual(found(read({ messages: [{ role: 'user', content: `I saw ${label}${live(MODELS)}` }] })), []);
});

test('one Skills stop for a catalogue split across Claude Code callbacks, until replaced', () => {
  const first = live(SKILLS), rows = '- four – "four"\n- five – "five"', last = '- six – "six"';
  const hooks = [first, live(rows), live(last + '\n\n' + MODELS)];
  const label = 'UserPromptSubmit hook additional context: ';
  const wire = (values: string[], gap = '\n\n') => read({ messages: [{ role: 'system', content: values.map((value) => label + value).join(gap) }] });
  const app = read({ ...ENGINE, earlier: [], input: engineInput({ hook: hooks, stdin: ['Go'] })!.input, work: [] });
  const typed = (text: string) => ({ type: 'UserPromptSubmit', text });
  const earlier = read({ ...ENGINE, earlier: [{ input: hooks.map(typed), work: [] }], input: [], work: [] });
  for (const blocks of [wire(hooks), wire(hooks, '\n\n\n'), app, earlier]) {
    const [skills, models] = liveSections(blocks);
    assert.deepEqual([skills!.count, models!.count], [6, 2]);
    assert.deepEqual(skills!.more!.map(({ block, at, to }) => blocks[block]!.body.slice(at, to)), [rows + '\n', last + '\n\n']);
  }
  assert.equal(liveSections(wire([...hooks, live('# My skills\nNo skills are available.')]))[0]!.count, 2);
  assert.equal(liveSections(wire([...hooks, live('# My skills\nNo skills are available.')]))[1]!.count, 0);
  assert.equal(liveSections(wire([first, live(rows)], '\n\nA different note.\n\n'))[0]!.count, 3);
  assert.equal(liveSections(read({ messages: [{ role: 'system', content: label + first }, { role: 'system', content: label + live(rows) }] }))[0]!.count, 3);
  // An empty work list leaves the last callback immediately next to the first one of another turn.
  const start = { input: [typed(first)], work: [] }, next = { input: [typed(live(rows))], work: [] };
  for (const record of [{ earlier: [start], ...next }, { earlier: [start, next], input: [], work: [] }]) {
    const [skills] = liveSections(read({ ...ENGINE, ...record }));
    assert.equal(skills!.count, 3);
    assert.equal(skills!.more, undefined);
  }
  assert.equal(liveSections(wire([first, live('# Now\nMonday.'), live(rows)]))[0]!.count, 3);
  assert.equal(liveSections(read({ messages: [{ role: 'system', content: label + first }, { role: 'user', content: label + live(rows) }] }))[0]!.count, 3);
});

test('a tool, a call, a result and thinking carry one line to stand folded: the name, then what it does or holds', () => {
  const long = `start ${'x'.repeat(400)}`;
  const blocks = read({
    system: 'I am Anton.', tools: [{ name: 'mcp__workforce__web__fetch', description: 'Fetches a page.\nAs text.', input_schema: SCHEMA }, { type: 'web_search_20250305', name: 'web_search', max_uses: 8 }],
    messages: [
      { role: 'user', content: 'Go' },
      { role: 'assistant', content: [{ type: 'thinking', thinking: 'Hm, a file', signature: 'c2ln' }, { type: 'tool_use', id: 't1', name: 'Read', input: { file_path: 'C:\\a.txt', limit: 5 } }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: [{ type: 'text', text: '1\tfirst\n2\tsecond' }] }] },
      { role: 'assistant', content: [{ type: 'tool_use', id: 't2', name: 'Grep', input: { pattern: long } }] },
      { role: 'assistant', content: 'Done.' },
    ],
  });
  const rows = blocks.map((block) => [block.kind, block.name, block.line]);
  assert.deepEqual([rows[0], rows[3], rows[8]], [['system', undefined, undefined], ['user', undefined, undefined], ['agent', undefined, undefined]], 'what is said stands open');
  assert.deepEqual(rows[1], ['tool', 'web.fetch', 'Fetches a page. As text.']);
  assert.deepEqual(rows[2], ['tool', 'web_search', 'max_uses: 8']);
  assert.match(rows[4]![2]!, /Hm, a file/);
  assert.deepEqual(rows[5], ['call', 'Read', 'file_path: C:\\a.txt limit: 5']);
  assert.deepEqual(rows[6], ['result', 'Read result', '1 first 2 second']);
  assert.ok(rows[7]![1] === 'Grep' && rows[7]![2]!.length === 300 && /start xxx/.test(rows[7]![2]!) && rows[7]![2]!.endsWith('…'), 'a long line is cut');
  assert.ok(pieceText(blocks[7]!).includes(long), 'the folded part keeps its whole text');
  assert.equal(oneLine(`${'a'.repeat(298)}😀b`).length, 299, 'never cut inside a character');
  // Of a Claude Code thought the app has a summary only (engines/claude/bodies.ts): folded and open, the row says so.
  const [summary, bare] = read({ messages: [{ role: 'assistant', content: [{ type: 'thinking', thinking_summary: 'I look\nit up.', signature: 's'.repeat(200) }, { type: 'thinking', thinking: '<REDACTED>', signature: 's'.repeat(200) }] }] });
  assert.deepEqual([summary!.kind, summary!.name, summary!.head], ['work', 'thinking summary', 'messages 1 · role: assistant · content 1 · type: thinking · thinking_summary:']);
  assert.match(summary!.line!, /^I look it up\./);
  assert.match(summary!.body, /^I look\nit up\.\n/);
  assert.deepEqual([bare!.name, /^<REDACTED>/.test(bare!.line!)], ['thinking', true]);
});

test('what the overlay does not know stands there as open, plain text; a kind it can tell by its name is drawn like one', () => {
  const blocks = read({ mystery: 'some new thing', messages: [
    { role: 'user', content: 'Hi' },
    { type: 'web_search_call', id: 'ws_1', status: 'completed', action: { query: 'weather today' } },
    { type: 'custom_tool_call_output', call_id: 'c1', output: 'applied' },
    { role: 'assistant', content: [{ type: 'redacted_thinking', data: '[masked]' }, { type: 'refusal', refusal: 'I cannot do that.' }] },
    { type: 'hologram', beam: 'blue and green' },
  ] });
  assert.deepEqual(blocks.map((block) => block.kind), ['plain', 'user', 'call', 'result', 'work', 'agent', 'plain']);
  assert.deepEqual([blocks[6]!.line, pieceText(blocks[6]!)], [undefined, 'messages 5 · type: hologram · beam:\nblue and green']);
  assert.deepEqual(overlay(wholeText('…tail of a cut request')).map(({ kind, head, body }) => [kind, head, body]), [['plain', '', '…tail of a cut request']]);
  assert.deepEqual(wholeText(''), []);
  assert.deepEqual(wholeText('[1]').map((piece) => JSON.parse(piece.body)), [[1]]);
  assert.deepEqual([wholeText('{}'), text({ messages: [{}] })], [[{ head: '', body: '{}' }], [{ head: 'messages 1:', body: '{}' }]]);
});

test('a name that looks like a path, a mark or a type of the text itself stands as JSON: two never read as one, and none decides how a piece is drawn', () => {
  const [call] = read({ messages: [{ type: 'tool_use', name: 'put', input: { 'a.b': 1, a: { b: 2 } } }] });
  assert.equal(call!.head, 'messages 1 · type: tool_use · name: put · input:');
  assert.deepEqual(JSON.parse(call!.body), { 'a.b': 1, a: { b: 2 } });
  const blocks = read({ 'x · type: tool_use · y': 'top', messages: [{ role: 'user', 'foo · type: tool_use · bar': 'one', note: 'two words' }] });
  assert.deepEqual(blocks.map((block) => [block.kind, block.head]), [['plain', ''], ['user', 'messages 1 · role: user']]);
  assert.deepEqual(JSON.parse(blocks[0]!.body), { 'x · type: tool_use · y': 'top' });
  assert.match(blocks[1]!.body, /"foo · type: tool_use · bar": "one"\n\}\nnote: two words$/);
});

test("the agent's line to its chat stands open as its own, in every engine's form; another tool with a text folds", () => {
  const kinds = (body: unknown) => read(body).map((block) => [block.kind, block.line !== undefined]);
  assert.deepEqual(kinds({ messages: [
    { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'mcp__workforce__chat__send', input: { to: '1.1.2', text: 'Done: the file is fixed.' } }] },
    { role: 'assistant', content: [{ type: 'tool_use', id: 't2', name: 'mcp__workforce__tools__call', input: { name: 'chat.send', args: { to: '1.1.2', text: 'Both of them' } } }] },
    { role: 'assistant', content: [{ type: 'tool_use', id: 't3', name: 'mcp__workforce__web__fetch', input: { url: 'https://x', text: 'not a chat' } }] },
  ] }), [['agent', false], ['agent', false], ['call', true]]);
  assert.deepEqual(kinds({ input: [{ type: 'function_call', call_id: 'c1', name: 'chat__send', arguments: '{"text":"Hello"}' }] }), [['agent', false]]);
  assert.deepEqual(kinds({ messages: [{ role: 'assistant', content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'chat__send', arguments: '{"text":"Hey"}' } }] }] }).at(-1), ['agent', false]);
  assert.deepEqual(kinds({ ...ENGINE, earlier: [], work: [{ kind: 'call', name: 'chat.send', args: '{"text":"Mine"}', result: 'sent' }] }).at(-1), ['agent', false]);
});

test("an engine's session: the prompt, the tools and whose record this is, then the turns", () => {
  const blocks = read(ENGINE);
  assert.ok(file(ENGINE).indexOf('From here on this is the record of the app.') < file(ENGINE).indexOf('earlier 1'), 'said before the turns');
  assert.deepEqual(blocks.filter((block) => block.area === 'chat').map((block) => `${block.kind}${block.failed ? ' failed' : ''}: ${block.head.split(' · ').filter((part) => !part.includes(': ')).join(' ')}`), [
    'user: earlier 1 input 1:', 'user: earlier 1 input 2:', 'call: earlier 1 work 1 args:', 'agent: earlier 1 work 2 text:', 'user: input 1:',
    'work: work 1 text:', 'plain: work 2 text:', 'user: work 3 text:', 'agent: work 4 text:', 'work: work 5 text:', 'call failed: work 6 args:', 'call: work 7 args:',
  ]);
});

test('the handover after a compaction is named, in every form the app sends it', () => {
  const handover = `${WHERE_I_STAND}\nThe page is half done.`, head = `${PROJECTION.compacted}, each once under its chat id.`;
  const named = (body: unknown) => read(body).filter((block) => block.name === 'My handover').map((block) => block.body);
  // A turn of the agent's own behind the app's line; a user turn (no line ahead of it, or an engine without roles); the
  // record of an engine with its own session; and behind the line in the same message, where what came before may be only this.
  assert.deepEqual(named({ messages: [{ role: 'user', content: head }, { role: 'assistant', content: handover }] }), [handover]);
  assert.deepEqual(named({ messages: [{ role: 'user', content: [{ type: 'text', text: handover }] }] }), [handover]);
  assert.deepEqual(named({ ...ENGINE, earlier: [{ input: [head], work: [{ kind: 'answer', text: handover }] }], input: [], work: [] }), [handover]);
  const joined = `${head}\n\n${handover}\n\nThat was before.`;
  const before = `${PROJECTION.history}\n\n${handover}`;
  assert.deepEqual(named({ messages: [{ role: 'user', content: joined }, { role: 'user', content: [{ type: 'text', text: before }] }] }), [joined, before]);
  // Not what only holds its words: the agent's line to a chat, a file it read, a person's quote, a sentence that begins so.
  assert.deepEqual(named({ messages: [
    { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'mcp__workforce__chat__send', input: { to: '1.1.2', text: handover } }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: handover }] },
    { role: 'user', content: `Alex wrote: ${handover}` },
    { role: 'assistant', content: `${WHERE_I_STAND} nothing is open.\nMore.` },
  ] }), []);
});

test('Copy as JSON is the request itself: settings, cache marks and masked values as kept, nothing added; a cut end gives none', () => {
  const out = contextJson(JSON.stringify(ANTHROPIC))!;
  assert.deepEqual(JSON.parse(out), ANTHROPIC);
  assert.ok(out.startsWith('{\n  "model"'), 'pure JSON, laid out to read');
  assert.equal(contextJson(JSON.stringify(ANTHROPIC).slice(-60)), undefined);
});

test('the token estimate counts the request as it was sent, not as it is laid out here', () => {
  const raw = JSON.stringify(ANTHROPIC);
  assert.equal(contextTokens(raw), Math.round(raw.length / 4));
});

test('the turns a fresh session was given read as turns: mine as my answers, the others as what was said to me', () => {
  const given = engineInput({ system: 'I am Anton.', earlier: [{ role: 'assistant', text: 'Earlier.' }, { role: 'user', text: 'One' }, { role: 'assistant', text: 'Did it.' }, { role: 'user', text: 'Two' }, { role: 'tool' }], stdin: { type: 'user', message: { role: 'user', content: [{ type: 'text', text: 'Hi' }] } } })!;
  assert.deepEqual(given.earlier, [
    { input: [], work: [{ kind: 'answer', text: 'Earlier.' }] },
    { input: ['One'], work: [{ kind: 'answer', text: 'Did it.' }] },
    { input: ['Two'], work: [] },
  ]);
  assert.deepEqual(given.input, ['Hi']);
  const blocks = read({ ...ENGINE, earlier: given.earlier, input: given.input, work: [] }).filter((block) => block.kind === 'agent' || block.kind === 'user');
  assert.deepEqual(blocks.map((block) => [block.kind, block.body]), [['agent', 'Earlier.'], ['user', 'One'], ['agent', 'Did it.'], ['user', 'Two'], ['user', 'Hi']]);
  assert.deepEqual(engineInput({ stdin: { message: { content: 'Hi' } } })?.earlier, []);
});
