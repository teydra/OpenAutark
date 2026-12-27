// ToolOutput → MCP CallToolResult (mcp/convert.ts). B-080: the result carries the text and images only – Claude Code
// hands an agent nothing but structuredContent when it is there, so a page snapshot or a UI tree read as {"url","tab"}.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { errorResult, toCallResult, toMcpTool } from '../../../src/runtime/mcp/convert.ts';
import { WHOLE_CHARS } from '../../../src/runtime/tools/outputs.ts';

test('every listed tool raises Claude Code\'s 50,000-character file bound above our longest whole result (round 16)', () => {
  const listed = toMcpTool({ name: 'chat.read', description: 'Reads a chat.', inputSchema: { type: 'object' } } as Parameters<typeof toMcpTool>[0]) as unknown as { _meta?: Record<string, unknown> };
  const bound = listed._meta?.['anthropic/maxResultSizeChars'];
  assert.equal(typeof bound, 'number', 'the key Claude Code reads (code.claude.com/docs/en/mcp)');
  assert.ok((bound as number) >= WHOLE_CHARS + 1_000, 'a whole line with its label is never written to a file');
  assert.ok((bound as number) <= 500_000, 'Claude Code\'s ceiling');
});

test('a tool result reaches the agent as its text and images, never as structuredContent', () => {
  const page = toCallResult({ content: [{ type: 'text', text: 'Tab t1 · my own browser · https://kuwaittimes.com/ · "Kuwait Times"\n- heading "News" [ref=e1]' }], structured: { url: 'https://kuwaittimes.com/', tab: 't1' } });
  assert.deepEqual(page, { content: [{ type: 'text', text: 'Tab t1 · my own browser · https://kuwaittimes.com/ · "Kuwait Times"\n- heading "News" [ref=e1]' }], isError: false });
  assert.equal('structuredContent' in page, false);
  const shot = toCallResult({ content: [{ type: 'image', mime: 'image/jpeg', dataBase64: 'AAAA' }, { type: 'text', text: '' }], structured: { width: 1 } });
  assert.deepEqual(shot, { content: [{ type: 'image', data: 'AAAA', mimeType: 'image/jpeg' }], isError: false }, 'empty text parts are dropped');
  const part = toCallResult({ content: [{ type: 'image', mime: 'image/jpeg', dataBase64: 'AAAA' }, { type: 'audio', mime: 'audio/wav', dataBase64: 'UklGRg==' }] });
  assert.deepEqual(part.content[1], { type: 'audio', data: 'UklGRg==', mimeType: 'audio/wav' }, 'a video part\'s own sound (27.12.2026)');
  assert.deepEqual(toCallResult({ content: [], isError: true, structured: { a: 1 } }), { content: [{ type: 'text', text: 'The tool failed.' }], isError: true });
  assert.deepEqual(errorResult(''), { content: [{ type: 'text', text: 'The tool failed.' }], isError: true });
});
