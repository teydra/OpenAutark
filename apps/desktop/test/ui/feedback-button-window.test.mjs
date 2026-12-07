// Owns: the Electron check of B-055 Q4 and the snapshot overlay (feedback 16.11.2026, F11/F13/F15) – the feedback cell in
// the window header: one fixed frame cell right of the workspace cell, before the caption, at the same place in every
// view; a click freezes the window – the overlay shows the shot over the whole window at 1:1 with the slim dock at the
// bottom – moving no neighbour (expectStable); Escape closes, Enter/Space open; the shot is taken before the overlay
// appears (the dock's region in the shot equals a capture without it, while a capture with the overlay differs) and
// includes the side browser's native view; pressing the cell again inside the overlay snapshots the overlay itself and
// keeps the words; an open dialog draws the cell at the same spot and its press opens the overlay above the dialog; the
// "Screenshot" box is checked by default; no categories; the Profile menu has no Feedback item, the command palette
// opens the overlay; the draft survives closing; painting on the frozen screen keeps its marks in the draft (Einfach-Runde 29.11.2026:
// Send goes straight to the real mailbox, so it is not pressed here); light, dark, 640×480 and phone
// width, where the cell sits before Profile. Needs a build without WORKFORCE_FEEDBACK_ORIGIN (the default build).
// Talk (press and hold) is not exercised here: it would open the PC's real microphone
// (test/unit/ui/feedback-press.test.ts covers the press; the dictation is the app's one: tasks/use-dictation.ts).
// Never: publishes anything, opens a browser or touches the person's profile (isolated demo profile).
import { testNetworkEnv } from '../../scripts/test-network-env.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, mkdir, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import { connect } from '../e2e/lib/runtime-client.mjs';
import { expectStable } from './lib/stable.mjs';
import { runtimeInfo } from './lib/runtime-info.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const electronPath = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');

/** In the page: the share (%) of pixels inside `rect` (CSS px of the window) that differ clearly between two images. */
async function regionDiff(page, a, b, rect) {
  return page.evaluate(async ([first, second, box]) => {
    const pixels = async (url) => {
      const image = new Image(); image.src = url; await image.decode();
      const canvas = document.createElement('canvas'); canvas.width = innerWidth; canvas.height = innerHeight;
      const context = canvas.getContext('2d'); context.drawImage(image, 0, 0, innerWidth, innerHeight);
      return context.getImageData(Math.round(box.x), Math.round(box.y), Math.round(box.width), Math.round(box.height)).data;
    };
    const [one, two] = [await pixels(first), await pixels(second)];
    let changed = 0;
    for (let i = 0; i < one.length; i += 4) {
      if (Math.max(Math.abs(one[i] - two[i]), Math.abs(one[i + 1] - two[i + 1]), Math.abs(one[i + 2] - two[i + 2])) > 24) changed += 1;
    }
    return (changed / (one.length / 4)) * 100;
  }, [a, b, rect]);
}

/** In the page: an image's size and the mean RGB inside fractional rectangles. */
async function imageFacts(page, url, regions) {
  return page.evaluate(async ([src, boxes]) => {
    const image = new Image(); image.src = src; await image.decode();
    const canvas = document.createElement('canvas'); canvas.width = image.naturalWidth; canvas.height = image.naturalHeight;
    const context = canvas.getContext('2d'); context.drawImage(image, 0, 0);
    const mean = ([x0, y0, x1, y1]) => {
      const data = context.getImageData(Math.round(x0 * canvas.width), Math.round(y0 * canvas.height),
        Math.max(1, Math.round((x1 - x0) * canvas.width)), Math.max(1, Math.round((y1 - y0) * canvas.height))).data;
      const sum = [0, 0, 0];
      for (let i = 0; i < data.length; i += 4) { sum[0] += data[i]; sum[1] += data[i + 1]; sum[2] += data[i + 2]; }
      return sum.map((value) => Math.round(value / (data.length / 4)));
    };
    return { width: image.naturalWidth, height: image.naturalHeight, means: boxes.map(mean) };
  }, [url, regions]);
}

test('the feedback cell: one place in every view, the frozen window, the shot before the overlay, painted image only', { timeout: 300_000 }, async (t) => {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'workforce-feedback-cell-'));
  const shots = process.env.SCREENSHOTS ? path.resolve(process.env.SCREENSHOTS) : path.join(profile, 'shots');
  await mkdir(shots, { recursive: true });
  const site = createServer((req, res) => { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end('<title>Pink site</title><body style="margin:0;background:#ff00c8"></body>'); });
  await new Promise((resolve) => site.listen(0, '127.0.0.1', resolve));
  const env = testNetworkEnv(profile, { WORKFORCE_FAKE_ENGINE: '1', ELECTRON_ENABLE_LOGGING: '0' });
  delete env.WORKFORCE_FEEDBACK_ORIGIN;
  // the build ships the team's receiver (resources/feedback/receiver.json) since 16.11.2026: point at none, so this run
  // stays "not set up" and never drops a letter into the real mailbox
  env.WORKFORCE_FEEDBACK_RECEIVER = path.join(profile, 'no-receiver.json');
  const app = await electron.launch({ executablePath: electronPath, args: [root], cwd: root, timeout: 60_000, env });
  let rpc;
  t.after(async () => {
    rpc?.close?.(); await app.close().catch(() => undefined);
    site.closeAllConnections(); await new Promise((resolve) => site.close(resolve));
    if (!process.env.SCREENSHOTS) await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => undefined);
  });
  await app.evaluate(({ shell }) => { globalThis.__opened = []; shell.openExternal = async (url) => { globalThis.__opened.push(String(url)); }; });
  const page = await app.firstWindow();
  page.setDefaultTimeout(15_000);
  const errors = []; page.on('pageerror', (error) => errors.push(error.message));
  await page.waitForSelector('.shell', { timeout: 60_000 });
  const size = (width, height) => app.evaluate(({ BrowserWindow }, [w, h]) => {
    const win = BrowserWindow.getAllWindows()[0];
    win.setMinimumSize(320, 320);
    win.setContentSize(w, h);
  }, [width, height]);
  await size(1280, 820);
  const info = await runtimeInfo(profile);
  rpc = await connect(info.port, info.token, 'cli');
  const shot = (name) => page.screenshot({ path: path.join(shots, `${name}.png`) });
  const hash = (value) => page.evaluate((next) => { location.hash = next; }, value);
  const settle = () => page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));

  const cell = page.locator('.frame-feedback-cell');
  const button = cell.getByRole('button', { name: 'Feedback', exact: true });
  const overlay = page.locator('dialog.feedback-overlay[open]');
  const dock = overlay.locator('.feedback-dock');
  const field = dock.getByRole('textbox', { name: 'Your feedback' });
  const frozen = overlay.locator('.feedback-stage img');
  const canvas = overlay.locator('canvas.paint-canvas');
  const slotButton = overlay.locator('.dialog-slot').getByRole('button', { name: 'Feedback', exact: true });
  const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
  const open = async (press) => { await press(); await overlay.waitFor(); await frozen.waitFor(); await canvas.waitFor(); };
  const close = async () => { await page.keyboard.press('Escape'); await overlay.waitFor({ state: 'detached' }); };

  // ---- one fixed frame cell, the same place in every view, right of the workspace cell
  const first = (await rpc.call('chats.list'))[0];
  const places = [];
  for (const where of ['#/tasks', '#/chats', `#/chat/${first.id}`, '#/team', '#/settings']) {
    await hash(where); await page.waitForTimeout(250); await settle();
    await button.waitFor();
    places.push({ where, box: await cell.boundingBox() });
  }
  for (const entry of places) assert.deepEqual(entry.box, places[0].box, `the cell sits at one place (${entry.where})`);
  assert.match(await button.getAttribute('title'), process.platform === 'darwin' ? /^Feedback – ⌘⇧F/ : /^Feedback – Ctrl\+Shift\+F/, 'the shortcut in the tooltip');
  const workspace = await page.locator('.frame-workspace-cell').boundingBox();
  assert.equal(Math.round(workspace.x + workspace.width + 4), Math.round(places[0].box.x), 'right beside the workspace cell, 4 px apart');
  const headerCells = await page.locator('.main-slot .frame-header .frame-header-cells').last().boundingBox();
  assert.ok(!headerCells || headerCells.x + headerCells.width <= workspace.x + 0.5, 'the view\'s own cells end before the frame cells (their room is reserved)');
  const caption = await page.evaluate(() => navigator.windowControlsOverlay?.visible ? navigator.windowControlsOverlay.getTitlebarAreaRect().toJSON() : null);
  if (caption) assert.ok(places[0].box.x + places[0].box.width <= caption.x + caption.width, 'the cell ends before the window\'s caption controls');

  // ---- the Profile menu has no Feedback item any more
  await page.getByRole('button', { name: 'Profile menu', exact: true }).click();
  await page.getByRole('menuitem', { name: /Settings/ }).waitFor();
  assert.equal(await page.getByRole('menuitem', { name: 'Feedback', exact: true }).count(), 0);
  await page.keyboard.press('Escape');

  // ---- a click freezes the window: the shot over the whole window at 1:1, the dock at the bottom; nothing moves
  await hash('#/tasks'); await page.waitForTimeout(250); await settle();
  const neighbours = ['.frame-feedback-cell', '.frame-workspace-cell', '.main-slot .frame-header', '.main-slot .frame-header-title', '.rail', '.sidebar .frame-header'];
  await expectStable(page, neighbours, async () => { await open(() => button.click()); });
  const view = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
  const still = await frozen.boundingBox();
  assert.ok(still.x <= 0.5 && still.y <= 0.5 && Math.abs(still.width - view.width) <= 1 && Math.abs(still.height - view.height) <= 1, `the shot covers the window at 1:1 (${JSON.stringify(still)})`);
  const docked = await dock.boundingBox();
  assert.ok(view.height - (docked.y + docked.height) <= 16 && docked.height <= 140, `a slim dock at the bottom (${JSON.stringify(docked)})`);
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('aria-label')), 'Your feedback', 'the field has the focus');
  assert.equal(await dock.getByRole('checkbox', { name: 'Screenshot' }).isChecked(), true, 'checked by default');
  // 0.3.18 (feedback 16.11.2026 C2CC3D50, "nur Pen und ein Zurück"): everyone paints with the pen only – no Pen/Box choice
  assert.equal(await dock.getByRole('button', { name: /^(Pen|Box)$/ }).count() + await dock.getByRole('group', { name: 'Paint' }).count(), 0, 'no Pen/Box choice');
  assert.equal(await dock.getByRole('button', { name: 'Undo', exact: true }).isDisabled(), true, 'Undo waits for a mark');
  assert.equal(await dock.locator('[role=radiogroup], .chip').count(), 0, 'no categories');
  assert.equal(await dock.getByRole('button', { name: 'Send', exact: true }).count(), 1, 'every device sends its own report: Send');
  assert.equal(await dock.getByRole('button', { name: 'Save', exact: true }).count(), 0, 'there is no Save any more');
  assert.equal(await button.getAttribute('aria-expanded'), 'true');
  await shot('feedback-overlay-light');
  const taken = await frozen.getAttribute('src');
  const withOverlay = await page.evaluate(() => window.workforce.capture.window());
  await expectStable(page, neighbours, close);
  await settle();
  const withoutOverlay = await page.evaluate(() => window.workforce.capture.window());
  const shotDiff = await regionDiff(page, taken, withoutOverlay, docked);
  const dockDiff = await regionDiff(page, withOverlay, withoutOverlay, docked);
  t.diagnostic(`dock region, pixels changed: shot vs no overlay ${shotDiff.toFixed(2)} %, overlay vs no overlay ${dockDiff.toFixed(2)} %`);
  assert.ok(dockDiff > 3, 'the comparison sees the dock');
  assert.ok(shotDiff < 0.5 && shotDiff < dockDiff / 10, 'the screenshot was taken before the overlay appeared');

  // ---- the cell again inside the overlay: a snapshot of the overlay itself, the words stay
  await open(() => button.click());
  await field.fill('The dock itself');
  const firstShot = await frozen.getAttribute('src');
  await slotButton.click();
  await page.waitForFunction((old) => document.querySelector('dialog.feedback-overlay[open] .feedback-stage img')?.getAttribute('src') !== old, firstShot);
  assert.equal(await field.inputValue(), 'The dock itself', 'the words stay');
  assert.ok(await regionDiff(page, await frozen.getAttribute('src'), firstShot, docked) > 3, 'the overlay and its dock are in the new snapshot');
  await field.fill('');
  await close();

  // ---- Escape closes (focus back on the cell), Enter and Space open; the shortcut opens it too
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('aria-label')), 'Feedback');
  await open(() => page.keyboard.press('Enter'));
  await close();
  await open(() => page.keyboard.press('Space'));
  await close();
  await page.keyboard.press(`${mod}+Shift+F`);
  if (await overlay.waitFor({ timeout: 3000 }).then(() => true, () => false)) await close();
  else t.diagnostic('Ctrl+Shift+F not exercised: the synthetic key did not pass main\'s before-input-event');

  // ---- an open dialog draws the cell at its spot; its press opens the overlay above the dialog
  await page.keyboard.press(`${mod}+K`);
  const palette = page.locator('dialog.palette[open]');
  await palette.waitFor();
  const inDialog = palette.locator('.dialog-slot').getByRole('button', { name: 'Feedback', exact: true });
  if (await inDialog.waitFor({ timeout: 3000 }).then(() => true, () => false)) {
    const slotBox = await inDialog.boundingBox();
    const cellBox = await button.boundingBox();
    for (const side of ['x', 'y', 'width', 'height']) assert.ok(Math.abs(slotBox[side] - cellBox[side]) <= 1, `the slot lies on the cell (${side})`);
    await open(() => inDialog.click());
    await shot('feedback-overlay-over-dialog-light');
    await close();
    assert.equal(await palette.count(), 1, 'Escape closed the overlay only; the dialog stays');
  } else {
    t.diagnostic('the palette reaches the cell\'s spot at this size: no slot over it (the dialog keeps its controls)');
  }
  await page.keyboard.press('Escape'); await palette.waitFor({ state: 'detached' });

  // ---- the command palette opens the same overlay; the draft survives closing
  // Ctrl+K toggles the palette's state (shell/Shell.tsx); the <dialog> loses [open] before its close event sets that
  // state back, so the next press waits until the page has rendered the close
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await page.keyboard.press(`${mod}+K`);
  await page.locator('.palette-input').fill('Feedback');
  await page.locator('.palette-row', { hasText: 'Feedback' }).first().click();
  await overlay.waitFor();
  await field.fill('The total is wrong here');
  await close();
  await open(() => button.click());
  assert.equal(await field.inputValue(), 'The total is wrong here', 'the draft survives closing');

  // ---- paint straight on the frozen screen with the pen (the one tool); the draft keeps the marks
  const area = await canvas.boundingBox();
  await page.mouse.move(area.x + area.width * 0.1, area.y + area.height * 0.1); await page.mouse.down();
  await page.mouse.move(area.x + area.width * 0.4, area.y + area.height * 0.3, { steps: 4 }); await page.mouse.up();
  assert.equal(await dock.getByRole('button', { name: 'Undo', exact: true }).isEnabled(), true);
  await shot('feedback-paint-light');
  // Einfach-Runde 29.11.2026: Send writes straight into the team's real mailbox (the page's built-in receiver), so this run never
  // presses it; the flattened image and its black marks are asserted by test/unit/ui/feedback-direct.test.ts. The draft keeps the marks:
  assert.equal(await dock.getByRole('button', { name: 'Send', exact: true }).isEnabled(), true);
  await close();
  await open(() => button.click());
  // every opening freezes the window anew: the new shot takes the old one's place and its marks went with it, the words
  // stay (feedback/popover-state.ts snapshot, feedback 16.11.2026 F11/F15)
  assert.equal(await field.inputValue(), 'The total is wrong here', 'closing keeps the words');
  assert.equal(await dock.getByRole('button', { name: 'Undo', exact: true }).isDisabled(), true, 'a fresh shot, without the old shot\'s marks');
  await close();
  await size(1280, 820); await settle();
  // ---- the side browser's native view is in the shot (composited)
  await page.locator('.frame-workspace-cell button').click();
  const newTab = page.locator('.browser-strip').getByRole('button', { name: 'New tab', exact: true });
  if (await newTab.waitFor({ timeout: 8_000 }).then(() => true, () => false)) {
    // the pane's strip lies in the row only where three titled tabs fit (B-072 strip-in-row): there its "+" ends before the
    // workspace and feedback cells; with the default pane the strip is the pane's first line under the row. Either way the
    // frame's cells keep their place.
    const plus = await newTab.boundingBox();
    const inRow = await page.locator('.app-frame.strip-in-row').count() > 0;
    if (inRow) assert.ok(plus.y + plus.height <= 48 && plus.x + plus.width <= workspace.x, `"+" in the row, before the frame's cells (${JSON.stringify(plus)})`);
    else assert.ok(plus.y >= 48, `the default pane's strip is under the row (${JSON.stringify(plus)})`);
    assert.deepEqual(await cell.boundingBox(), places[0].box, 'the feedback cell stays where it was with the browser open');
    await newTab.click();
    const address = page.locator('.browser-bar').getByRole('textbox', { name: 'Website address' });
    await address.fill(`http://127.0.0.1:${site.address().port}/`);
    await address.press('Enter');
    await page.waitForFunction(() => document.querySelector('.browser-strip-tab.selected .browser-strip-title')?.textContent === 'Pink site', undefined, { timeout: 15_000 });
    await page.waitForTimeout(600); // the native view is placed on its slot
    const slot = await page.locator('.browser-native-slot').boundingBox();
    await open(() => button.click());
    const pane = await frozen.getAttribute('src');
    await shot('feedback-side-browser-frozen-light'); // the frozen pink page in the overlay (the native view hides under it)
    await close();
    const box = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
    const pink = await imageFacts(page, pane, [[(slot.x + slot.width * 0.4) / box.width, (slot.y + slot.height * 0.4) / box.height, (slot.x + slot.width * 0.6) / box.width, (slot.y + slot.height * 0.6) / box.height]]);
    const [r, g, b] = pink.means[0];
    assert.ok(r > 200 && g < 70 && b > 150, `the side browser's page is in the shot (${pink.means[0]})`);
    await shot('feedback-side-browser-light');
  } else {
    t.diagnostic('side browser part skipped: no "New tab" button in this build');
  }
  await page.locator('.frame-workspace-cell button').click();

  // ---- dark, 640×480 and phone width (the cell before Profile, the overlay over the whole window, the dock at its foot)
  await page.emulateMedia({ colorScheme: 'dark' });
  await open(() => button.click());
  await shot('feedback-overlay-dark');
  await close();
  await page.emulateMedia({ colorScheme: 'light' });
  for (const [width, height, name] of [[640, 480, 'feedback-overlay-640x480'], [390, 844, 'feedback-overlay-phone']]) {
    await size(width, height);
    await page.waitForTimeout(500);
    assert.equal(await page.evaluate(() => innerWidth), width);
    const top = page.locator('.mobile-top');
    await top.waitFor();
    const order = await top.locator('.frame-header-cells > .frame-header-cell').evaluateAll((cells) => cells.map((item) => item.getAttribute('data-cell')));
    assert.deepEqual(order.slice(-2), ['feedback', 'profile'], `the cell before Profile (${order})`);
    const phoneButton = top.getByRole('button', { name: 'Feedback', exact: true });
    await expectStable(page, ['.mobile-top [data-cell="feedback"]', '.mobile-top [data-cell="profile"]', '.mobile-top .frame-header-title'], async () => { await open(() => phoneButton.click()); });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true, 'no horizontal page scroll');
    assert.equal(await dock.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), true, 'nothing overflows the dock');
    // feedback 16.11.2026 C2CC3D50: the phone paints with the pen only (Undo stays), the field starts two lines tall,
    // the note is one line, the attachments row needs no sideways scroll
    assert.equal(await dock.getByRole('group', { name: 'Paint' }).count(), 0, 'no Pen/Box choice on a phone');
    assert.equal(await dock.getByRole('button', { name: 'Undo' }).count(), 1, 'Undo stays');
    assert.ok((await dock.locator('.feedback-input textarea').boundingBox()).height >= 60, 'the field starts two lines tall');
    assert.ok((await dock.locator('.feedback-privacy-note').boundingBox()).height <= 18, 'the note is one line');
    assert.equal(await dock.locator('.feedback-dock-row').evaluate((el) => el.scrollWidth <= el.clientWidth + 1), true, 'the attachments row fits');
    const foot = await dock.boundingBox();
    assert.ok(height - (foot.y + foot.height) <= 16, `the dock sits at the foot (${JSON.stringify(foot)})`);
    await shot(name);
    await close();
  }
  assert.deepEqual(await app.evaluate(() => globalThis.__opened), [], 'nothing opens a browser');
  assert.deepEqual(errors, []);
  t.diagnostic(`screenshots: ${shots}`);
});
