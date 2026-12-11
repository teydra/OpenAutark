// Which fences wrap: prose (no language, text, mail, Markdown) does, code keeps its lines.
// Owns: these assertions only. Never: a DOM or rendering (test/ui/fence-wrap.test.mjs shows the boxes).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { wrapsFence } from '../../../src/shared/blocks/wrap.ts';

test('a fence without a language or with a prose one wraps; a code fence does not', () => {
  for (const info of [undefined, '', '  ', 'text', 'TXT', 'plain', 'plaintext', 'email', 'Mail', 'markdown', 'md', 'text title=Mail']) assert.equal(wrapsFence(info), true, `${info}`);
  for (const info of ['ts', 'js', 'sh', 'bash', 'json', 'diff', 'yaml', 'python', 'html', 'ui', 'app', 'mermaid', 'textile']) assert.equal(wrapsFence(info), false, info);
});
