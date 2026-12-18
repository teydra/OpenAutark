// The person's own meeting addresses at the agent: calendar.list gives them in the person's own chat, with the link an ID
// stands for, and to nobody who reads along; the prompt's environment names the platforms only.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { meetingsLine } from '../../../src/runtime/context/environment.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import { calendarTools } from '../../../src/runtime/tools/builtin/calendar.ts';
import { DAY, world } from './fixture.ts';

const addresses = [{ name: 'Teams', address: '123 456 789' }, { name: 'Zoom', address: '123 4567 8901' }];
function setup(saved = addresses) {
  const w = world();
  Object.assign(w.settings, { meetings: { addresses: saved } });
  const chat = w.chat();
  const list = async () => {
    const ctx = { agent: w.org.get('ag_mara')!, runId: 'run_1', mode: 'secretary', services: w.s, signal: new AbortController().signal, status: () => {}, conversationId: chat.id } as unknown as ToolContext;
    const out = await calendarTools.find((tool) => tool.name === 'calendar.list')!.run({ from: DAY, to: DAY } as never, ctx);
    const text = (out.content[0] as { text: string }).text;
    return { error: out.isError === true, text, data: out.isError ? undefined : JSON.parse(text) as Record<string, unknown> };
  };
  return { ...w, chat, list };
}

test('calendar.list gives the saved addresses to the person\'s own agent', async () => {
  const out = await setup().list();
  assert.equal(out.error, false);
  assert.deepEqual(out.data!.meetingAddresses, [addresses[0], { ...addresses[1], link: 'https://zoom.us/j/12345678901' }]);
  assert.doesNotMatch((await setup([]).list()).text, /meetingAddresses/, 'none saved: not a word');
});

test('where others read along, the addresses stay out', async () => {
  const colleague = setup();
  colleague.addPerson(colleague.chat.id);
  const guest = setup();
  guest.db.run("INSERT INTO members (conversation_id, member_id, kind, joined_at) VALUES (?, ?, 'external', 1)", [guest.chat.id, 'ext:tg:123:Bob (Telegram)']);
  for (const w of [colleague, guest]) {
    const out = await w.list();
    assert.equal(out.error, false);
    assert.doesNotMatch(out.text, /meetingAddresses|123 456 789/);
  }
});

test('the prompt names the platforms, never an address, and says what the agent cannot do there', () => {
  const line = meetingsLine(new Set(['calendar.list']), addresses);
  assert.match(line, /\(Teams, Zoom\): calendar\.list/);
  assert.match(line, /cannot speak or listen/);
  assert.doesNotMatch(line, /\d/);
  assert.equal(meetingsLine(new Set(), addresses), '', 'without calendar.list there is no way to them');
  assert.equal(meetingsLine(new Set(['calendar.list']), []), '');
});
