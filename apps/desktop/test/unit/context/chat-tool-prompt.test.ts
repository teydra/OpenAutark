// CEO 20.12.2026, the chat as a tool call (Beta): with the Beta switch on, "# How I work" says that a line reaches someone
// only through chat.send and that the text outside tool calls reaches nobody – in Autark's text, a company's copy from before
// and an agent's own alike; without Beta it says the <chat> block. The switch starts a session fresh.
// 1.9.11: an old own copy still promised that closing words answer the person, so answers stayed in the run log unseen.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Settings } from '../../../src/shared/model/system.ts';
import { promptKey } from '../../../src/runtime/agents/session-key.ts';
import { CHAT_TOOL_LINE, withDelivery } from '../../../src/runtime/org/standard.ts';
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

const prompts = { standardText: (name: string) => (name === CHAT_TOOL_LINE || name === 'work-talking' ? shippedPrompt(name) : '') };
const shippedLine = (beta: boolean): string => prompts.standardText(beta ? CHAT_TOOL_LINE : 'work-talking').split('\n').find((line) => line.startsWith(beta ? TOOL : BLOCK))!;
const count = (text: string, part: string): number => text.split(part).length - 1;

test('an own How I work keeps a delivery line that is true now; an outdated one gives its place to the shipped line', () => {
  const own = `# How I work\nMine.\n${BLOCK}, as I learned it.\nEnd.`;
  assert.equal(withDelivery(prompts, own, false), own, 'Beta off: the owner\'s block line stands');
  assert.equal(withDelivery(prompts, own, true), `# How I work\nMine.\n${shippedLine(true)}\nEnd.`);
  const tool = '# How I work\nA line reaches someone only through chat.send, short.\nEnd.';
  assert.equal(withDelivery(prompts, tool, true), tool, 'Beta on: the owner\'s chat.send line stands');
  assert.equal(withDelivery(prompts, tool, false), `# How I work\n${shippedLine(false)}\nEnd.`);
  assert.equal(withDelivery({ standardText: () => '' }, own, true), own, 'without the shipped line the text stays whole');
  assert.equal(withDelivery(prompts, '', true), '');
});

test('1.9.11: every older wording that promises closing words to the person goes, Beta on and off', () => {
  const PANE = 'What Ada should see I open in their pane or attach; a full path I write opens with one tap for them.';
  const old = [
    '- A line reaches someone only as a `<chat to="ID">text</chat>` block (ID as shown). Everything else I write is my run log. My closing words follow the newest "→ My closing words go to …" line.',
    'A line reaches a chat as `<chat to="ID">text</chat>`, with the id its messages show; my closing words reach one only when the last line of my input says so.',
    `- A line to someone exists only as a \`<chat>\` block in the text I answer with. My closing words answer the person whose line to me started the turn. ${PANE}`,
    `- One mind across all my chats. A line to someone exists only as a \`<chat>\` block in the text I answer with. My closing words answer the person. ${PANE}`,
    `- I address a chat with a \`<chat>\` block: I write \`<chat to="ch_…">text</chat>\`. My closing words are a message to the person in the latest cue. ${PANE}`,
  ];
  for (const beta of [false, true]) {
    for (const line of old) {
      const next = withDelivery(prompts, `# How I work\nBefore.\n${line}\n- After.`, beta);
      const bullet = line.startsWith('- ') ? '- ' : '';
      const pane = line.includes(PANE) ? `- ${PANE}\n` : '';
      assert.equal(next, `# How I work\nBefore.\n${bullet}${shippedLine(beta)}\n${pane}- After.`);
      assert.equal(withDelivery(prompts, next, beta), next, 'a second pass changes nothing');
    }
    const all = withDelivery(prompts, `# How I work\n${old.join('\n')}\n- When whoever wrote to me probably wants an answer, I send it as a \`<chat>\` block before I end.`, beta);
    assert.equal(count(all, shippedLine(beta)), 1, 'said once');
    assert.doesNotMatch(all, /closing words|probably wants/i);
    assert.equal(withDelivery(prompts, '# How I work\nMine.', beta), `# How I work\nMine.\n\n${shippedLine(beta)}`, 'a text that says nothing about it gets the line at its end');
  }
});

test('1.9.11: the prompt of an agent with an old own How I work carries the true line, and nothing else of it changes', () => {
  const f = fixture();
  const mine = f.org.add({ ...f.vid, instructions: '# How I work\nShort cuts.\n- A line to someone exists only as a `<chat>` block in the text I answer with. My closing words answer the person.\n- Last.\n\n## My role\nVideo editor.' });
  for (const beta of [false, true]) {
    withBeta(f, beta);
    const stable = f.context.prompt({ agent: mine, mode: VIDEO_MODE, route: route() }).stable;
    assert.ok(stable.includes(`Short cuts.\n- ${shippedLine(beta)}\n- Last.`), how(stable));
    assert.doesNotMatch(how(stable), /closing words/i);
  }
});
