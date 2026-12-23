// 22.12.2026 (2.1.112): an agent never hangs on a model without a plan. The real app and runtime (no fake engine) with two
// model servers on this PC: "Plan A" has Claude Opus 5.5, which the company chose, "Plan B" has GPT-6.1 Terra. Plan A goes:
// the next message is answered at once by Terra, the chat says once which and why, the agent's page too; Plan A is back:
// the next message runs on Opus again. What the company excludes never stands in: then the chat says what to do, and the
// answer follows by itself. The same when Plan A is removed. Last, only a key is left that no person entered: no agent runs
// on it until the person clicks "Let agents use it" at it, and paid use stays off.
// Run: npm run build && node --test test/ui/model-stand-in-window.test.mjs   SCREENSHOTS=<dir> keeps the screenshots.

import { testNetworkEnv } from '../../scripts/test-network-env.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import { connect, runEndedAfter, waitModels } from '../e2e/lib/runtime-client.mjs';
import { runtimeInfo } from './lib/runtime-info.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const electronPath = process.env.ELECTRON_BIN ?? path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');
const OPUS = 'plana:claude-opus-5-5';
const TERRA = 'planb:gpt-6.1-terra';

/** A line of the person in what the model reads: the chat it answers into. */
const PERSON_LINE = /^\[(\S+)[^\]\n]*· (?:CEO\b|[^·\]\n]*\(CEO\))[^·\]\n]* · [^\]\n]*#\d+\]/gm;

/** An OpenAI-compatible server without a key that lists `models` and answers the person in their chat. */
async function modelServer(models) {
  const asked = [];
  const server = createServer(async (req, res) => {
    const json = (status, value) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(value)); };
    if (req.url.endsWith('/models')) return json(200, { object: 'list', data: models.map((id) => ({ id, object: 'model' })) });
    if (!req.url.endsWith('/chat/completions')) return json(404, { error: { message: 'not here' } });
    let body = '';
    for await (const chunk of req) body += chunk;
    const { model, messages, stream } = JSON.parse(body);
    asked.push(model);
    const read = messages.map((message) => (typeof message.content === 'string' ? message.content : JSON.stringify(message.content))).join('\n');
    const chat = [...read.matchAll(PERSON_LINE)].at(-1)?.[1];
    const content = chat ? `<chat to="${chat}">Here is the summary you asked for.</chat>` : 'Noted.';
    const usage = { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110 };
    if (!stream) return json(200, { id: 'x', object: 'chat.completion', model, choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }], usage });
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const send = (value) => res.write(`data: ${typeof value === 'string' ? value : JSON.stringify(value)}\n\n`);
    send({ id: 'x', object: 'chat.completion.chunk', model, choices: [{ index: 0, delta: { role: 'assistant', content }, finish_reason: null }] });
    send({ id: 'x', object: 'chat.completion.chunk', model, choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], usage });
    send('[DONE]');
    res.end();
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { url: `http://127.0.0.1:${server.address().port}/v1`, asked, close: () => { server.closeAllConnections(); server.close(); } };
}

test('the chosen model has no plan: another one answers at once, the chat says so once, and the chosen one is back by itself', { timeout: 420_000 }, async (t) => {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'workforce-stand-in-'));
  const home = path.join(profile, 'home'); // no CLI login of the machine takes part
  const shots = process.env.SCREENSHOTS ? path.resolve(process.env.SCREENSHOTS) : path.join(profile, 'shots');
  await mkdir(home, { recursive: true });
  await mkdir(shots, { recursive: true });
  const planA = await modelServer(['claude-opus-5-5']);
  const planB = await modelServer(['gpt-6.1-terra', 'gpt-6-luna']);
  const planC = await modelServer(['claude-sonnet-5']); // behind a key
  const app = await electron.launch({
    executablePath: electronPath, args: [root], cwd: root, timeout: 60_000,
    env: testNetworkEnv(profile, { HOME: home, USERPROFILE: home, ELECTRON_ENABLE_LOGGING: '0' }),
  });
  let rpc;
  t.after(async () => {
    rpc?.close?.();
    await app.close().catch(() => undefined);
    planA.close();
    planB.close();
    planC.close();
    if (!process.env.SCREENSHOTS) await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => undefined);
  });
  const page = await app.firstWindow();
  const info = await runtimeInfo(profile);
  rpc = await connect(info.port, info.token, 'cli');
  const entryA = { name: 'Plan A', protocol: 'openai-chat', url: planA.url };
  await rpc.call('settings.update', {
    onboarding: { completed: true, step: 'done' },
    providers: { plana: entryA, planb: { name: 'Plan B', protocol: 'openai-chat', url: planB.url } },
  });
  await waitModels(rpc, [OPUS, TERRA]);
  await rpc.call('settings.update', { routing: { work: OPUS } });
  const manager = (await rpc.call('agents.list')).find((agent) => agent.template === 'manager');
  const vera = await rpc.call('agents.create', { name: 'Vera', managerId: manager.id, mode: 'general' });
  const chat = await rpc.call('chats.create', { title: 'Report', agentIds: [vera.id] });
  await rpc.call('events.subscribe', { topics: ['chats', 'org', 'system', `runs:${vera.id}`, `chat:${chat.id}`] });
  const turn = (action, timeout) => runEndedAfter(rpc, (run) => run.agentId === vera.id && run.conversationId === chat.id, action, timeout);
  const send = (body) => rpc.call('messages.send', { conversationId: chat.id, body });
  const say = (body) => turn(() => send(body));
  const lines = async (test) => (await rpc.call('messages.list', { conversationId: chat.id, limit: 100 })).filter(test);
  const switches = async () => (await lines((message) => message.meta?.status?.type === 'model_switched')).map((message) => message.body);
  const held = async () => (await lines((message) => message.meta?.status?.details?.noModel !== undefined)).map((message) => message.body);
  const answers = () => lines((message) => message.authorId === vera.id && message.kind !== 'status');
  const until = async (what, read, timeout = 30_000) => {
    const end = Date.now() + timeout;
    for (;;) {
      const value = await read();
      if (value) return value;
      if (Date.now() > end) assert.fail(`${what} did not come in time`);
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  };

  await page.reload();
  await page.waitForSelector('.shell', { timeout: 60_000 });
  const size = (width, height) => app.evaluate(({ BrowserWindow }, [w, h]) => { const [win] = BrowserWindow.getAllWindows(); win.setMinimumSize(320, 480); win.setSize(w, h); }, [width, height]);
  const open = (hash) => page.evaluate((value) => { location.hash = value; }, hash);
  const shot = async (name) => { await page.waitForTimeout(500); await page.screenshot({ path: path.join(shots, `${name}.png`) }); };
  await size(1180, 820);
  await open(`#/chat/${chat.id}`);

  const first = await say('Summarize the report.');
  assert.deepEqual([first.status, first.model], ['done', OPUS], first.error);

  await rpc.call('accounts.update', { id: 'plana', enabled: false }); // the plan is gone, the choice stays
  const started = Date.now();
  const second = await say('And the appendix, please.');
  assert.deepEqual([second.status, second.model], ['done', TERRA], second.error);
  assert.ok(Date.now() - started < 30_000, 'at once');
  assert.deepEqual(await switches(), ['Vera → GPT-6.1 Terra · none – Claude Opus 5.5 cannot run now (Plan A switched off)']);
  assert.equal((await answers()).length, 2);
  await page.getByText('Claude Opus 5.5 cannot run now (Plan A switched off)').first().waitFor({ timeout: 15_000 });
  await shot('1-stand-in-chat');
  const third = await say('One more line on the costs.');
  assert.equal(third.model, TERRA);
  assert.equal((await switches()).length, 1, 'said once, not at every turn');

  await open(`#/team/${vera.id}`);
  await page.locator('.profile-why').waitFor({ timeout: 15_000 });
  assert.equal(await page.locator('.profile-why').innerText(), 'Stand-in: Claude Opus 5.5 cannot run now (Plan A switched off)');
  await shot('2-stand-in-profile');
  await open(`#/chat/${chat.id}`);

  await rpc.call('accounts.update', { id: 'plana', enabled: true });
  await until('Opus as the next model', async () => (await rpc.call('routing.preview', { agentId: vera.id })).modelId === OPUS, 10_000); // the model list follows an account within two seconds
  const back = await say('Thanks. A title too?');
  assert.deepEqual([back.status, back.model], ['done', OPUS], back.error);
  assert.equal((await switches()).at(-1), "Vera → Claude Opus 5.5 · none – the company's model");

  // this company excludes GPT: with Opus gone nothing may answer – the chat says so, once, and lifting it wakes the agent
  await rpc.call('models.setPolicy', { policy: { avoid: ['codex', 'openai', 'gpt'] } });
  await rpc.call('accounts.update', { id: 'plana', enabled: false });
  const calls = planB.asked.length;
  await send('Is it ready?');
  const [note] = await until('the line that nothing can answer', async () => { const list = await held(); return list.length ? list : undefined; });
  assert.match(note, /^Vera cannot answer yet\. Waiting for Claude Opus 5\.5: Plan A switched off.*\. Sign in to or connect another account in Settings → Models\. The answer follows by itself as soon as a model can run\.$/);
  await send('Hello?');
  await page.getByText('Vera cannot answer yet.').first().waitFor({ timeout: 15_000 });
  await page.waitForTimeout(1500);
  assert.equal((await held()).length, 1, 'once, not at every message');
  assert.equal(planB.asked.length, calls, 'the excluded model was never asked');
  await shot('3-nothing-can-run');
  await size(420, 860);
  await shot('4-nothing-can-run-narrow');
  await size(1180, 820);
  const woken = await turn(() => rpc.call('models.setPolicy', { policy: {} }));
  assert.deepEqual([woken.status, woken.model], ['done', TERRA], woken.error);

  await rpc.call('settings.update', { providers: { plana: null } }); // the plan is removed, Opus is still the company's model
  await until('Plan A gone', async () => !(await rpc.call('accounts.list')).some((account) => account.id === 'plana'));
  const removed = await say('And now?');
  assert.deepEqual([removed.status, removed.model], ['done', TERRA], removed.error);
  assert.deepEqual(planB.asked.filter((model) => model !== 'gpt-6.1-terra' && model !== 'gpt-6-luna'), []);
  await shot('5-end');

  // an agent or a script connects a key (this session has the owner's token but is not the person): nothing is billed on it
  await rpc.call('accounts.update', { id: 'planb', enabled: false });
  const key = await rpc.call('accounts.add', { provider: 'compatible', label: 'Work key', baseUrl: planC.url, apiKey: 'test-key-0123456789' });
  await until('the models of the key', async () => (await rpc.call('models.list')).some((model) => model.available && model.accounts.includes(key.id)));
  await send('Can you go on?');
  const asks = await until('the line that names the click', async () => (await held()).find((line) => line.includes('Let agents use it')));
  assert.match(asks, /^Vera cannot answer yet\. .*In Settings → Models, choose "Let agents use it" at the key or connect another account\. The answer follows by itself/);
  assert.equal(planC.asked.length, 0, 'no agent ran on the key');
  await rpc.call('accounts.update', { id: key.id, enabled: false });
  await rpc.call('accounts.update', { id: key.id, enabled: true });
  await page.waitForTimeout(1500);
  assert.equal(planC.asked.length, 0, 'switching it off and on without the person opens nothing');
  await open('#/settings/models');
  const yes = page.getByRole('button', { name: 'Let agents use it' });
  /** The page replaces its rows once after loading: an element found just before may be gone, so it is looked up again. */
  const show = () => until('the button in view', async () => { try { await yes.scrollIntoViewIfNeeded({ timeout: 2000 }); return true; } catch { return false; } });
  await yes.waitFor({ timeout: 15_000 });
  await show();
  await shot('6-key-waits');
  await size(420, 860);
  await show();
  await shot('7-key-waits-narrow');
  await size(1180, 820);
  const paid = await turn(() => yes.click());
  assert.deepEqual([paid.status, paid.model], ['done', `${key.id}:claude-sonnet-5`], paid.error);
  assert.ok(planC.asked.length > 0);
  await yes.waitFor({ state: 'detached', timeout: 15_000 });
  await shot('8-key-in-use');
  assert.equal((await rpc.call('settings.get')).routing.allowPaidFallback, false, 'paid use stayed off');
});
