// Owns: the isolated Electron process for site-passkeys-window.test.mjs. Never starts the desktop app or runtime, and
// never makes a request that could open the system's passkey window: one let through names another site's passkeys, which
// Chromium refuses by itself, and the sign-in runs only once Chromium's virtual authenticator is shown to answer the page.
const { app, BrowserWindow, protocol, session } = require('electron');
const assert = require('node:assert/strict');
const { createHash, createPublicKey, verify } = require('node:crypto');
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
// A site's own passkey code: it fetches its challenge first, as real sites do, and gives back what its server would check.
const signIn = `const hex = (bytes) => [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  const challenge = async () => { await new Promise((done) => setTimeout(done, 300)); return crypto.getRandomValues(new Uint8Array(32)); };
  const orWhy = (work) => (...given) => work(...given).catch((error) => ({ error: error.name + ': ' + error.message }));
  window.register = orWhy(async (id, name) => {
    const made = await navigator.credentials.create({ signal: AbortSignal.timeout(5000), publicKey: { challenge: await challenge(), rp: { id: 'site.invalid', name: 'Site' },
      user: { id: new Uint8Array([id]), name, displayName: name }, pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' } } });
    (window.passkeys ??= {})[made.id] = made.rawId;
    return { id: made.id, key: hex(made.response.getPublicKey()) };
  });
  // With an id the site names that passkey; without one the person's passkey device says whose they are.
  window.signIn = orWhy(async (id) => {
    const asked = await challenge();
    const got = await navigator.credentials.get({ signal: AbortSignal.timeout(5000), publicKey: { challenge: asked, rpId: 'site.invalid', userVerification: 'required',
      ...(id ? { allowCredentials: [{ type: 'public-key', id: window.passkeys[id] }] } : {}),
    } });
    const { authenticatorData, clientDataJSON, signature } = got.response;
    return { id: got.id, asked: hex(asked), data: hex(authenticatorData), client: hex(clientDataJSON), signature: hex(signature) };
  });`;
const pages = {
  'https://site.invalid/': `<!doctype html><title>Site</title><script>${ask} ${signIn}
    window.onLoad = ask();
    window.quiet = navigator.credentials.get({ mediation: 'conditional', publicKey: { challenge: new Uint8Array(32), rpId: 'another.invalid' } }).then(() => 'answered', () => 'refused');
    window.framed = new Promise((done) => addEventListener('message', (event) => done(event.data)));
    </script><iframe src="https://frame.invalid/" allow="publickey-credentials-get *"></iframe>`,
  'https://frame.invalid/': `<!doctype html><title>Frame</title><script>${ask} ask().then((said) => parent.postMessage(said, '*'));</script>`,
};

/** The account box (main/workspace-passkeys.ts) once its page is there. It stays out of sight: this may run on someone's PC. */
const boxes = [];
async function accountBox() {
  for (let tries = 0; tries < 100; tries++, await delay(50)) {
    const box = boxes.at(-1);
    if (box && !box.isDestroyed() && !box.webContents.isLoading() && box.webContents.getURL().startsWith('data:')) return box;
  }
  throw new Error('no account box came');
}

/** Whole passkey sign-ins through the preload: made after a click, used after a click, and the signature holds as on a server. */
async function signsIn(page, said) {
  if (!page.debugger.isAttached()) page.debugger.attach();
  const cdp = (method, params) => page.debugger.sendCommand(method, params);
  await cdp('WebAuthn.enable', { enableUI: false });
  const options = { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, automaticPresenceSimulation: true };
  const device = 'PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()';
  // The page's answer follows the virtual authenticator, so its requests go there and to no window of the system.
  const { authenticatorId: plain } = await cdp('WebAuthn.addVirtualAuthenticator', { options: { ...options, hasUserVerification: false } });
  assert.equal(await said(device), false, 'the virtual authenticator answers: one that cannot verify a person');
  await cdp('WebAuthn.removeVirtualAuthenticator', { authenticatorId: plain });
  await cdp('WebAuthn.addVirtualAuthenticator', { options: { ...options, hasUserVerification: true, isUserVerified: true } });
  assert.equal(await said(device), true, 'the virtual authenticator answers: one that can');

  const make = async (id, name) => {
    const made = await said(`window.register(${id}, '${name}')`, true);
    assert.ok(made?.key, `a passkey is made after a click: ${JSON.stringify(made)}`);
    return made;
  };
  const ann = await make(1, 'ann@site.invalid');
  holds(await said(`window.signIn('${ann.id}')`, true), ann, 'the site names the passkey');
  holds(await said('window.signIn()', true), ann, 'the site names none, the device has one');
  assert.equal(boxes.length, 0, 'one account is no question');

  const ben = await make(2, 'ben@site.invalid');
  const pick = async (button) => {
    const answer = said('window.signIn()', true);
    const box = await accountBox();
    const buttons = await box.webContents.executeJavaScript("[...document.querySelectorAll('button')].map((one) => one.textContent)");
    assert.deepEqual([...buttons].sort(), ['Cancel', 'ann@site.invalid', 'ben@site.invalid'], 'the box names both accounts');
    assert.match(await box.webContents.executeJavaScript('document.body.innerText'), /site\.invalid/, 'and the site');
    void box.webContents.executeJavaScript(`document.querySelectorAll('button')[${buttons.indexOf(button)}].click()`).catch(() => {}); // the box goes with the click
    return answer;
  };
  holds(await pick('ann@site.invalid'), ann, 'the person picks the first account');
  holds(await pick('ben@site.invalid'), ben, 'the person picks the second account');
  assert.match((await pick('Cancel'))?.error ?? '', /^NotAllowedError: /, 'Cancel signs nobody in');
}

/** The answer comes from that passkey and signs the page's own challenge. */
function holds(got, made, when) {
  assert.equal(got?.id, made.id, `${when}: ${JSON.stringify(got)}`);
  const bytes = (text) => Buffer.from(text, 'hex');
  const client = JSON.parse(bytes(got.client).toString());
  assert.deepEqual([client.type, client.origin, client.challenge], ['webauthn.get', 'https://site.invalid', bytes(got.asked).toString('base64url')], 'what was signed');
  const signed = Buffer.concat([bytes(got.data), createHash('sha256').update(bytes(got.client)).digest()]);
  assert.ok(verify('sha256', signed, createPublicKey({ key: bytes(made.key), format: 'der', type: 'spki' }), bytes(got.signature)), `${when}: the signature holds`);
}

async function main() {
  session.fromPartition('persist:workspace-browser').protocol.handle('https', (request) => {
    const page = pages[request.url];
    return new Response(page ?? '', { status: page ? 200 : 404, headers: { 'content-type': 'text/html' } });
  });
  const win = new BrowserWindow({ show: false, skipTaskbar: true, focusable: false });
  app.on('browser-window-created', (_event, window) => { window.show = () => {}; boxes.push(window); });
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
    await signsIn(page, said);
    assert.equal(await said('typeof require + typeof process'), 'undefinedundefined', 'the site gets nothing of Node');
  } finally {
    browser.dispose?.();
    win.destroy();
  }
}

app.whenReady().then(main).then(() => app.exit(0), (error) => { console.error(error); app.exit(1); });
