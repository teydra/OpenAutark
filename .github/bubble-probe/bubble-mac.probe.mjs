// Throwaway probe (task 1.1.30): the floating bubble on a real Mac with real mouse events. One PROBE line per question.
import { testNetworkEnv } from '../../scripts/test-network-env.mjs';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtemp, mkdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { _electron as electron } from 'playwright-core';
import { connect } from '../e2e/lib/runtime-client.mjs';
import { runtimeInfo } from './lib/runtime-info.mjs';

const TOOLS = process.env.PROBE_TOOLS, SHOTS = process.env.SHOTS;
await mkdir(SHOTS, { recursive: true });
const root = process.cwd();
const electronPath = path.join(root, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron');
const mouse = (...args) => execFileSync(path.join(TOOLS, 'mouse'), args.map(String), { encoding: 'utf8' }).trim();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (q, v) => console.log(`PROBE ${q}: ${typeof v === 'string' ? v : JSON.stringify(v)}`);
const step = async (name, fn) => { try { await fn(); } catch (e) { say(`${name} ERROR`, String(e?.message ?? e).split('\n')[0]); } };
const shot = (name) => { try { execFileSync('screencapture', ['-x', path.join(SHOTS, `${name}.png`)], { timeout: 15_000 }); } catch (e) { say('shot failed', String(e.message).split('\n')[0]); } };
say('input', mouse('trusted'));

const profile = await mkdtemp(path.join(os.tmpdir(), 'autark-bubble-'));
const app = await electron.launch({
  executablePath: electronPath, args: [root], cwd: root, timeout: 90_000,
  env: testNetworkEnv(profile, { WORKFORCE_FAKE_ENGINE: '1', WORKFORCE_TEST_BUBBLE: '1' }),
});
const main = await app.firstWindow();
await main.waitForSelector('.shell', { timeout: 90_000 });
const info = await runtimeInfo(profile);
const rpc = await connect(info.port, info.token, 'cli');
await step('onboarding', () => rpc.call('settings.update', { onboarding: { step: 'done' } }));
await main.locator('.sidebar .chat-rows').waitFor({ timeout: 30_000 }).catch(() => say('sidebar', 'not there'));
let bubble;
for (let i = 0; i < 200 && !bubble; i++) { bubble = app.windows().find((w) => w.url().startsWith('wf-file://float')); await sleep(200); }
if (!bubble) { say('bubble', 'no window'); shot('00-no-bubble'); process.exit(1); }

const mainWin = await app.browserWindow(main), dotWin = await app.browserWindow(bubble);
const HOME = { x: 40, y: 60, width: 1000, height: 640 };
await mainWin.evaluate((w, b) => { w.setBounds(b); w.show(); w.focus(); }, HOME);
await dotWin.evaluate((w) => w.setContentProtection(false)); // for the pictures only
const pid = app.process().pid;
const act = (action) => bubble.evaluate((a) => fetch('wf-file://float/act', { method: 'POST', body: JSON.stringify(a) }).then((r) => r.status), action);
const dot = () => dotWin.evaluate((w) => ({ b: w.getBounds(), visible: w.isVisible(), focused: w.isFocused() }));
const mainAt = () => mainWin.evaluate((w) => w.getBounds());
const icon = async () => {
  const r = await main.locator('.desktop-bubble-handle').boundingBox();
  const c = await mainWin.evaluate((w) => w.getContentBounds());
  return { x: Math.round(c.x + r.x + r.width / 2), y: Math.round(c.y + r.y + r.height / 2) };
};
const iconState = () => main.evaluate(() => {
  const e = document.querySelector('.desktop-bubble-handle');
  return e && { cls: e.className, hover: e.matches(':hover'), opacity: getComputedStyle(e).opacity, title: e.title };
});
const dotLook = () => bubble.evaluate(() => ({ hover: document.getElementById('dot').matches(':hover'), x: getComputedStyle(document.getElementById('hide')).opacity }));
const mid = (d) => ({ x: Math.round(d.b.x + d.b.width / 2), y: Math.round(d.b.y + d.b.height / 2) });
const onScreen = () => JSON.parse(mouse('list')).filter((w) => w.pid === pid).map((w) => `${w.layer}:${w.bounds.X},${w.bounds.Y},${w.bounds.Width}x${w.bounds.Height}`);
await sleep(1500);
const front = async () => { await app.evaluate(({ app: a }) => a.focus({ steal: true })); await mainWin.evaluate((w) => w.focus()); await sleep(700); return mainWin.evaluate((w) => w.isFocused()); };
say('start', { pid, dot: await dot(), main: await mainAt(), icon: await icon(), state: await iconState(), front: mouse('front'), onScreen: onScreen() });
shot('01-start');

await step('icon drag, window inactive', async () => {
  const p = await icon(), before = await mainAt(), focused = await mainWin.evaluate((w) => w.isFocused());
  mouse('drag', p.x, p.y, p.x + 620, p.y + 400); await sleep(700); const after = await mainAt();
  say('icon drag, window inactive', { focused, dotAfter: mid(await dot()), wanted: { x: p.x + 620, y: p.y + 400 }, windowMoved: after.x !== before.x || after.y !== before.y, focusedAfter: await mainWin.evaluate((w) => w.isFocused()) });
  await mainWin.evaluate((w, b) => w.setBounds(b), HOME); await sleep(300);
});
await step('icon hover', async () => {
  say('window in front', await front()); const p = await icon(); mouse('move', p.x, p.y); await sleep(500);
  say('icon hover', await iconState()); shot('02-icon-hover');
});
await step('icon drag', async () => {
  const p = await icon(), before = await mainAt(), d0 = await dot();
  mouse('drag', p.x, p.y, p.x + 560, p.y + 330); await sleep(700);
  const after = await mainAt();
  say('icon drag', { pointer: { x: p.x + 560, y: p.y + 330 }, dotBefore: mid(d0), dotAfter: mid(await dot()), windowMoved: after.x !== before.x || after.y !== before.y });
  shot('03-icon-drag');
  await mainWin.evaluate((w, b) => w.setBounds(b), HOME); await sleep(300);
});
await step('icon click while out', async () => {
  const p = await icon(); mouse('click', p.x, p.y); await sleep(500);
  say('icon click while out', { dot: await dot(), state: await iconState(), pulse: await bubble.evaluate(() => document.getElementById('dot').className) });
});
await step('put away on the icon', async () => {
  const d = mid(await dot()), p = await icon(); mouse('drag', d.x, d.y, p.x, p.y); await sleep(900);
  say('put away on the icon', { dot: await dot(), state: await iconState() }); shot('03b-put-away');
  mouse('drag', p.x, p.y, p.x + 600, p.y + 360); await sleep(900);
  say('pulled out of the icon', { pointer: { x: p.x + 600, y: p.y + 360 }, dot: await dot(), at: mid(await dot()), state: await iconState(), main: await mainAt() }); shot('03c-pulled');
});
await step('dock', async () => say('dock icon', await app.evaluate(({ app: a }) => ({ visible: a.dock.isVisible(), active: a.isActive?.() }))));
await step('dot x, app in front', async () => {
  const p = mid(await dot()); mouse('move', p.x, p.y); await sleep(600);
  say('dot hover, app in front', await dotLook());
});
await step('dot tap, Autark in front', async () => {
  const active = await front(), p = mid(await dot()); mouse('click', p.x, p.y); await sleep(1500);
  say('dot tap, Autark in front', { active, panel: await bubble.evaluate(() => document.getElementById('panel').offsetWidth > 0), dot: await dot(), field: await bubble.evaluate(() => document.activeElement?.id) });
  mouse('type', 4, 34); await sleep(500); // h i
  say('typed with Autark in front', { text: await bubble.evaluate(() => document.getElementById('text')?.value ?? null), front: mouse('front') });
  shot('03d-tap-autark-front'); mouse('type', 53); await sleep(600); // Esc
  await act({ act: 'close' }); await sleep(500);
});
await step('icon click while hidden', async () => {
  say('hide', await act({ act: 'hide' })); await sleep(500);
  say('hidden', { dot: await dot(), state: await iconState() });
  const p = await icon(); mouse('click', p.x, p.y); await sleep(700);
  say('icon click while hidden', { dot: await dot(), state: await iconState() });
  if (!(await dot()).visible) {
    await main.evaluate(() => document.querySelector('.desktop-bubble-handle').click()); await sleep(600);
    say('shown by a script click', await dot());
  }
  if (!(await dot()).visible) { await dotWin.evaluate((w) => w.showInactive()); say('shown by force', await dot()); }
});

const other = spawn(electronPath, [path.join(TOOLS, 'other.cjs')], { stdio: ['ignore', 'inherit', 'inherit'] });
await sleep(5000);
const elsewhere = async () => { other.kill('SIGUSR2'); await sleep(900); return { front: mouse('front'), other: other.pid, autarkFocused: await mainWin.evaluate((w) => w.isFocused()) }; };
await step('dot hover, other app in front', async () => {
  const front = await elsewhere(), p = mid(await dot()); mouse('move', p.x, p.y); await sleep(600);
  say('dot hover, other app in front', { front, ...(await dotLook()) });
});
await step('dot drag, other app in front', async () => {
  const front = await elsewhere(), p = mid(await dot()); mouse('drag', p.x, p.y, p.x + 60, p.y + 90); await sleep(800);
  say('dot drag, other app in front', { front, from: p, to: mid(await dot()), wanted: { x: p.x + 60, y: p.y + 90 }, frontAfter: mouse('front') });
});
await step('dot tap, other app in front', async () => {
  const front = await elsewhere(), p = mid(await dot()); mouse('click', p.x, p.y); await sleep(1500);
  say('dot tap, other app in front', { front, panel: await bubble.evaluate(() => document.getElementById('panel').offsetWidth > 0), dot: await dot(), frontAfter: mouse('front'), field: await bubble.evaluate(() => document.activeElement?.id) });
  mouse('type', 4, 34); await sleep(500); // h i
  say('typed into the panel', { text: await bubble.evaluate(() => document.getElementById('text')?.value ?? null), front: mouse('front') });
  shot('04-tap'); mouse('type', 53); await sleep(600); // Esc
  say('Esc', { panel: await bubble.evaluate(() => document.getElementById('panel').offsetWidth > 0), front: mouse('front') }); await act({ act: 'close' }); await sleep(500);
});
await step('app hidden', async () => {
  await app.evaluate(({ app: a }) => a.focus({ steal: true })); await sleep(600);
  await app.evaluate(({ app: a }) => a.hide()); await sleep(1200);
  say('app hidden (Cmd+H)', { dot: await dot(), onScreen: onScreen() });
  await dotWin.evaluate((w) => w.showInactive()); await sleep(800);
  say('showInactive after Cmd+H', { dot: await dot(), onScreen: onScreen() });
  await app.evaluate(({ app: a }) => a.show()); await sleep(800); say('app shown again', { onScreen: onScreen() });
});
await step('main minimised', async () => {
  await mainWin.evaluate((w) => w.minimize()); await sleep(1500); say('main minimised', { dot: await dot(), onScreen: onScreen() });
  await mainWin.evaluate((w) => w.restore()); await sleep(1000);
});
await step('full screen', async () => {
  const full = spawn(electronPath, [path.join(TOOLS, 'other.cjs'), 'full'], { stdio: ['ignore', 'inherit', 'inherit'] });
  await sleep(9000);
  const seen = onScreen();
  say('other app full screen', { front: mouse('front'), full: full.pid, dot: await dot(), onScreen: seen }); shot('05-fullscreen');
  const p = mid(await dot()); mouse('drag', p.x, p.y, p.x - 60, p.y + 60); await sleep(700);
  say('dot drag over full screen', { from: p, to: mid(await dot()), onScreen: onScreen() });
  shot('06-fullscreen-dragged');
  const q = mid(await dot()); mouse('click', q.x, q.y); await sleep(1500); mouse('type', 4, 34); await sleep(500);
  say('typed over full screen', { text: await bubble.evaluate(() => document.getElementById('text')?.value ?? null), front: mouse('front'), onScreen: onScreen() }); shot('07-fullscreen-panel');
  full.kill('SIGKILL');
});
other.kill('SIGKILL'); rpc.close?.();
await Promise.race([app.close().catch(() => undefined), sleep(15_000)]);
process.exit(0);
