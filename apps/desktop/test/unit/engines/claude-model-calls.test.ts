// Package C (KI-Runde 17.11.2026): the Claude Code stream parser counts each main-thread message_start as one model call of
// the turn and carries the count on every 'usage' event; a subagent's message_start is not the turn's. The cost a result
// reports is the session's running total: the latest one stands.
// Owns: these assertions only. Never: a real Claude Code binary.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ClaudeStreamParser } from '../../../src/runtime/engines/claude/stream.ts';
const result = (cost: number) => ({
  type: 'result', subtype: 'success', is_error: false, result: 'ok', total_cost_usd: cost,
  usage: { input_tokens: 6, cache_read_input_tokens: 1_800, cache_creation_input_tokens: 200, output_tokens: 40 },
});

test('claude: with two results the latest running total stands, also when it is lower', () => {
  const parser = new ClaudeStreamParser(() => {}, () => 0);
  parser.push(result(2));
  parser.push(result(1.5));
  assert.equal(parser.state.usage?.costUsd, 1.5, 'the old code added the two (3.5)');
});
