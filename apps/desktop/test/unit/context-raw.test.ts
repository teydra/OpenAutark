// The raw context behind an agent's "Context" (src/runtime/context/raw.ts): the last turn's prompt and the engine's
// session since its last compaction, secrets blanked, nothing where nothing was recorded.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sinceCompaction } from '../../src/runtime/context/raw.ts';

test('the session is shown from its last compaction on, in either engine\'s format', () => {
  const claude = ['{"type":"user","n":1}', '{"type":"system","subtype":"compact_boundary"}', '{"type":"user","n":2}'].join('\n');
  assert.equal(sinceCompaction(claude), '{"type":"system","subtype":"compact_boundary"}\n{"type":"user","n":2}');
  const codex = ['{"type":"compacted","n":1}', 'a', '{"type":"compacted","n":2}', 'b'].join('\n');
  assert.equal(sinceCompaction(codex), '{"type":"compacted","n":2}\nb');
  assert.equal(sinceCompaction('{"type":"user"}\n'), '{"type":"user"}\n', 'never compacted: everything');
});
