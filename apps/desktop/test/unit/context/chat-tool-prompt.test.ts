// CEO 20.12.2026, the chat as a tool call (Beta): with the Beta switch on, "# How I work" says that a line reaches someone
// only through chat.send and that the text outside tool calls reaches nobody – in Autark's text, a company's copy from before
// and an agent's own alike; without Beta the text stays as it was. The switch starts a session fresh.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Settings } from '../../../src/shared/model/system.ts';
import { promptKey } from '../../../src/runtime/agents/session-key.ts';
import { CHAT_TOOL_LINE, withChatTool } from '../../../src/runtime/org/standard.ts';
import { fixture, route, VIDEO_MODE } from './fixture.ts';
import { shippedPrompt } from './standard-file.ts';

const BLOCK = 'A line reaches someone only as a `<chat to="ID">text</chat>` block';
const TOOL = 'A line reaches someone only through chat.send, Autark\'s own company chat';

function withBeta(f: ReturnType<typeof fixture>, on: boolean): void {
  const before = f.services.settings.get();
  f.services.settings = { ...f.services.settings, get: () => ({ ...before, preferences: { ...before.preferences, betaVersions: on } }) as Settings };
}

const how = (stable: string): string => stable.slice(stable.indexOf('# How I work'), stable.indexOf('# What we settled here') >= 0 ? stable.indexOf('# What we settled here') : undefined);

test('the shipped Beta line: chat.send, the final text reaching nobody, done: true – calm, in the first person', () => {
  const line = shippedPrompt(CHAT_TOOL_LINE);
  assert.equal(line.split('\n').length, 1, 'one line, in the place of one line');
  assert.ok(line.startsWith(TOOL));
  assert.match(line, /What I write outside tool calls reaches nobody, so nothing for people needs to stand there: it is my working log\./);
  assert.match(line, /`done: true`, and my turn ends with it\./);
  assert.doesNotMatch(line, /<chat|\byou\b|\bmust\b|\{\{/);
});

test('Beta off: How I work sends by <chat> block, as before; Beta on: only through chat.send, and the switch starts fresh', () => {
  const f = fixture();
  const off = f.context.prompt({ agent: f.vid, mode: VIDEO_MODE, route: route() });
  assert.ok(how(off.stable).includes(BLOCK));
  assert.ok(!off.stable.includes('chat.send, Autark'));
  withBeta(f, true);
  const on = f.context.prompt({ agent: f.vid, mode: VIDEO_MODE, route: route() });
  assert.ok(how(on.stable).includes(TOOL));
  assert.doesNotMatch(how(on.stable), /<chat|as a `<chat>` block/, 'no word of blocks is left in How I work');
  assert.ok(how(on.stable).includes('A person hears from me in the language they write in'), 'the lines around it stay');
  assert.notEqual(promptKey(on), promptKey(off), 'switching Beta starts the session fresh');
  withBeta(f, false);
  assert.equal(f.context.prompt({ agent: f.vid, mode: VIDEO_MODE, route: route() }).stable, off.stable, 'Beta off again: byte for byte as before');
});

test('Beta on: an own How I work with the block line gets the chat.send line in its place; one without stays as it is', () => {
  const prompts = { standardText: (name: string) => (name === CHAT_TOOL_LINE ? `${TOOL}: \`to\` ….\n` : '') };
  const own = `# How I work\nMine.\n${BLOCK}, with the id its messages show. Everything else I write is my working log.\nEnd.`;
  assert.equal(withChatTool(prompts, own), `# How I work\nMine.\n${TOOL}: \`to\` ….\nEnd.`);
  assert.equal(withChatTool(prompts, '# How I work\nMine.'), '# How I work\nMine.');
  assert.equal(withChatTool({ standardText: () => '' }, own), own, 'without the shipped line the text stays whole');

  const f = fixture();
  withBeta(f, true);
  const mine = f.org.add({ ...f.vid, instructions: `# How I work\nShort cuts.\n${BLOCK}, as I learned it.\n\n## My role\nVideo editor.` });
  const stable = f.context.prompt({ agent: mine, mode: VIDEO_MODE, route: route() }).stable;
  assert.ok(stable.includes(`Short cuts.\n${TOOL}`));
  assert.ok(!stable.includes('as I learned it'));
});
