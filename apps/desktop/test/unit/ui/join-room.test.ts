import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { joinRoomPath } from '../../../src/ui/calls/join-room.ts';

test('empty room starts; running room joins the existing call', async () => {
  const steps: unknown[][] = [];
  const paths = { start: async (id: string) => { steps.push(['start', id]); }, join: async (id: string, call: string) => { steps.push(['join', id, call]); } };
  await joinRoomPath('room', undefined, paths);
  await joinRoomPath('room', 'call', paths);
  assert.deepEqual(steps, [['start', 'room'], ['join', 'room', 'call']]);
});
