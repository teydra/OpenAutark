// The quick way into feedback on the phone (feedback/shortcut.ts, 27.12.2026): the megaphone in the top row opens the
// form, which says that the Android app takes volume up and down together; after "Got it" the megaphone leaves the row
// and "Send feedback" stands at the bottom of Settings. A browser without those keys keeps the megaphone. The real
// phone frame, settings list and form with their real styles. SCREENSHOTS=<folder> keeps the pictures.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { build } from 'esbuild';
import { chromium } from 'playwright';

const root = path.resolve(import.meta.dirname, '../..');
const shots = process.env.SCREENSHOTS ? path.resolve(process.env.SCREENSHOTS) : '';

/** What the frame draws besides its top row and the settings list, as stand-ins. */
const FRAME = {
  './views.ts': `import { h } from 'preact';
    import { SettingsNav } from './src/ui/settings/SettingsNav.tsx';
    export const phoneView = (at) => (at.view === 'settings'
      ? { key: 'settings', pushed: false, title: 'Settings', back: 'chats', body: h(SettingsNav, {}) }
      : { key: at.view, pushed: false, title: 'Chats', body: h('p', {}, at.view) });`,
  './Rail.tsx': `export const destinations = new Proxy({}, { get: () => ({ icon: 'chat-circle', views: [], open() {} }) }); export const navBadge = () => 0;`,
  './StatusLine.tsx': 'export const StatusLine = () => null;',
  './UpdateButton.tsx': 'export const UpdateButton = () => null;',
  '../workspace/attention.ts': 'export const workspaceAttention = { value: false };',
  '../workspace/phone-swipe.ts': 'export const chatSwipe = () => undefined; export const watchChatSwipe = () => undefined;',
  '../workspace/phone-tabs.ts': 'export const phonePane = () => false;',
  '../workspace/WorkspacePane.tsx': 'export const WorkspacePane = () => null;',
  '../onboarding/TermsCard.tsx': 'export const TermsCard = () => null; export const termsAsked = { value: false };',
  '../calls/calls-list-store.ts': 'export const watchCalls = () => undefined;',
  '../calls/CallPill.tsx': 'export const CallPillRow = () => null;',
  '../plugins/BarIcon.tsx': 'export const TabDashboards = () => null;',
  '../chat/message-tools.ts': 'export const canReply = () => false; export const reply = () => false;',
};
const frame = {
  name: 'frame',
  setup(esbuild) {
    esbuild.onResolve({ filter: /^\.\.?\// }, ({ path: at, importer }) => (/MobileShell\w*\.tsx$/.test(importer) && FRAME[at] ? { path: at, namespace: 'frame' } : undefined));
    esbuild.onLoad({ filter: /.*/, namespace: 'frame' }, ({ path: at }) => ({ contents: FRAME[at], loader: 'js', resolveDir: root }));
  },
};

const ANDROID = 'Mozilla/5.0 AutarkAndroid/0.0.0-test';

test('the phone: the feedback icon teaches the two volume keys, then stands in Settings', { timeout: 300_000 }, async (t) => {
  const bundle = (options) => build({
    bundle: true, write: false, jsx: 'automatic', jsxImportSource: 'preact', loader: { '.svg': 'text', '.woff2': 'dataurl' },
    define: { __APP_VERSION__: '"0.0.0-test"', __FEEDBACK_RECEIVER__: '{"project":"test","apiKey":"test"}' }, ...options,
  });
  const { outputFiles: [script] } = await bundle({
    plugins: [frame],
    stdin: { resolveDir: root, contents: `
      import { h, render } from 'preact';
      import { MobileShell } from './src/ui/shell/MobileShell.tsx';
      import { FeedbackPanel } from './src/ui/feedback/FeedbackPanel.tsx';
      import { isMobile } from './src/ui/lib/platform.ts';
      import { navigate } from './src/ui/lib/router.ts';
      import { rpc } from './src/ui/lib/rpc.ts';
      import { session } from './src/ui/lib/session.ts';
      import { settings } from './src/ui/lib/store.ts';
      rpc.call = async () => ({ ok: true });
      rpc.on = () => () => {};
      window.show = () => {
        session.value = { kind: 'device', secure: true, device: 'ph-1', allowedMethods: ['settings.update'] };
        settings.value = { profile: { name: 'Test Person', company: 'Harbor Lab' } };
        isMobile.value = true;
        rpc.status.value = 'open';
        navigate({ view: 'chats' });
        window.go = (view) => navigate({ view });
        render(h('div', {}, h(MobileShell, {}), h(FeedbackPanel, {})), document.getElementById('root'));
      };
    ` },
  });
  const { outputFiles: [style] } = await bundle({ entryPoints: [path.join(root, 'src/ui/styles/index.css')], outdir: 'out' });
  const browser = await chromium.launch({ executablePath: process.env.AUTARK_TEST_CHROMIUM });
  t.after(() => browser.close());
  if (shots) await mkdir(shots, { recursive: true });

  const start = async (userAgent = ANDROID) => {
    const context = await browser.newContext({ viewport: { width: 360, height: 740 }, deviceScaleFactor: 2, hasTouch: true, userAgent });
    const page = await context.newPage();
    await page.route('**/*', (route) => {
      const icon = /\/icons\/([\w-]+\.svg)$/.exec(route.request().url())?.[1];
      return route.fulfill(icon ? { contentType: 'image/svg+xml', path: path.join(root, 'assets/icons', icon) }
        : { contentType: 'text/html', body: '<!doctype html><meta name="viewport" content="width=device-width"><body><div id="root"></div></body>' });
    });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const load = async () => {
      await page.addStyleTag({ content: style.text });
      await page.addScriptTag({ content: script.text });
      await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; window.show(); });
      await page.locator('.mobile-top').waitFor();
    };
    await page.goto('http://127.0.0.1/');
    await load();
    const shoot = async (name) => {
      if (!shots) return;
      await page.waitForTimeout(250);
      await page.screenshot({ path: path.join(shots, `${name}.png`) });
    };
    const reload = async () => { await page.reload(); await load(); };
    const megaphone = page.locator('.mobile-top').getByRole('button', { name: 'Feedback', exact: true });
    const form = page.getByRole('dialog', { name: 'Feedback' });
    const row = page.getByRole('navigation', { name: 'Settings pages' }).getByRole('button', { name: 'Send feedback' });
    const settingsList = async () => {
      await page.evaluate(() => window.go('settings'));
      await page.getByRole('navigation', { name: 'Settings pages' }).waitFor();
    };
    return { page, errors, shoot, reload, megaphone, form, row, settingsList };
  };

  // The pictures come before the checks of what is new, so a run on the code before still draws them.
  await t.test('the Android app: the form says the keys until "Got it", then the icon is in Settings and stays there', async () => {
    const { page, errors, shoot, reload, megaphone, form, row, settingsList } = await start();
    await megaphone.waitFor();
    await shoot('feedback-top-row');
    await settingsList();
    await shoot('feedback-settings-list-first');
    assert.equal(await row.count(), 0, 'not in Settings while the top row has it');
    await page.evaluate(() => window.go('chats'));
    await megaphone.tap();
    await form.waitFor();
    await shoot('feedback-form');
    await form.getByText('Quicker: press volume up and volume down together.').waitFor({ timeout: 5000 });
    await form.getByRole('button', { name: 'Got it' }).tap();
    assert.equal(await form.locator('.feedback-keys').count(), 0, 'said once');
    await form.getByRole('button', { name: 'Close', exact: true }).tap();
    await form.waitFor({ state: 'detached' });
    assert.equal(await megaphone.count(), 0, 'it takes no room any more');
    assert.equal(await page.locator('.mobile-top [data-cell=feedback]').count(), 0, 'not even an empty one');
    await shoot('feedback-top-row-after');
    await settingsList();
    await row.waitFor();
    await shoot('feedback-settings-list');
    await row.tap();
    await form.waitFor();
    assert.equal(await form.locator('.feedback-keys').count(), 0);
    await reload();
    assert.equal(await megaphone.count(), 0, 'kept on this phone');
    await settingsList();
    await row.waitFor();
    assert.deepEqual(errors, []);
  });

  await t.test('a browser has no such keys: the icon stays and the form teaches nothing', async () => {
    const { page, errors, megaphone, form, row, settingsList } = await start('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)');
    await megaphone.tap();
    await form.waitFor();
    assert.equal(await form.locator('.feedback-keys').count(), 0);
    await form.getByRole('button', { name: 'Close', exact: true }).tap();
    await form.waitFor({ state: 'detached' });
    await settingsList();
    assert.equal(await row.count(), 0);
    await page.evaluate(() => window.go('chats'));
    await megaphone.waitFor();
    assert.deepEqual(errors, []);
  });
});
