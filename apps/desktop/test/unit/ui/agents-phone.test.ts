// 22.12.2026 "Agents may work on this phone" (2.1.101): the page's side of the phone's own switch (src/ui/lib/agents-phone.ts) –
// the app's message, the words, the taps, and the PC's device row, which shows the phone's word instead of a second switch.

import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { letAgentsUseScreen, letAgentsWork, readPhoneAgents } from '../../../src/ui/lib/agents-phone.ts';
import { adoptPort, resetNativePort } from '../../../src/ui/pwa/native-port.ts';
const open: MessagePort[] = [];
afterEach(() => { resetNativePort(); for (const port of open.splice(0)) port.close(); });

test('the page takes the app\'s message and nothing malformed', () => {
  assert.deepEqual(readPhoneAgents({ t: 'agentsHere', on: true, screen: 'step' }), { on: true, asks: false, screen: 'step' });
  assert.deepEqual(readPhoneAgents({ t: 'agentsHere', on: false, asks: true, screen: 'off' }), { on: false, asks: true, screen: 'off' });
  assert.equal(readPhoneAgents({ t: 'agentsHere', on: true, asks: true, screen: 'on' })?.asks, false, 'on asks for nothing');
  assert.equal(readPhoneAgents({ t: 'agentsHere', screen: 'on' }), null);
  assert.equal(readPhoneAgents({ t: 'agentsHere', on: true, screen: 'maybe' }), null);
});

test('the taps go to the app as they are; without the app nothing is sent', async () => {
  assert.equal(letAgentsWork(true), false);
  const channel = new MessageChannel();
  open.push(channel.port2);
  const got: unknown[] = [];
  const all = new Promise<void>((resolve) => { channel.port2.onmessage = (event: MessageEvent) => { got.push(JSON.parse(event.data as string)); if (got.length === 2) resolve(); }; });
  adoptPort(channel.port1);
  letAgentsWork(false); letAgentsUseScreen();
  await all;
  assert.deepEqual(got, [{ t: 'agentsHere', on: false }, { t: 'agentsHere', screen: true }]);
});
