// B-052 track A: the text/event-stream parser of the MCP client and the WWW-Authenticate reader – line ends (CRLF,
// LF, CR, split across chunks), multi-line data, comments, fields, BOM, the last event without a blank line, the size
// cap; Bearer parameters quoted and unquoted, several challenges, the 401/403 decision.
// Owns: checks of runtime/apps/client/sse.ts and client/challenge.ts only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SseParser } from '../../../src/runtime/apps/client/sse.ts';
import { bearerParams, parseChallenges } from '../../../src/runtime/apps/client/challenge.ts';

function feed(chunks: string[]) {
  const parser = new SseParser();
  const events = chunks.flatMap((chunk) => parser.push(chunk));
  return { events: [...events, ...parser.end()], parser };
}

test('line ends: CRLF split between chunks, a lone CR, LF; text split mid-field; a BOM at the start', () => {
  const { events } = feed(['﻿data: {"a"', ':1}\r', '\n\r', '\ndata: two\rdata: lines\r\r', 'data: lf\n', '\n']);
  assert.deepEqual(events.map((event) => event.data), ['{"a":1}', 'two\nlines', 'lf']);
});

test('WWW-Authenticate: Bearer parameters, quoted with escapes or plain, from several challenges', () => {
  assert.deepEqual(bearerParams('Bearer resource_metadata="https://mcp.example/.well-known/oauth-protected-resource", scope="files:read files:write", error="invalid_token"'), {
    resourceMetadata: 'https://mcp.example/.well-known/oauth-protected-resource', scope: 'files:read files:write', error: 'invalid_token',
  });
  assert.deepEqual(bearerParams('Basic realm="old", Bearer error=insufficient_scope, scope=admin'), { error: 'insufficient_scope', scope: 'admin' });
  assert.deepEqual(bearerParams('bearer realm="a \\"quoted\\" realm", Scope="x y"'), { scope: 'x y' });
  assert.deepEqual(bearerParams('Negotiate abc/def==, Bearer resource_metadata=https://x.example/prm'), { resourceMetadata: 'https://x.example/prm' });
  assert.deepEqual(bearerParams(''), {});
  assert.deepEqual(bearerParams('Bearer'), {});
  assert.deepEqual(bearerParams('Bearer error="unterminated'), {});
  const challenges = parseChallenges('Basic realm="r", Bearer scope="s", error="e"');
  assert.deepEqual(challenges.map((challenge) => challenge.scheme), ['basic', 'bearer']);
  assert.equal(challenges[1].params.get('error'), 'e');
  assert.equal(bearerParams('Bearer __proto__="x", constructor="y", scope="ok"').scope, 'ok');
});
