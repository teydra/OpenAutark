// CEO 20.12.2026 15:21: the model that answered need not show beside every message – it stands in the message's one time
// tooltip (meta.model from turn-finish.ts: the model that really ran, never "Auto"), and on the agent's page.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

test("a message shows no visible model word; the model and effort stand in the time's tooltip only", () => {
  const source = read('../../../src/ui/chat/MessageItem.tsx');
  assert.doesNotMatch(source, /message-model/);
  assert.doesNotMatch(source, /madeBy/);
  assert.match(source, /title=\{`\$\{fullDate\(message\.createdAt\)\}\$\{via\}`\}/);
  assert.match(source, /message\.meta\.model \? ` · \$\{message\.meta\.model\}\$\{message\.meta\.effort/);
  assert.doesNotMatch(read('../../../src/ui/styles/chat.css'), /\.message-model/);
});
