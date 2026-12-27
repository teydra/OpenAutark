import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { callTap, joinRoomPath } from '../../../src/ui/calls/join-room.ts';
import { startOnce } from '../../../src/ui/chat/call/start-turn.ts';

test('empty room starts; running room joins the existing call', async () => {
  const steps: unknown[][] = [];
  const paths = { start: async (id: string) => { steps.push(['start', id]); }, join: async (id: string, call: string) => { steps.push(['join', id, call]); } };
  await joinRoomPath('room', undefined, paths);
  await joinRoomPath('room', 'call', paths);
  assert.deepEqual(steps, [['start', 'room'], ['join', 'room', 'call']]);
});

test('a tap on a chat\'s call, from its button or the phone bubble: a ring is answered, a running call joined, a room entered as a meeting', async () => {
  const steps: unknown[][] = [];
  const paths = {
    answer: async (id: string, call: string) => { steps.push(['answer', id, call]); },
    meeting: (id: string) => { steps.push(['meeting', id]); },
    enter: async (id: string, call?: string) => { steps.push(['enter', id, call]); },
  };
  const room = { id: 'daily', settings: { room: true as const } }, paula = { id: 'paula', settings: {} };
  await callTap(paula, undefined, paths);
  await callTap(paula, { callId: 'c1', state: 'running' }, paths);
  await callTap(paula, { callId: 'c2', state: 'ringing' }, paths);
  await callTap(room, undefined, paths);
  await callTap(room, { callId: 'c3', state: 'running' }, paths);
  await callTap(room, { callId: 'c4', state: 'ringing' }, paths);
  assert.deepEqual(steps, [
    ['enter', 'paula', undefined], ['enter', 'paula', 'c1'], ['answer', 'paula', 'c2'],
    ['meeting', 'daily'], ['enter', 'daily', undefined], ['meeting', 'daily'], ['enter', 'daily', 'c3'], ['answer', 'daily', 'c4'],
  ]);
});

test('the call asked for twice while the first start still waits for the PC starts once; another chat and a later call are free', async () => {
  const started: string[] = [];
  let arrive = () => {};
  const slow = new Promise<void>((resolve) => { arrive = resolve; });
  const first = startOnce('paula', async () => { started.push('first'); await slow; });
  await startOnce('paula', async () => { started.push('second'); });
  await startOnce('otto', async () => { started.push('otto'); });
  assert.deepEqual(started, ['first', 'otto']);
  arrive();
  await first;
  await assert.rejects(startOnce('paula', async () => { started.push('failed'); throw new Error('PC not reached'); }), /not reached/);
  await startOnce('paula', async () => { started.push('again'); });
  assert.deepEqual(started, ['first', 'otto', 'failed', 'again']);
});
