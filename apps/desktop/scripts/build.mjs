// Builds the app into ./app with esbuild (one bundle per process).
//   node scripts/build.mjs            all targets
//   node scripts/build.mjs --only ui  one target (main, preload, runtime, cli, wf, meet, sleeper, relay, pluginhost, ui)
//   node scripts/build.mjs --dev      inline sourcemaps, no minify
//   node scripts/build.mjs --release  require the Google Desktop OAuth build inputs, read the published text feed's serial
// Output layout (loaded by Electron and electron-builder):
//   app/main.cjs  app/preload.cjs  app/local-users.cjs  app/meeting.cjs  app/site.cjs  app/runtime.mjs  app/runtime-cli.mjs  app/wf.mjs  app/meet.mjs  app/sleeper.mjs  app/relay.mjs  app/plugin-host.mjs  app/ui/**

import { build } from './esbuild-api.mjs'; // native esbuild, or esbuild-wasm where Windows blocks esbuild.exe
import { cp, mkdir, rm, writeFile, readFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { swPrecacheDefines } from './sw-precache.mjs';
import { addLicences } from './bundle-licences.mjs';
import { pdfFiles } from './pdf-files.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'app');
const args = process.argv.slice(2);
const dev = args.includes('--dev');
const only = args.includes('--only') ? args[args.indexOf('--only') + 1] : null;
const iosStore = args.includes('--ios-store');
if (iosStore && only !== 'ui') throw new Error('--ios-store requires --only ui');
const pkg = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
// Feedback: the maker's Firebase project (resources/feedback/receiver.json, public by design) compiled into the page, so
// every device sends straight to it; null when the file is missing or incomplete.
function feedbackReceiver() {
  try {
    const value = JSON.parse(readFileSync(path.join(root, 'resources/feedback/receiver.json'), 'utf8'));
    return typeof value.project === 'string' && typeof value.apiKey === 'string' ? { project: value.project, apiKey: value.apiKey } : null;
  } catch { return null; }
}

const common = {
  bundle: true,
  sourcemap: dev ? 'inline' : false,
  minify: !dev,
  legalComments: 'linked',
  logLevel: 'warning',
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
    __AUTARK_IOS_STORE_BUNDLE__: JSON.stringify(iosStore),
    __FEEDBACK_RECEIVER__: JSON.stringify(iosStore ? null : feedbackReceiver()),
  },
};

// Node bundles keep heavyweight or file-based deps external (installed as production deps).
const nodeExternal = ['electron', 'electron-updater', 'playwright-core', 'pdfjs-dist', '@thednp/dommatrix'];
const esmBanner = { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" };

// The public Google desktop client values belong only in the two local runtimes, not in UI bundles
// or the tracked source snapshot. Missing either value leaves the built-in Google client unavailable.
const googleClientId = process.env.AUTARK_GOOGLE_CLIENT_ID?.trim();
const googleClientSecret = process.env.AUTARK_GOOGLE_CLIENT_SECRET?.trim();
if (args.includes('--release') && (!googleClientId || !googleClientSecret)) {
  throw new Error('Release build requires AUTARK_GOOGLE_CLIENT_ID and AUTARK_GOOGLE_CLIENT_SECRET.');
}
// The newest signed text feed there is: this app refuses an older one (src/runtime/texts/feed-keys.ts FEED_FLOOR).
const feedFloor = args.includes('--release') ? (await import('./texts-feed.mjs')).floor() : 0;
const calendarRuntime = {
  ...common, define: {
    ...common.define,
    __TEXTS_FEED_FLOOR__: JSON.stringify(feedFloor),
    __AUTARK_GOOGLE_OAUTH__: JSON.stringify(googleClientId && googleClientSecret
      ? { clientId: googleClientId, clientSecret: googleClientSecret }
      : null),
  },
};

const targets = {
  // loader.css beside it: the floating button's page is no part of the UI's stylesheet and shows the same loader (main/float-bar-page.ts).
  // hey_autark.bin: the phone's wake net, which the PC's "Hey Autark" hears with too (main/float-hey.ts).
  main: async () => {
    await build({ ...common, entryPoints: ['src/main/index.ts'], outfile: 'app/main.cjs', platform: 'node', format: 'cjs', target: 'node24', external: nodeExternal });
    await cp(path.join(root, 'src/ui/styles/loader.css'), path.join(out, 'loader.css'));
    await cp(path.join(root, '../android/app/src/main/res/raw/hey_autark.bin'), path.join(out, 'hey_autark.bin'));
  },
  // __LOADER_CSS__: the user picker's page loads nothing, so the loader's movement is built into it (preload/local-users-page.ts).
  // preload: the app window's; meeting: an agent's hidden meeting window (main/meeting-window.ts); site: the person's website tabs (main/workspace-browser.ts)
  preload: () => build({ ...common, define: { ...common.define, __LOADER_CSS__: JSON.stringify(readFileSync(path.join(root, 'src/ui/styles/loader.css'), 'utf8')) }, entryPoints: {
    preload: 'src/preload/index.ts', 'local-users': 'src/preload/local-users.ts',
    meeting: 'src/preload/meeting.ts', site: 'src/preload/site.ts',
  }, outdir: 'app', outExtension: { '.js': '.cjs' }, platform: 'node', format: 'cjs', target: 'node24', external: ['electron'] }),
  runtime: () => build({ ...calendarRuntime, entryPoints: ['src/runtime/entry-electron.ts'], outfile: 'app/runtime.mjs', platform: 'node', format: 'esm', target: 'node24', external: nodeExternal, banner: esmBanner }),
  // node22: the headless runtime also runs on a plain Node 22.16+ (cloud PCs, scripts/runtime-tarball.mjs), not only
  // Electron's – with the DisposableStack that Node 22 lacks (scripts/runtime-node22-shim.mjs).
  // Passed on alone as well (Linux PCs, the phone's own Linux), so the licences of what is inside go beside it (bundle-licences.mjs).
  cli: async () => {
    const built = await build({ ...calendarRuntime, entryPoints: ['src/runtime/cli.ts'], outfile: 'app/runtime-cli.mjs', platform: 'node', format: 'esm', target: 'node22', external: nodeExternal, metafile: true,
      banner: { js: `${esmBanner.js}\n${readFileSync(path.join(root, 'scripts/runtime-node22-shim.mjs'), 'utf8')}` } });
    await addLicences(built.metafile, 'app/runtime-cli.mjs', root);
  },
  // C7: the wf terminal client – self-contained (node: builtins and the global WebSocket only). node22: it runs beside the headless runtime too.
  wf: () => build({ ...common, entryPoints: ['src/runtime/wf-cli/wf.ts'], outfile: 'app/wf.mjs', platform: 'node', format: 'esm', target: 'node22' }),
  // The meeting server (services/remote-relay) in one file, so a PC with a public address runs it from the app
  // (`node app/meet.mjs` or the app's Node); its `ws` comes from this package when the service has no install.
  meet: () => build({
    ...common, entryPoints: [path.join(root, '..', '..', 'services', 'remote-relay', 'src', 'main.ts')], outfile: 'app/meet.mjs',
    platform: 'node', format: 'esm', target: 'node24', banner: esmBanner, nodePaths: [path.join(root, 'node_modules')],
  }),
  // 19.11.2026: the wake helper – Autark.exe run as Node (ELECTRON_RUN_AS_NODE) while the app is closed (main/sleeper.ts).
  sleeper: () => build({ ...common, entryPoints: ['src/runtime/devices/sleeper-main.ts'], outfile: 'app/sleeper.mjs', platform: 'node', format: 'esm', target: 'node24', banner: esmBanner }),
  // 22.12.2026: the meeting relay – a process of its own while a meeting runs through this PC (runtime/calls/relay).
  relay: () => build({ ...common, entryPoints: ['src/runtime/calls/relay/relay-main.ts'], outfile: 'app/relay.mjs', platform: 'node', format: 'esm', target: 'node24', banner: esmBanner }),
  // 25.12.2026: the program a plugin's own code runs in, one process for each plugin that has code (runtime/plugins/host).
  pluginhost: () => build({ ...common, entryPoints: ['src/runtime/plugins/host/host-main.ts'], outfile: 'app/plugin-host.mjs', platform: 'node', format: 'esm', target: 'node24', banner: esmBanner }),
  ui: async () => {
    const uiOutput = iosStore ? 'app/ios-store-ui' : 'app/ui';
    // Store assets must not pick up a regular build's stale receiver-bearing chunks.
    if (iosStore) await rm(uiOutput, { recursive: true, force: true });
    const output = (file) => path.join(uiOutput, file);
    const app = await build({
      ...common,
      entryPoints: { main: 'src/ui/main.tsx' },
      outdir: uiOutput,
      platform: 'browser',
      format: 'esm',
      target: 'chrome140',
      splitting: true,
      chunkNames: 'chunks/[name]-[hash]',
      jsx: 'automatic',
      jsxImportSource: 'preact',
      loader: { '.svg': 'text', '.woff2': 'file' },
      metafile: true, // for the service worker's precache list
    });
    // DEV5A: sw.js precaches main.css and the chunks main.js imports statically, under a cache
    // named by their content (scripts/sw-precache.mjs); paths are relative to root (the cwd here).
    const precache = await swPrecacheDefines({ metafile: app.metafile, outdir: uiOutput });
    await build({ ...common, define: { ...common.define, ...precache }, entryPoints: ['src/ui/pwa/sw.ts'], outfile: output('sw.js'), platform: 'browser', format: 'iife', target: 'chrome140' });
    await build({ ...common, entryPoints: ['src/ui/sandbox/wf.ts'], outfile: output('sandbox/wf.js'), platform: 'browser', format: 'iife', target: 'chrome140' });
    // D13: the microphone tap's AudioWorklet module (lib/microphone.ts addModule('pcm-worklet.js'), next to index.html)
    await build({ ...common, entryPoints: ['src/ui/lib/pcm-worklet.ts'], outfile: output('pcm-worklet.js'), platform: 'browser', format: 'esm', target: 'chrome140' });
    // 3.1.59: what an older phone's WebView lacks, before main.js in index.html
    await build({ ...common, entryPoints: ['src/ui/lib/older-webview.ts'], outfile: output('older-webview.js'), platform: 'browser', format: 'esm', target: 'chrome85' });
    await cp('src/ui/index.html', output('index.html'));
    await cp('src/ui/pwa/manifest.webmanifest', output('manifest.webmanifest'));
    await cp('assets/icons', output('icons'), { recursive: true });
    await cp('assets/badge.png', output('badge.png')); // the notices' status-bar badge (ui/pwa/sw.ts)
    await cp('assets/icon.png', output('icon.png'));
    await cp('assets/icon-maskable.png', output('icon-maskable.png'));
    await pdfFiles(path.join(root, 'node_modules'), output('pdf')); // 24.12.2026: what the PDF view reads (workspace/file-view/pdf)
  },
  // 17.11.2026: the page of main's hidden video preview window (main/media-preview.ts reads it as wf-file://media-preview/page.js), with mediabunny inside.
  mediapreview: () => build({ ...common, entryPoints: ['src/ui/preview/page.ts'], outfile: 'app/media-preview-page.js', platform: 'browser', format: 'iife', target: 'chrome140' }),
  // 19.12.2026: the page that carries a call's sound into an outside meeting (main/bridge-window.ts reads it as wf-file://meeting-bridge/page.js).
  meetingbridge: () => build({ ...common, entryPoints: ['src/ui/meeting/bridge-page.ts'], outfile: 'app/meeting-bridge-page.js', platform: 'browser', format: 'iife', target: 'chrome140' }),
  // 22.12.2026: the page that sends what an agent shows in a call (main/picture-window.ts reads it as wf-file://call-picture/page.js).
  callpicture: () => build({ ...common, entryPoints: ['src/ui/meeting/picture-page.ts'], outfile: 'app/call-picture-page.js', platform: 'browser', format: 'iife', target: 'chrome140' }),
  // 25.12.2026: the page a plugin's dashboard is drawn in for plugins.look (main/plugin-look.ts gives it as page.js), with the app's own frame.
  // Diagrams belong to the mini-tools in a chat, whose code comes with that frame: a dashboard's frame never loads them.
  pluginlook: () => build({ ...common, entryPoints: ['src/ui/plugins/look-page.tsx'], outfile: 'app/plugin-look-page.js', platform: 'browser', format: 'iife', target: 'chrome140', external: ['mermaid'], jsx: 'automatic', jsxImportSource: 'preact', loader: { '.svg': 'text' } }),
};

const names = only ? only.split(',') : Object.keys(targets);
for (const name of names) {
  if (!Object.hasOwn(targets, name)) throw new Error(`Unknown build target: ${name}`);
}
process.chdir(root);
if (!only) await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });
const started = Date.now();
for (const name of names) await targets[name]();
await writeFile(path.join(out, 'build.json'), JSON.stringify({ version: pkg.version, builtAt: new Date().toISOString(), dev }, null, 2));
console.log(`built ${names.join(', ')} in ${Date.now() - started} ms`);
