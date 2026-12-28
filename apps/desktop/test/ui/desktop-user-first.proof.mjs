// Opt-in real desktop proof; deliberately outside the *.test.mjs window shards.
// Run from apps/desktop after the normal Linux window-test build, in Xvfb with a private
// unlocked Secret Service (see build.yml) and a network namespace with only lo up:
// AUTARK_DESKTOP_USERS_PROOF=1 node --test test/ui/desktop-user-first.proof.mjs
// No WORKFORCE_TEST_DATA: that mode disables the native picker and launching a second company.

import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { _electron as electron } from 'playwright-core';
import { connect } from '../e2e/lib/runtime-client.mjs';
import { runtimeInfo } from './lib/runtime-info.mjs';

const root = path.resolve(import.meta.dirname, '../..');
const electronPath = process.env.ELECTRON_BIN ?? path.join(root, 'node_modules/electron/dist/electron');
const alex = 'Alex Fixture';
const blair = 'Blair Fixture';
const north = 'North Fixture Studio';
const south = 'South Fixture Studio';
const button = (page, name) => page.getByRole('button', { name, exact: true });
const heading = (page, name) => page.getByRole('heading', { name, exact: true });
const card = (page, name) => page.locator('.first-run-card[data-card="' + name + '"]');

async function eventually(description, read, ms = 60_000) {
  const end = Date.now() + ms;
  for (;;) {
    const value = await read();
    if (value) return value;
    assert.ok(Date.now() < end, description);
    await delay(200);
  }
}

// All processes that inherited this run's unique marker, including detached siblings.
// No matching by executable alone, and no touching another session's Electron.
function fixturePids(base) {
  const result = [];
  for (const entry of readdirSync('/proc')) {
    if (!/^\d+$/.test(entry)) continue;
    try {
      const prefix = '/proc/' + entry;
      if (!readFileSync(prefix + '/environ', 'utf8').split('\0').includes('AUTARK_USERS_FIXTURE=' + base)) continue;
      result.push(Number(entry));
    } catch { /* inaccessible or exited */ }
  }
  return result;
}

// Demo mode also turns off startMyId. Let the real account detector find one
// synthetic LM Studio endpoint inside this run's private network namespace.
// No request body is parsed, retained, forwarded or used to produce a reply.
function localModel(req, res) {
  req.resume();
  if (req.method === 'GET' && req.url === '/v1/models') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ object: 'list', data: [{ id: 'fixture-chat', object: 'model' }] }));
  }
  if (req.method === 'POST' && req.url === '/v1/chat/completions') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    const choice = { index: 0, delta: { role: 'assistant', content: 'Fixture ready.' }, finish_reason: 'stop' };
    return res.end('data: ' + JSON.stringify({ choices: [choice] }) + '\n\ndata: [DONE]\n\n');
  }
  res.writeHead(404).end();
}

test('first PC user, selected company owner, restart and switch without mixing', {
  timeout: 420_000,
  skip: process.env.AUTARK_DESKTOP_USERS_PROOF !== '1' && 'explicit Linux desktop proof',
}, async (t) => {
  assert.equal(process.platform, 'linux');
  // /proc/net/dev is scoped to the current netns; unlike getaddrinfo it sees unaddressed interfaces too.
  assert.deepEqual(readFileSync('/proc/net/dev', 'utf8').split('\n').slice(2).filter(Boolean).map(line => line.split(':')[0].trim()), ['lo']);
  assert.ok(os.networkInterfaces().lo?.some(address => address.address === '127.0.0.1'), 'loopback is up');
  assert.ok(process.env.DISPLAY && process.env.DBUS_SESSION_BUS_ADDRESS, 'run under private Xvfb and DBus');

  const server = createServer(localModel);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(1234, '127.0.0.1', resolve);
  });
  t.after(() => { server.close(); server.closeAllConnections(); });

  const base = await mkdtemp(path.join(os.tmpdir(), 'autark-desktop-users-'));
  t.after(async () => {
    for (const pid of fixturePids(base)) {
      try { process.kill(pid, 'SIGKILL'); } catch (error) { if (error.code !== 'ESRCH') throw error; }
    }
    await eventually('isolated Electron processes ended', () => !fixturePids(base).length, 10_000);
    await rm(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  });

  // Pass only the display and session bus from the runner, never provider
  // credentials, test-profile switches, real app paths or a desktop session's home.
  const env = {
    PATH: '/usr/bin:/bin', DISPLAY: process.env.DISPLAY, XAUTHORITY: process.env.XAUTHORITY,
    DBUS_SESSION_BUS_ADDRESS: process.env.DBUS_SESSION_BUS_ADDRESS, XDG_CURRENT_DESKTOP: 'GNOME',
    HOME: path.join(base, 'home'), XDG_CONFIG_HOME: path.join(base, 'config'),
    XDG_CACHE_HOME: path.join(base, 'cache'), XDG_DATA_HOME: path.join(base, 'data'),
    XDG_STATE_HOME: path.join(base, 'state'), XDG_RUNTIME_DIR: path.join(base, 'run'),
    LANG: 'C.UTF-8', AUTARK_NO_COUNT: '1', AUTARK_USERS_FIXTURE: base,
  };
  for (const key of ['HOME', 'XDG_CONFIG_HOME', 'XDG_CACHE_HOME', 'XDG_DATA_HOME', 'XDG_STATE_HOME', 'XDG_RUNTIME_DIR']) {
    await mkdir(env[key], { mode: 0o700 });
  }
  const first = path.join(env.XDG_CONFIG_HOME, 'Autark');
  const companies = first + ' Companies';
  const numbered = async () => (await readdir(companies).catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return [];
  })).filter(name => /^company-\d+$/.test(name));

  const errors = [];
  async function launch(id, starting = false) {
    const args = [...(id ? ['--company=' + id] : []), ...(starting ? ['--start=new'] : [])];
    const app = await electron.launch({
      executablePath: electronPath, args: [root, ...args, '--mute-audio', '--lang=en-US'],
      cwd: root, timeout: 60_000, chromiumSandbox: true, env,
    });
    // Playwright puts driver switches before the app path; the real company launcher uses argv[1].
    const dataDir = await app.evaluate(({ app }, argv) => {
      process.argv.splice(1, process.argv.length - 1, ...argv);
      return app.getPath('userData');
    }, [root, ...args]);
    assert.equal(dataDir, id ? path.join(companies, id) : first);
    // Only the company window loads this document. Do not drive an auxiliary
    // BrowserWindow or time the terms check from a still-blank renderer.
    const main = 'app://app/index.html';
    const page = await eventually('desktop main document loaded', () =>
      app.windows().find(window => window.url().split(/[?#]/)[0] === main), 30_000);
    page.on('pageerror', error => {
      if (errors.length < 3) errors.push(error.stack?.match(/app:\/\/app\/[^\s:?#]+:(\d+:\d+)/)?.[1] ?? 'unlocated');
    });
    page.setDefaultTimeout(30_000);
    return { app, page };
  }

  async function close({ app }) {
    const { pid } = app.process();
    await app.close();
    await eventually('Electron quit', () => !fixturePids(base).includes(pid), 20_000);
  }

  async function checkCompany(dir, user, company, since = 0) {
    const { port, token } = await runtimeInfo(dir, 60_000, since);
    const rpc = await connect(port, token);
    try {
      const { profile, onboarding } = await rpc.call('settings.get');
      assert.equal(profile.name, user);
      assert.equal(profile.company, company);
      assert.equal(onboarding.step, 'done');
    } finally { rpc.close(); }
  }

  async function finishCompany(page, typedCompany) {
    const ai = card(page, 'first-run-ai');
    await ai.getByRole('button', { name: /^(Continue|Continue without AI)$/ }).click({ timeout: 60_000 });
    const about = card(page, 'first-run-about');
    await about.waitFor();
    assert.equal(await about.getByLabel('Your name', { exact: true }).count(), 0, 'does not ask for a user again');
    if (typedCompany) await about.getByLabel('Company name', { exact: true }).fill(typedCompany);
    else assert.equal(await about.getByLabel('Company name', { exact: true }).count(), 0, 'keeps the name from the picker');
    await about.getByRole('radio', { name: /^Trust AI/ }).check();
    await about.getByRole('checkbox', { name: /^Public library/ }).uncheck();
    await button(about, 'Start').click();
    await page.locator('.first-run-view').waitFor({ state: 'hidden' });
    await button(page, 'Profile menu').waitFor();
  }

  t.diagnostic('First launch: terms, user, and no company');
  let one = await launch();
  const home = () => one.page.locator('.home-menu');
  async function assertHome() {
    await home().getByText(alex, { exact: true }).waitFor();
    await home().getByText('No company yet', { exact: true }).waitFor();
    assert.equal(await one.page.locator('.rail').count(), 0, 'a user home is not a company shell');
    assert.deepEqual(await numbered(), [], 'creating a user did not reserve a numbered company');
    assert.equal((await runtimeInfo(first)).home, true, 'the first folder still serves a home');
  }
  try {
    await button(card(one.page, 'terms'), 'Accept and continue').click();
  } catch (error) {
    // Only fixed classifications, never page text, URLs, RPC tokens or log contents.
    const inspect = async () => {
      const ui = await one.page.evaluate(() => {
        const states = ['.shell', '.bare', '.rail', '.repair-card', '.repair-links', '.boot', '[role="alert"]',
          '.first-run-hold', '.home-menu', ...['terms', 'first-run-hold', 'first-run-choice', 'first-run-who',
            'first-run-create', 'first-run-ai'].map(id => '[data-card="' + id + '"]')];
        return states.filter(selector => document.querySelector(selector));
      });
      const keyring = await one.app.evaluate(({ safeStorage }) => safeStorage.getSelectedStorageBackend());
      const info = await runtimeInfo(first, 0).catch(() => null);
      return { ui, keyring, runtime: !!info, home: info?.home === true, windows: one.app.windows().length, errors };
    };
    t.diagnostic('Terms startup: ' + JSON.stringify(await Promise.race([
      inspect().catch(() => 'unavailable'), delay(3000, 'unresponsive', { ref: false }),
    ])));
    throw error;
  }
  await heading(one.page, 'Who uses this device?').waitFor();
  await card(one.page, 'first-run-who').getByRole('button', { name: /^Create a new user/ }).click();
  const create = card(one.page, 'first-run-create');
  await create.getByLabel('Name', { exact: true }).fill(alex);
  await button(create, 'Create user').click();
  await assertHome();
  await close(one);
  one = await launch();
  await assertHome();

  t.diagnostic('First user makes a company; + adds another user without a company');
  await home().getByRole('menuitem', { name: 'New company', exact: true }).click();
  await finishCompany(one.page, north);
  await checkCompany(first, alex, north);
  await button(one.page, 'Profile menu').click();
  const pickerOpened = one.app.waitForEvent('window', { timeout: 30_000 });
  await button(one.page, 'Add a company').click();
  const picker = await pickerOpened;
  picker.setDefaultTimeout(30_000);
  await heading(picker, 'Users on this device').waitFor();
  await button(picker, 'Add another user').click();
  await picker.getByLabel('Name', { exact: true }).fill(blair);
  await button(picker, 'Create user').click();
  await heading(picker, blair).waitFor();
  await picker.getByText('No companies yet', { exact: true }).waitFor();
  assert.equal(await button(picker, north).count(), 0);
  assert.deepEqual(await numbered(), [], 'the + flow did not create an empty company');

  t.diagnostic('Picker → New company → select the other user, then complete setup');
  await button(picker, 'Switch user').click();
  await button(picker, 'New company').click();
  await picker.getByText('Choose the user who will own this company.', { exact: true }).waitFor();
  await button(picker, blair).click();
  await picker.locator('.identity').getByText(blair, { exact: true }).waitFor();
  await picker.getByLabel('Company name', { exact: true }).fill(south);
  await button(picker, 'Create company').click();
  const id = await eventually('the picker reserved a company', async () => (await numbered())[0]);
  const second = path.join(companies, id);
  const started = await runtimeInfo(second);
  // The picker launches a detached Electron. Its main writes run-state before
  // its utility process writes runtime.json. Linux /proc/cmdline need not keep
  // the app path at argv[1]; use the new folder's actual lock holder instead.
  const main = JSON.parse(readFileSync(path.join(second, 'run-state.json'), 'utf8'));
  const firstPid = one.app.process().pid;
  assert.equal(main.state, 'running');
  assert.notEqual(main.pid, firstPid, 'the picker launched a separate Electron');
  assert.notEqual(main.pid, started.pid, 'the runtime is a separate utility process');
  // Check the picker → Electron → runtime tree, then read the launch result
  // from that runtime. Chromium can rewrite argv as well as hide environ.
  const parentOf = pid => {
    assert.ok(Number.isSafeInteger(pid) && pid > 1);
    return Number(/^PPid:\s+(\d+)$/m.exec(readFileSync('/proc/' + pid + '/status', 'utf8'))?.[1]);
  };
  assert.equal(parentOf(main.pid), firstPid, 'second Electron was started by the picker');
  assert.equal(parentOf(started.pid), main.pid, 'second runtime belongs to its Electron');
  const launched = await connect(started.port, started.token);
  try {
    const { profile } = await launched.call('settings.get');
    assert.equal(profile.name, blair, 'new company opened for the selected user');
    assert.equal(profile.company, south, 'picker saved the chosen company');
  } finally { launched.close(); }
  assert.equal(parentOf(main.pid), firstPid, 'still our child');
  process.kill(main.pid, 'SIGTERM');
  await eventually('the first start of the second company ended', () =>
    ![main.pid, started.pid].some(pid => existsSync('/proc/' + pid)), 30_000);
  const restart = Date.now();
  const two = await launch(id, true);
  await finishCompany(two.page);
  await checkCompany(second, blair, south, restart);
  await close(two);

  t.diagnostic('Switch both ways, then reopen only the selected user’s company');
  await button(picker, 'Switch user').click();
  await button(picker, alex).click();
  await heading(picker, alex).waitFor();
  await button(picker, north).waitFor();
  assert.equal(await button(picker, south).count(), 0, 'Alex must not see Blair’s company');
  await button(picker, 'Switch user').click();
  await button(picker, blair).click();
  await heading(picker, blair).waitFor();
  await button(picker, south).waitFor();
  assert.equal(await button(picker, north).count(), 0, 'Blair must not see Alex’s company');
  const since = Date.now();
  await button(picker, south).click();
  await checkCompany(second, blair, south, since);
  await checkCompany(first, alex, north);
  assert.deepEqual(await numbered(), [id], 'reopen did not make another company');
});
