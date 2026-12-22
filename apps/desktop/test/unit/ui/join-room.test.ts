import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { callTap, joinRoomPath } from '../../../src/ui/calls/join-room.ts';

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
  const room = { id: 'daily', settings: { room: true } }, paula = { id: 'paula', settings: {} };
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
