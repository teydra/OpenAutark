// Owns: the isolated Electron process for a page shown in a narrow pane and watched from a tablet. Never starts the desktop app or runtime.
const { app, BrowserWindow, protocol, session } = require('electron');
protocol.registerSchemesAsPrivileged(['app', 'wf-sandbox'].map((scheme) => ({ scheme, privileges: { standard: true, secure: true } })));
const assert = require('node:assert/strict');
const root = process.env.SIDE_LEND_PROFILE;
assert.ok(root, 'test-owned profile directory');
app.setPath('userData', root);
app.setPath('sessionData', root);
const { WorkspaceBrowser, SideDriver, SideCaster } = require('./lend-under-test.cjs');
const PANE = { x: 0, y: 0, width: 392, height: 500 };
const VIEW = { width: 984, height: 1180 };
const ID = 'web-11111111-1111-4111-8111-111111111111';
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(check, label) {
  for (let i = 0; i < 150; i++) { if (await check()) return; await delay(40); }
  throw Error(label + ' deadline expired');
}

async function main() {
  session.fromPartition('persist:workspace-browser').protocol.handle('https', (request) => new Response(
    `<!doctype html><title>Fixture</title><body style="background:#246">${new URL(request.url).pathname}</body>`, { headers: { 'content-type': 'text/html' } }));
  // On screen for the pane (visible, not minimized), yet out of everybody's sight and without the keyboard.
  const win = new BrowserWindow({ show: false, x: -30000, y: -30000, width: 700, height: 600, skipTaskbar: true, focusable: false });
  win.showInactive();
  const here = { idleMs: 0, focused: false };
  const frames = [];
  let page;
  const driver = new SideDriver({ browser: () => browser });
  const caster = new SideCaster({
    tab: (id) => driver.side(id), release: (id) => browser.sideRelease(id), size: (id, box) => browser.sideSize(id, box),
    here: () => here, lend: (id, on) => browser.sideLend(id, on), send: (update) => { if (update.frame) frames.push(update.frame); },
  });
  const browser = new WorkspaceBrowser(() => win, { onTab: (id, contents) => { if (contents) page = contents; driver.tab(id, contents); }, keep: (id) => caster.watched(id) });
  const width = () => page.executeJavaScript('innerWidth');
  const inPane = () => win.contentView.children.some((view) => view.webContents === page && view.getVisible());
  try {
    browser.command({ action: 'open', id: ID, url: 'https://fixture.invalid/first', space: 'global' });
    browser.command({ action: 'show', id: ID, bounds: PANE });
    await until(async () => !page.isLoading() && page.getURL().endsWith('/first') && (await width()) === PANE.width, 'narrow pane');

    await caster.cast({ tab: ID, on: true, view: VIEW });
    await delay(300);
    assert.equal(await width(), PANE.width, 'somebody is at the PC: the pane keeps its size');
    assert.ok(inPane());

    here.idleMs = 600_000;
    const before = frames.length;
    await caster.cast({ tab: ID, on: true, view: VIEW });
    await until(async () => (await width()) === VIEW.width, 'the watcher\'s width');
    assert.equal(await page.executeJavaScript('innerHeight'), VIEW.height);
    assert.ok(!inPane(), 'lent');
    await page.executeJavaScript('document.body.style.background = "#642"; void 0');
    await until(() => frames.length > before, 'a picture after the move');

    await page.loadURL('https://fixture.invalid/second');
    await delay(200);
    assert.equal(await width(), VIEW.width, 'a new page keeps the watcher\'s size');
    browser.command({ action: 'show', id: ID, bounds: PANE });
    assert.equal(await width(), VIEW.width, 'the pane laid out again changes nothing');

    win.emit('focus');
    await until(async () => (await width()) === PANE.width, 'back at the PC');
    assert.ok(inPane(), 'visible in its pane again');

    await caster.cast({ tab: ID, on: true, view: VIEW });
    await until(async () => (await width()) === VIEW.width, 'lent again');
    await caster.cast({ tab: ID, on: false });
    await until(async () => (await width()) === PANE.width, 'the end of the watch').catch(async (error) => { throw Error(`${error.message}: ${await width()} px wide, in its pane: ${inPane()}`); });
    assert.ok(inPane(), 'visible after the watch');
  } finally {
    caster.stopAll();
    browser.dispose();
    if (!win.isDestroyed()) win.destroy();
  }
}
app.whenReady().then(main).then(() => app.exit(0), (error) => { console.error(error); app.exit(1); });
setTimeout(() => { console.error('Global fixture timeout'); app.exit(1); }, 40000).unref();
