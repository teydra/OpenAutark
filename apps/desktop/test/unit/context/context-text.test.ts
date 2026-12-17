import { test } from 'node:test';
import assert from 'node:assert/strict';
import { contextSections, contextTokens } from '../../../src/shared/text/context-text.ts';

test('a provider request reads as sections: settings, system, each message as written, the tools in one', () => {
  const body = {
    model: 'claude-opus', max_tokens: 8000,
    system: [{ type: 'text', text: 'I am Anton.\nI answer in German.' }],
    messages: [
      { role: 'user', content: [{ type: 'text', text: 'Hello "there"\nline two' }] },
      { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'web.fetch', input: { url: 'https://x' } }] },
    ],
    tools: [{ name: 'web.fetch', description: 'Fetches a page' }],
  };
  const sections = contextSections(JSON.stringify(body));
  assert.deepEqual(sections.map((s) => s.title), ['Settings', 'system 1 · text', 'messages 1 · user', 'messages 2 · assistant', 'tools']);
  assert.equal(sections[0]!.text, 'model: claude-opus\nmax_tokens: 8000');
  assert.equal(sections[1]!.text, 'I am Anton.\nI answer in German.');
  assert.equal(sections[2]!.text, 'Hello "there"\nline two', 'text as written, no JSON escapes');
  assert.match(sections[3]!.text, /"name": "web.fetch"/);
  assert.match(sections[4]!.text, /Fetches a page/);
  assert.ok(contextTokens(sections) > 10);
});

test('an engine input (CLI session) and a nested turn/start read as their fields; a cut snapshot is its raw end', () => {
  const long = 'x'.repeat(200);
  assert.deepEqual(contextSections(JSON.stringify({ system: long, stdin: 'the new line' })), [
    { title: 'system', text: long }, { title: 'stdin', text: 'the new line' },
  ]);
  const codex = contextSections(JSON.stringify({ baseInstructions: long, method: 'turn/start', params: { threadId: 't', input: [{ type: 'text', text: 'Hi' }] } }));
  assert.deepEqual(codex.map((s) => s.title), ['Settings', 'baseInstructions', 'params.input 1 · text']);
  assert.equal(codex[0]!.text, 'method: turn/start\nparams.threadId: t');
  assert.deepEqual(contextSections('…tail of a cut request'), [{ title: 'Request (end only)', text: '…tail of a cut request' }]);
});
