// The same two buttons in the desktop sidebar and phone list: hire and write to the agent,
// then start a separate chat, not another trip to the default 1:1. Temp profile and fake engine.
import { testNetworkEnv } from '../../scripts/test-network-env.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import { connect } from '../e2e/lib/runtime-client.mjs';
import { runtimeInfo } from './lib/runtime-info.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

test('New agent and New chat both open writable chats on desktop and phone', { timeout: 300_000 }, async (t) => {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'workforce-new-buttons-'));
  const out = path.resolve(process.env.SCREENSHOTS ?? path.join(profile, 'shots'));
  await mkdir(out, { recursive: true });
  const app = await electron.launch({
    executablePath: process.env.ELECTRON_BIN ?? path.join(root, 'node_modules/electron/dist', process.platform === 'win32' ? 'electron.exe' : 'electron'),
    args: [root], cwd: root, timeout: 60_000,
    env: testNetworkEnv(profile, { WORKFORCE_FAKE_ENGINE: '1' }),
  });
  let rpc;
  t.after(async () => {
    rpc?.close?.();
    await app.close().catch(() => {});
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
  });
  const page = await app.firstWindow();
  page.setDefaultTimeout(30_000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.waitForSelector('.shell, .mobile-shell', { timeout: 60_000 });
  const info = await runtimeInfo(profile);
  rpc = await connect(info.port, info.token, 'cli');
  await rpc.call('settings.update', { onboarding: { step: 'done' } });
  const size = async (width, height) => {
    await app.evaluate(({ BrowserWindow }, [w, h]) => { const win = BrowserWindow.getAllWindows()[0]; win.setMinimumSize(320, 400); win.setContentSize(w, h); }, [width, height]);
    await page.waitForFunction(([w, h]) => innerWidth === w && innerHeight === h, [width, height]);
    await page.waitForTimeout(400);
  };
  const shot = async (name) => { await page.waitForTimeout(250); await page.screenshot({ path: path.join(out, `${name}.png`) }); };

  const button = (parent, name) => parent.getByRole('button', { name, exact: true });
  const list = page.locator('.chat-list');
  const dialog = (name) => page.getByRole('dialog', { name, exact: true });
  const showList = async () => {
    await page.evaluate(() => { location.hash = '#/chats'; });
    await list.waitFor();
  };
  const pictures = async (label) => {
    for (const colorScheme of ['light', 'dark']) {
      await page.emulateMedia({ colorScheme });
      await shot(`new-buttons-${label}-${colorScheme}`);
    }
  };
  const writeLine = async (body) => {
    await page.waitForURL(/#\/chat\//);
    const id = await page.evaluate(() => decodeURIComponent(location.hash.split('/')[2]));
    const field = page.locator('.composer-input');
    await field.fill(body);
    await button(page.locator('.composer'), 'Send').click();
    await page.locator('article.message').filter({ hasText: body }).first().waitFor();
    await page.waitForFunction(() => document.querySelector('.composer-input')?.value === '');
    return rpc.call('chats.get', { id });
  };

  for (const [width, height, name] of [[1280, 800, 'Briar'], [412, 892, 'Rowan'], [360, 760, 'Emery']]) {
    await size(width, height);
    await showList();
    const hire = button(list, 'New agent');
    const start = button(list, 'New chat');
    for (const action of [hire, start]) {
      await action.waitFor();
      const bounds = await action.boundingBox();
      assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= width && bounds.y >= 0 && bounds.y + bounds.height < height);
      if (width <= 412) {
        assert.ok(bounds.height >= 44, `room to tap at ${width}: ${bounds.height}`);
        const top = (await list.boundingBox()).y;
        assert.ok(bounds.y - top >= 8, `air under the header at ${width}: ${bounds.y - top}`);
      }
    }
    await pictures(`${width}-1-list`);
    if (width === 1280) await hire.press('Enter');
    else await hire.click();
    const form = dialog('New agent');
    await form.getByLabel('Name', { exact: true }).fill(name);
    await form.getByLabel('Role (optional)').fill('Editor');
    await pictures(`${width}-2-agent`);
    await button(form, 'Create agent').click();
    await form.waitFor({ state: 'detached' });
    const direct = await writeLine(`Hello ${name}!`);
    const agent = (await rpc.call('agents.list')).find((one) => one.name === name);
    assert.equal(agent.role, 'Editor');
    assert.equal(direct.settings.direct, true);
    assert.ok(direct.members.some((member) => member.memberId === agent.id));
    await page.locator('article.message').filter({ hasText: 'Echo:' }).first().waitFor(); // the new agent answers
    await pictures(`${width}-3-direct`);

    await showList();
    await start.click();
    const chat = dialog('New chat');
    const submit = button(chat, 'Start chat');
    await submit.waitFor();
    assert.ok(await submit.isDisabled());
    await chat.getByLabel('Chat name (optional)').fill('Book ideas');
    const search = chat.getByRole('searchbox');
    await search.fill(name);
    await search.press('Enter');
    assert.ok(await chat.getByRole('checkbox', { name: new RegExp(name) }).isChecked());
    if (width === 360) {
      // Losing one of two picks must not silently start a smaller chat.
      const rowan = (await rpc.call('agents.list')).find((one) => one.name === 'Rowan');
      await chat.getByRole('checkbox', { name: /Rowan/ }).check();
      await rpc.call('agents.archive', { id: rowan.id });
      await page.getByText('Someone is no longer available. Choose again.', { exact: true }).waitFor();
      assert.ok(await submit.isDisabled());
      assert.equal(await chat.getByRole('checkbox', { checked: true }).count(), 0);
      await chat.getByRole('checkbox', { name: /Emery/ }).check();
      await chat.getByRole('checkbox', { name: /Briar/ }).check();
    }
    await pictures(`${width}-4-chat`);
    await submit.click();
    await chat.waitFor({ state: 'detached' });
    const fresh = await writeLine(`First chapter with ${name}`);
    assert.notEqual(fresh.id, direct.id);
    assert.equal(fresh.title, 'Book ideas');
    assert.equal(fresh.members.length, width === 360 ? 3 : 2);
    assert.ok(fresh.members.some((member) => member.memberId === agent.id));
    await pictures(`${width}-5-topic`);
  }
  assert.deepEqual(errors, []);
});
