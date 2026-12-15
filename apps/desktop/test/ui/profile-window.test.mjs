// The same Profile opens from the two 1:1 header targets, from Team, and as a pushed page at phone width.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { _electron as electron } from 'playwright-core';
import { testNetworkEnv } from '../../scripts/test-network-env.mjs';
import { connect } from '../e2e/lib/runtime-client.mjs';
import { runtimeInfo } from './lib/runtime-info.mjs';

const root = path.resolve(import.meta.dirname, '../..');
const executablePath = path.join(root, 'node_modules/electron/dist', process.platform === 'win32' ? 'electron.exe' : 'electron');
const preview = 'I am Felix, tool scout and designer for Autark. I report to Konrad (Head of Software & Product). I compare other tools with Autark and make it simpler to use.';

test('one-to-one Profile: avatar and name, desktop and 412px, Team, and group details unchanged', { timeout: 120_000 }, async (t) => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'autark-profile-'));
  const app = await electron.launch({
    executablePath, args: [root], cwd: root, timeout: 60_000,
    env: testNetworkEnv(home, { WORKFORCE_FAKE_ENGINE: '1', ELECTRON_ENABLE_LOGGING: '0' }),
  });
  let rpc;
  // Close the app before deleting its data on Windows.
  t.after(async () => {
    rpc?.close();
    await app.close();
    await rm(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  });
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.waitForSelector('.shell', { timeout: 60_000 });
  await page.emulateMedia({ colorScheme: 'light' });
  const info = await runtimeInfo(home);
  rpc = await connect(info.port, info.token, 'cli');
  await rpc.call('settings.update', { onboarding: { step: 'done' }, profile: { language: 'en' } });
  const preHire = (await rpc.call('chats.list')).map((chat) => chat.id);
  const manager = await rpc.call('agents.create', { name: 'Konrad', role: 'Head of Software & Product' });
  const felix = await rpc.call('agents.create', { name: 'Felix', role: 'Tool scout & design', managerId: manager.id });
  const instructions = `# My role\n\n${preview} The fourth sentence is shown only when expanded.`;
  const patch = { instructions, modelPolicy: { pin: 'Opus 5.5' } };
  if (process.env.PROFILE_TEST_PORTRAIT) {
    const bytes = await readFile(process.env.PROFILE_TEST_PORTRAIT);
    const picture = await rpc.call('files.upload', { name: 'felix.jpg', mime: 'image/jpeg', dataBase64: bytes.toString('base64') });
    patch.avatar = { kind: 'image', value: picture.id };
  }
  await rpc.call('agents.update', { id: felix.id, patch });
  assert.deepEqual((await rpc.call('chats.list')).map((chat) => chat.id), preHire, 'hire does not write DMs');
  const opened = await rpc.call('chats.direct', { memberId: felix.id });
  const direct = opened.id ?? opened.conversationId;
  assert.ok(direct, 'a seeded 1:1');
  const needle = 'A chat stays open beside its profile on a PC.';
  await rpc.call('messages.send', { conversationId: direct, body: needle, silent: true });
  const group = await rpc.call('chats.create', { title: 'Review group', agentIds: [manager.id, felix.id] });
  const size = async (width, height) => {
    await app.evaluate(({ BrowserWindow }, [w, h]) => {
      const [win] = BrowserWindow.getAllWindows();
      win.setMinimumSize(320, 480);
      win.setContentSize(w, h);
    }, [width, height]);
    await page.waitForFunction(([w, h]) => innerWidth === w && innerHeight === h, [width, height]);
  };
  const go = (hash) => page.evaluate((target) => { location.hash = target; }, hash);
  const avatar = page.locator('.chat-header .chat-head-avatar button');
  const name = page.locator('.chat-header .chat-title-button');
  const panel = page.locator('.chat-profile');
  const content = panel.locator('.profile');
  const assertProfile = async () => {
    await content.getByRole('textbox', { name: 'Name', exact: true }).waitFor();
    assert.equal(await content.getByRole('textbox', { name: 'Name', exact: true }).inputValue(), 'Felix');
    await content.getByText(preview, { exact: true }).waitFor();
    assert.equal(await content.getByText(/fourth sentence/).count(), 0);
    assert.equal(await page.locator('.chat-details').count(), 0);
    assert.equal(await content.getByRole('button', { name: 'Search in this chat' }).count(), 1);
    assert.equal(await content.getByRole('button', { name: 'Open chat' }).count(), 0);
  };
  const shot = async (name) => {
    if (!process.env.PROFILE_SCREENSHOTS) return;
    await mkdir(process.env.PROFILE_SCREENSHOTS, { recursive: true });
    if (patch.avatar) await content.locator('.profile-identity .avatar img').waitFor();
    await page.screenshot({ path: path.join(process.env.PROFILE_SCREENSHOTS, `${name}.png`), animations: 'disabled' });
  };

  await size(1440, 756);
  await go(`#/chat/${direct}`);
  await avatar.click();
  await assertProfile();
  assert.equal((await panel.boundingBox()).width, 360);
  await shot('pc-1-profile-in-chat');
  await content.getByRole('button', { name: 'System prompt' }).click();
  await page.waitForFunction(() => [...document.querySelectorAll('.chat-profile textarea')].some((field) => field.value.includes('fourth sentence')));
  await page.keyboard.press('Escape');
  await panel.waitFor({ state: 'detached' });
  await name.click();
  await assertProfile();
  await name.click();
  await panel.waitFor({ state: 'detached' });

  await size(412, 915);
  await page.locator('.mobile-shell').waitFor();
  await name.click();
  await assertProfile();
  await panel.filter({ visible: true }).waitFor();
  assert.ok(Math.abs((await panel.boundingBox()).width - 412) < 1);
  assert.equal(await page.locator('.chat-panel.sheet, .chat-panel-scrim').count(), 0);
  await shot('phone-1-profile');
  await content.getByRole('button', { name: 'Back' }).click();
  await panel.waitFor({ state: 'detached' });
  await avatar.click();
  await assertProfile();
  await content.getByRole('button', { name: 'Search in this chat' }).click();
  await content.getByRole('searchbox', { name: 'Search in this chat' }).waitFor();
  await content.getByRole('button', { name: 'Back' }).click();
  await assertProfile();
  await content.getByRole('button', { name: 'Search in this chat' }).click();
  await content.getByRole('searchbox', { name: 'Search in this chat' }).fill('stays open');
  await content.locator('.details-hit', { hasText: needle }).click();
  await panel.waitFor({ state: 'detached' });
  await page.locator('.message-scroller').getByText(needle, { exact: true }).waitFor();

  await go(`#/team/${felix.id}`);
  const teamProfile = page.locator('.agent-view .profile');
  await teamProfile.getByText(preview, { exact: true }).waitFor();
  const count = (await rpc.call('chats.list')).length;
  // The profile lists every chat the agent is in (no Message button); a row opens that chat.
  const chatRows = teamProfile.getByRole('region', { name: 'Chats' }).getByRole('button');
  await chatRows.filter({ hasText: 'Review group' }).waitFor();
  await chatRows.filter({ hasNotText: 'Review group' }).click();
  await name.waitFor();
  assert.equal(await page.evaluate(() => location.hash), `#/chat/${direct}`);
  assert.equal((await rpc.call('chats.list')).length, count);

  await go(`#/team/${manager.id}`);
  await page.waitForFunction(() => document.querySelector('.agent-view .profile-name')?.value === 'Konrad');
  await chatRows.filter({ hasText: 'Review group' }).waitFor();
  assert.equal(await teamProfile.getByRole('button', { name: 'Start a direct chat', exact: true }).count(), 0, 'a member with chats lists them, no new 1:1 offered');
  assert.equal((await rpc.call('chats.list')).length, count, 'opening a profile creates no chat');
  await go('#/team/person/human');
  const self = page.locator('.person-view .profile');
  await self.getByRole('textbox', { name: 'Name', exact: true }).waitFor();
  assert.equal(await self.getByRole('switch').count(), 0, 'no dead key switch before Rebuild A supplies it');
  assert.equal(await self.getByRole('button', { name: 'Message', exact: true }).count(), 0, 'no chat with yourself');
  await go(`#/chat/${group.id}`);
  await name.click();
  await page.locator('.chat-panel.sheet .chat-details').waitFor();
  assert.equal(await panel.count(), 0);
  assert.deepEqual(errors, [], 'no renderer errors');
});
