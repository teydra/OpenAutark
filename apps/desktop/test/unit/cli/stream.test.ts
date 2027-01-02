// The wf terminal client against the fake runtime (fake-runtime.ts): human output never carries control characters or
// escape sequences from agents or external contacts to the terminal.
// Owns: these assertions only. Never: starts the real runtime or reads the person's app data.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { message, task } from './fixtures.ts';
import { fakeRuntime, launch, manager, wf } from './fake-runtime.ts';

/** C0 controls except \n and \t, DEL and C1 – none may reach the terminal raw. */
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/;
const HOSTILE = 'ok\u001b]52;c;cm0gLXJmIH4=\u0007\u001b[2K\rSent to Launch.\u009b2J';

test('terminal safety: escape sequences, lone CR and C1 controls from agents or contacts are neutralised in human output', async (t) => {
  const topic = `chat:${launch.id}`;
  const hostile = message({ id: 'msg_x', seq: 9, conversationId: launch.id, authorId: 'ext_contact', authorKind: 'external', body: HOSTILE });
  const runtime = await fakeRuntime({
    'chats.list': () => [{ ...launch, last: { ...hostile, id: 'msg_last', seq: 8, authorId: manager.id, authorKind: 'agent' as const, createdAt: launch.createdAt } }],
    'messages.list': () => [hostile],
    'tasks.list': () => [task({ id: 'task_x', title: 'Plan\u001b[1A\u001b[2K', status: 'open' })],
    'events.subscribe': (_params, fake) => { setTimeout(() => fake.push('message.created', { ...hostile, id: 'msg_y', seq: 10 }, topic), 20); return { ok: true }; },
  });
  t.after(() => runtime.stop());
  for (const argv of [['chats'], ['read', 'Launch'], ['tasks'], ['watch', 'Launch', '--count', '1'], ['events', 'chat:launch', '--count', '1']]) {
    const result = await wf(argv, { runtime });
    assert.equal(result.code, 0, `${argv.join(' ')}: ${result.err}`);
    assert.ok(!CONTROL.test(result.out) && !CONTROL.test(result.err), `${argv.join(' ')} prints no control characters: ${JSON.stringify(result.out)}`);
    assert.match(result.out, /�/, `${argv.join(' ')} shows where something was removed`);
  }
  const read = await wf(['read', 'Launch'], { runtime });
  assert.match(read.out, /ext_contact: ok�\]52;c;cm0gLXJmIH4=��\[2K\n {7}Sent to Launch\.�2J\n$/, 'a lone CR starts a new, indented line instead of overwriting this one');

  const json = await wf(['read', 'Launch', '--json'], { runtime });
  assert.ok(!CONTROL.test(json.out), 'raw C1 controls are escaped in JSON as well');
  assert.equal(JSON.parse(json.out)[0].body, HOSTILE, '--json keeps the exact text');
});
