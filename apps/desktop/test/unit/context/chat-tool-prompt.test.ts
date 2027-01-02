// CEO 20.12.2026, the chat as a tool call (Beta): with the Beta switch on, "# How I work" says that a line reaches someone
// only through chat.send and that the text outside tool calls reaches nobody – in Autark's text, a company's copy from before
// and an agent's own alike; without Beta it says the <chat> block. The switch starts a session fresh.
// 1.9.11: an old own copy still promised that closing words answer the person, so answers stayed in the run log unseen.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Settings } from '../../../src/shared/model/system.ts';
import { promptKey } from '../../../src/runtime/agents/session-key.ts';
import { fixture, route, VIDEO_MODE } from './fixture.ts';

const BLOCK = 'A line reaches someone only as a `<chat to="ID">text</chat>` block';
const TOOL = 'A line reaches someone only through chat.send, Autark\'s own company chat';

function withBeta(f: ReturnType<typeof fixture>, on: boolean): void {
  const before = f.services.settings.get();
  f.services.settings = { ...f.services.settings, get: () => ({ ...before, preferences: { ...before.preferences, betaVersions: on } }) as Settings };
}

const how = (stable: string): string => stable.slice(stable.indexOf('# How I work'), stable.indexOf('# What we settled here') >= 0 ? stable.indexOf('# What we settled here') : undefined);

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
