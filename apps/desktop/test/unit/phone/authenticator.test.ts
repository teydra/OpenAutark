// 5A2: phone.authenticator_code takes the live code beside the named account from the authenticator's screen tree into
// secret://phone-code and never returns the code itself; a locked phone is not touched.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { phoneTools } from '../../../src/runtime/phone/tools.ts';
import { authCodeIn, AUTH_APPS } from '../../../src/runtime/phone/authenticator.ts';
import type { PhoneNode } from '../../../src/runtime/phone/uiautomator.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';

const S9 = '414537364e473098';
const node = (text: string, top: number): PhoneNode => ({ text, cls: 'TextView', bounds: [0, top, 500, top + 40] } as PhoneNode);
const SCREEN = [node('Google Authenticator', 0), node('Stripe: owner@example.org', 200), node('123 456', 250), node('GitHub: owner', 400), node('654321', 450)];

test('the code nearest the named account is taken; digits only', () => {
  assert.equal(authCodeIn(SCREEN, 'stripe'), '123456');
  assert.equal(authCodeIn(SCREEN, 'GitHub'), '654321');
  assert.equal(authCodeIn(SCREEN, 'Apple'), undefined);
  assert.equal(authCodeIn([node('Stripe', 10), node('Version 7.0', 60)], 'Stripe'), undefined, 'no six digits, no code');
  assert.equal(authCodeIn(SCREEN, ''), 'several');
  assert.equal(authCodeIn([node('Stripe', 10), node('12345678', 50)], ''), '12345678');
});

function rig(locked = false, front = AUTH_APPS[0] as string) {
  const saved: Array<Record<string, unknown>> = [];
  const opened: string[] = [];
  const driver = {
    available: async () => true,
    devices: async () => [{ serial: S9, state: 'device' }],
    discover: async () => [],
    state: async () => ({ serial: S9, interactive: true, locked, biometric: false, front: { pkg: front } }),
    open: async (_serial: string | undefined, target: { package?: string }) => { opened.push(target.package!); return 'opened'; },
    uiTree: async () => ({ serial: S9, count: SCREEN.length, text: '', truncated: false, nodes: SCREEN }),
  };
  const tool = phoneTools(driver as never).find((item) => item.name === 'phone.authenticator_code')!;
  const ctx = {
    status: () => undefined, runId: 'run_1', agent: { id: 'agent_1' }, signal: new AbortController().signal,
    services: { secrets: { save: async (entry: Record<string, unknown>) => { saved.push(entry); } }, paths: { data: '' }, devices: { list: () => [] } },
  } as unknown as ToolContext;
  return { tool, ctx, saved, opened };
}

test('phone.authenticator_code stores the code as the handle and never says it', async () => {
  const { tool, ctx, saved, opened } = rig();
  const result = await tool.run({ account: 'Stripe' }, ctx);
  const said = JSON.stringify(result);
  assert.match(said, /secret:\/\/phone-code/);
  assert.doesNotMatch(said, /123 ?456/);
  assert.deepEqual(opened, [AUTH_APPS[0]]);
  assert.equal(saved.length, 1);
  assert.equal(saved[0].value, '123456');
  assert.equal(saved[0].id, 'phone-code');
});

test('a locked phone is neither opened nor read', async () => {
  const { tool, ctx, saved, opened } = rig(true);
  const result = await tool.run({ account: 'Stripe' }, ctx);
  assert.match(JSON.stringify(result), /locked/i);
  assert.deepEqual(opened, []);
  assert.equal(saved.length, 0);
});

test('an app that does not come to the front is skipped for the next one', async () => {
  const { tool, ctx, opened } = rig(false, 'com.azure.authenticator');
  await tool.run({ account: 'Stripe' }, ctx);
  assert.deepEqual(opened, [AUTH_APPS[0], AUTH_APPS[1]]);
});
