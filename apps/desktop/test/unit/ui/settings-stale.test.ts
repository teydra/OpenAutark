// A settings change shows at once, and an older state the PC sends while a newer change of this page is still unanswered
// (the answer or event of the change before) never shows over it – a column divider's arrow keys would step from the old
// width (07.12.2026, found through test/ui/caption-edges-window.test.mjs under load).
// Owns: these assertions. Never: renders or opens a connection.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Settings, SettingsPatch } from '../../../src/shared/model/system.ts';
import { rpc } from '../../../src/ui/lib/rpc.ts';
import { loadAll, receiveSettings, settings, updateSettings } from '../../../src/ui/lib/store.ts';

const state = (workspaceWidth: number): Settings => ({ preferences: { workspaceWidth } }) as unknown as Settings;
const width = (): number | undefined => settings.value?.preferences.workspaceWidth;
const patch = (workspaceWidth: number): SettingsPatch => ({ preferences: { workspaceWidth } });

const calls: { resolve(value: Settings): void; reject(error: Error): void }[] = [];
rpc.call = (() => new Promise<Settings>((resolve, reject) => { calls.push({ resolve, reject }); })) as unknown as typeof rpc.call;

test('an older answer or event never shows over a newer change that is on its way', async () => {
  receiveSettings(state(280));
  const first = updateSettings(patch(312));
  const second = updateSettings(patch(344));
  assert.equal(width(), 344, 'local first');
  receiveSettings(state(312)); // the first change's event
  calls[0]!.resolve(state(312));
  await first;
  assert.equal(width(), 344, 'the first answer does not step back');
  calls[1]!.resolve(state(344));
  await second;
  assert.equal(width(), 344);
  receiveSettings(state(400)); // nothing on its way: the PC's state shows
  assert.equal(width(), 400);
});

test('a refused change reverts, and the PC\'s state shows again afterwards', async () => {
  receiveSettings(state(280));
  const change = updateSettings(patch(312));
  calls.at(-1)!.reject(new Error('refused'));
  await assert.rejects(change, /refused/);
  assert.equal(width(), 280);
  receiveSettings(state(500));
  assert.equal(width(), 500);
});

test('a change that arrives while the page loads is not undone by the older settings the load asked for', async () => {
  const held = settings.value;
  const answers: Record<string, unknown> = { 'ui.state': { drafts: {} }, 'system.info': {} };
  let answerSettings: (value: unknown) => void = () => undefined;
  let asked: () => void = () => undefined;
  const settingsAsked = new Promise<void>((resolve) => { asked = resolve; });
  (rpc as unknown as { call: unknown }).call = (method: string) => {
    if (method !== 'settings.get') return Promise.resolve(answers[method] ?? []);
    asked();
    return new Promise((resolve) => { answerSettings = resolve; });
  };
  const loading = loadAll();
  await settingsAsked;
  receiveSettings(state(620)); // the event comes before the answer read earlier
  answerSettings(state(280));
  await loading;
  assert.deepEqual(settings.value, state(620), 'the newer state stays');

  const again = loadAll();
  await new Promise((resolve) => setImmediate(resolve));
  answerSettings(state(300));
  await again;
  assert.deepEqual(settings.value, state(300), 'without a change meanwhile the load shows the PC\'s state');
  settings.value = held;
});
