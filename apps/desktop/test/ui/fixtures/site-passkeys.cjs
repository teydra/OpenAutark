// Owns: the isolated Electron process for site-passkeys-window.test.mjs. Never starts the desktop app or runtime, and
// never makes a request that could open the system's passkey window: the one let through names another site's passkeys,
// which Chromium refuses by itself.
const { app, BrowserWindow, protocol, session } = require('electron');
const assert = require('node:assert/strict');
const path = require('node:path');

protocol.registerSchemesAsPrivileged(['app', 'wf-sandbox'].map((scheme) => ({ scheme, privileges: { standard: true, secure: true } })));
const root = process.env.SITE_PASSKEYS_PROFILE;
assert.ok(root, 'test-owned profile directory');
app.setPath('userData', root);
app.setPath('sessionData', root);
app.commandLine.appendSwitch('disable-background-networking');
const { WorkspaceBrowser, SideDriver } = require('./workspace-under-test.cjs');

const delay = (ms) => new Promise((done) => setTimeout(done, ms));
const ask = `window.ask = () => navigator.credentials.get({ publicKey: { challenge: new Uint8Array(32), rpId: 'another.invalid' } })
  .then(() => 'answered', (error) => error.name + ': ' + error.message);`;
const pages = {
  'https://site.invalid/': `<!doctype html><title>Site</title><script>${ask}
    window.onLoad = ask();
    window.quiet = navigator.credentials.get({ mediation: 'conditional', publicKey: { challenge: new Uint8Array(32), rpId: 'another.invalid' } }).then(() => 'answered', () => 'refused');
    window.framed = new Promise((done) => addEventListener('message', (event) => done(event.data)));
    </script><iframe src="https://frame.invalid/" allow="publickey-credentials-get *"></iframe>`,
  'https://frame.invalid/': `<!doctype html><title>Frame</title><script>${ask} ask().then((said) => parent.postMessage(said, '*'));</script>`,
};

async function main() {
  session.fromPartition('persist:workspace-browser').protocol.handle('https', (request) => {
    const page = pages[request.url];
    return new Response(page ?? '', { status: page ? 200 : 404, headers: { 'content-type': 'text/html' } });
  });
  const win = new BrowserWindow({ show: false, skipTaskbar: true, focusable: false });
  const contents = new Map();
  const driver = new SideDriver({ browser: () => browser });
  const browser = new WorkspaceBrowser(() => win, {
    sitePreload: path.join(__dirname, 'site.cjs'),
    onTab: (id, wc) => { if (wc) contents.set(id, wc); else contents.delete(id); driver.tab(id, wc); },
  });
  try {
    const opened = await driver.call({ action: 'open', agent: { id: 'ag_fixture', name: 'Fixture' }, space: 'global', url: 'https://site.invalid/', newTab: true });
    assert.equal(opened.ok, true, opened.error);
    const page = contents.get(opened.tab);
    const said = (code, click = false) => Promise.race([page.executeJavaScript(code, click), delay(8000).then(() => 'no answer')]);
    const needsClick = 'NotAllowedError: A passkey window opens only after a click on the page.';
    assert.equal(await said('window.onLoad'), needsClick, 'a request while the page loads');
    assert.equal(await said('window.framed'), needsClick, 'a request of a frame from another site');
    assert.equal(await said(`Promise.race([window.quiet, new Promise((done) => setTimeout(done, 500, 'waits'))])`), 'waits', 'a quiet request');
    assert.equal(await said('PublicKeyCredential.isConditionalMediationAvailable()'), false, 'what a site hears about quiet requests');
    assert.match(await said('window.ask()', true), /^SecurityError: /, 'after a click the request reaches Chromium');
    assert.equal(await said('typeof require + typeof process'), 'undefinedundefined', 'the site gets nothing of Node');
  } finally {
    browser.dispose?.();
    win.destroy();
  }
}

app.whenReady().then(main).then(() => app.exit(0), (error) => { console.error(error); app.exit(1); });
