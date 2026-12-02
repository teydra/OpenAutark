// Entry of the iPhone web app (B-078 follow-up; built to apps/website/src/app/shell.js, served at the website's appUrl –
// an origin of its own, since storage and keys belong to the origin): an iPhone without an Apple developer account
// installs it with Share → Add to Home Screen. It does what the Android app does:
// joins the company by a code (identity-sync P5, 30.11.2026, pair.ts: a Company ID or My ID, the same 4 digits on both
// screens, Accept on a device of the company), keeps the phone's non-extractable key, its company (certificate, row,
// company key) (store.ts), holds one encrypted channel to one of the company's PCs that is online through the meeting
// server (connection.ts; a phone paired before re-enrols there), and then shows that device's own UI. identity-sync P8: the
// UI's files come over the link as calls (pc-ui.ts: phone.ui, phone.uiPiece – each checked against the device's list) into the
// worker's cache; index.html must carry the `autark-hosted` marker (else "Update Autark"); main.css and main.js are
// injected into this document and their relative paths are served from the cache (sw.ts). The UI reaches back through
// window.autarkHosted v1 (ui/pwa/hosted.ts): its RPC socket on the link's frames (link.ts), the base path, frame URLs,
// Forget, Wake. Without a channel within 4 s it boots from the worker's copy and shows its own "connecting" state. Every start step
// that fails says so on screen (no endless spinner, one reload at most for the worker); the code screen keeps the
// screen awake and the wait survives a lock; Forget removes this phone on the PC first (phone.forget on the link, ≤ 3 s);
// PCs that stop answering are said in the waiting screen's line
// (19.11.2026, D4: no Forget on that path – it stays in Settings › Devices).
// B-087: a new channel tells the PC UI at once (window.autarkResume → lib/rpc.ts checkAlive), as the Android app's
// 'resume' does, so its socket does not wait out rpc's backoff after the PC came back.
// F29: the device's list of its UI files' SHA-256 comes over the same channel; it is kept for the service worker, which
// hands the page only files with those bytes (ui-hashes.ts). A device without the list gets "Update"; a start without a
// channel boots from the copies only while a list is kept; a file the worker refused is shown.
// Owns: the start order and the autarkHosted object. Never: runs the UI before the marker check and the device's list
// passed once.

import { DEFAULT_RELAY } from '../../shared/model/relay.ts';
import type { AutarkHosted } from '../pwa/hosted.ts';
import { Connection } from './connection.ts';
import { startEdgeBack } from './gesture.ts';
import { fetchUi } from './pc-ui.ts';
import { CANCELLED, pairByCode, Pairing, phoneName } from './pair.ts';
import { Screens } from './screens.ts';
import { HostedStore, idbBackend, keepsKeys, type HostedUi, type Saved } from './store.ts';
import { FRAME_CACHE, keptUiHashes, PC_CACHE } from './ui-hashes.ts';

const BASE = new URL('./', location.href).pathname;
/** The app's folder as a URL: the service worker's scope, where the PC's list is kept. */
const SCOPE = new URL('./', location.href).href;
/** The meeting server the site was built for (<meta name="autark-relay">, apps/website config.mjs), else the default. */
const RELAY = ((value) => (value && /^wss?:\/\/[^\s"'<>]+$/.test(value) ? value : DEFAULT_RELAY))(document.querySelector<HTMLMetaElement>('meta[name="autark-relay"]')?.content);
/** One reload for a service worker that has not taken the page yet; a second start without one says why. */
const RELOADED_KEY = 'hs.reloaded';
/** What the connect screen says after a Forget the PC did not confirm. */
const NOTE_KEY = 'hs.note';
const QUICK_MS = 4_000;
const FORGET_MS = 3_000;
/** F29: the worker refused a file of the PC's UI; its screen stays. */
let fileRefused = false;

const standalone = () => matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
const ios = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
const session = { get: (key: string) => { try { return sessionStorage.getItem(key); } catch { return null; } }, set: (key: string, value: string | null) => { try { if (value === null) sessionStorage.removeItem(key); else sessionStorage.setItem(key, value); } catch { /* blocked */ } } };

async function supported(): Promise<string | undefined> {
  if (!('serviceWorker' in navigator)) return 'This browser runs no service workers here. Open Autark from the Home Screen in Safari.';
  try {
    await crypto.subtle.generateKey({ name: 'Ed25519' }, false, ['sign']);
    await crypto.subtle.generateKey({ name: 'X25519' }, false, ['deriveBits']);
    return undefined;
  } catch {
    return 'Autark needs iOS 17 or newer: older Safari has none of the keys Autark’s encrypted connection uses.';
  }
}

/** The service worker controls this page; else one reload, then an honest error (never a reload loop). */
async function controlled(): Promise<void> {
  const registration = await navigator.serviceWorker.register('sw.js', { scope: './' });
  void registration.update().catch(() => undefined);
  if (!navigator.serviceWorker.controller) {
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, 10_000);
      navigator.serviceWorker.addEventListener('controllerchange', () => { clearTimeout(timer); resolve(); }, { once: true });
    });
  }
  if (navigator.serviceWorker.controller) { session.set(RELOADED_KEY, null); return; }
  if (session.get(RELOADED_KEY) !== '1') {
    session.set(RELOADED_KEY, '1');
    location.reload();
    return new Promise<void>(() => undefined); // the reload takes over
  }
  session.set(RELOADED_KEY, null);
  throw new Error('The app’s service worker did not take over this page. Close Autark completely (swipe it away) and open it again.');
}

type WakeLock = { release(): Promise<void> };
const wakeLock = (): Promise<WakeLock | undefined> => {
  const lock = (navigator as unknown as { wakeLock?: { request(type: 'screen'): Promise<WakeLock> } }).wakeLock;
  return lock ? lock.request('screen').catch(() => undefined) : Promise.resolve(undefined);
};

async function main(screens: Screens): Promise<void> {
  screens.waiting('Starting');
  const reason = await supported();
  if (reason) { screens.unsupported(reason); return; }
  await controlled();
  const backend = idbBackend();
  const store = new HostedStore(backend);
  let saved = await store.load();
  if (!saved && !(await keepsKeys(backend))) {
    screens.unsupported('This browser keeps no keys for web apps here (a private window, or website data blocked in Settings › Safari). Open Autark from the Home Screen in a normal window.');
    return;
  }
  if (!saved && ios() && !standalone()) await new Promise<void>((resolve) => screens.install(resolve));
  if (!saved) saved = await pairScreens(screens, store);
  void navigator.storage?.persist?.().catch(() => false);
  await run(screens, store, saved);
}

/** Enter a code → compare the code → Accept on a device of the company; resolves with what was stored. */
function pairScreens(screens: Screens, store: HostedStore): Promise<Saved> {
  return new Promise((resolve) => {
    const ask = (initial = '', failure = '') => {
      screens.connect((code) => void attempt(code), initial);
      if (failure) screens.status(failure);
    };
    const attempt = async (code: string) => {
      const pairing = new Pairing();
      let lock: WakeLock | undefined;
      let showing = false;
      // The person walks to the other device while the code is up: the screen stays on, and a return from a lock checks the socket.
      const back = () => {
        if (document.visibilityState !== 'visible') return;
        pairing.resume?.();
        if (showing) void wakeLock().then((next) => { lock = next; });
      };
      document.addEventListener('visibilitychange', back);
      screens.waiting('Finding the company');
      screens.status('Reaching the meeting server…');
      try {
        const paired = await pairByCode({
          relay: RELAY, code, name: phoneName(navigator.userAgent, navigator.maxTouchPoints), pairing,
          shown: (asked) => { showing = true; void wakeLock().then((next) => { lock = next; }); screens.code(asked, () => pairing.cancel()); },
        });
        const next: Saved = { key: paired.key, deviceId: paired.deviceId, relay: paired.relay, pcs: paired.pcs, company: paired.company };
        try { await store.save(next); } catch {
          throw new Error('This browser did not keep the phone’s key. The company may now list an unused iPhone: remove it in Settings › Devices on a device of the company.');
        }
        resolve(next);
      } catch (error) {
        ask(code, error instanceof Error && error.message !== CANCELLED ? error.message : '');
      } finally {
        showing = false;
        document.removeEventListener('visibilitychange', back);
        void lock?.release().catch(() => undefined);
      }
    };
    const note = session.get(NOTE_KEY);
    session.set(NOTE_KEY, null);
    ask('', note ?? '');
  });
}

/** phone.forget on the live link: true once the device removed this phone (≤ 3 s). */
async function forgetOnPc(connection: Connection): Promise<boolean> {
  const call = connection.link.call('phone.forget', undefined, { timeoutMs: FORGET_MS }).then((result) => (result as { ok?: unknown } | null)?.ok === true);
  return call.catch(() => false);
}

async function run(screens: Screens, store: HostedStore, saved: Saved): Promise<void> {
  let hiddenAt = 0;
  /** Clears everything here and starts over (the device side is already done, or could not be reached). */
  const clearHere = async (note?: string): Promise<void> => {
    const registration = await navigator.serviceWorker.ready.catch(() => undefined);
    await (await registration?.pushManager?.getSubscription().catch(() => null))?.unsubscribe().catch(() => false);
    connection.stop();
    await store.clear().catch(() => undefined);
    await caches.delete(PC_CACHE).catch(() => false);
    await caches.delete(FRAME_CACHE).catch(() => false);
    if (note) session.set(NOTE_KEY, note);
    location.replace(BASE);
  };
  const forget = async (): Promise<void> => {
    const live = Boolean(connection.channel);
    if (!confirm(live ? 'Forget this phone? It signs out here and on the company’s devices.' : 'Forget this phone? No device of the company is reachable now: remove it there too (Settings › Devices).')) return;
    const done = live ? await forgetOnPc(connection) : false;
    await clearHere(live && !done ? 'Autark did not confirm the Forget: remove this iPhone in Settings › Devices on a device of the company too.' : undefined);
  };
  const connection = new Connection({
    saved,
    status: (text, connected) => { screens.status(text); if (connected) (window as { autarkResume?: () => void }).autarkResume?.(); },
    pcsChanged: (pcs) => void store.savePcs(pcs),
    enrolled: (company, pcs) => void store.saveCompany(company, pcs), // P5: a phone paired before re-enrolled
    // 19.11.2026 (D4): PCs that stop answering are said in the waiting line (connection.ts); Forget is not offered here.
  });
  const hosted: AutarkHosted = {
    v: 1,
    base: BASE,
    socket: () => connection.link.socket(), // P8: the link's frames (link.ts) – no Hello, no token
    frameUrl: (path) => `${BASE}${path.replace(/^\//, '')}`,
    frame: async (key, html, policy) => { // P8: the worker serves the frame from its cache with the sandbox policy (sw.ts)
      const url = new URL(`sandbox/frame/${encodeURIComponent(key)}`, SCOPE).href;
      await (await caches.open(FRAME_CACHE)).put(url, new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': policy, 'cache-control': 'no-store' } }));
      return url;
    },
    forget,
    wake: (key, name) => connection.wake(key, name), // W 19.11.2026: this phone's own wake, also with no PC online
    limit: () => connection.limitUntil, // Konrad #1425: the connection line names the meeting server's daily limit and its end
  };
  window.autarkHosted = hosted;
  startEdgeBack(document);
  navigator.serviceWorker.addEventListener('message', (event: MessageEvent) => {
    const data = event.data as { type?: string; file?: unknown } | null;
    if (data?.type === 'wf.wake') connection.nudge();
    if (data?.type === 'hosted.refused' && typeof data.file === 'string') { fileRefused = true; screens.fileRefused(data.file.slice(0, 160)); }
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') { hiddenAt = Date.now(); return; }
    connection.nudge(hiddenAt ? Date.now() - hiddenAt : 0);
    hiddenAt = 0;
  });
  window.addEventListener('pageshow', () => connection.nudge());
  window.addEventListener('online', () => connection.nudge(Number.MAX_SAFE_INTEGER));
  screens.waiting();
  connection.start();
  const first = await connection.awaitChannel(QUICK_MS);
  // The copies boot only together with the list they are checked against.
  let ui = (await keptUiHashes(caches, SCOPE)) ? await store.ui() : undefined;
  const fresh = first ? await fromPc(connection, store) : undefined;
  if (fresh === 'old') { screens.update(() => void forget()); return; }
  if (fresh) ui = fresh;
  if (!ui) {
    // First start and no channel yet: wait for one (the status line says why), then check the marker and the list.
    const late = await new Promise<HostedUi | 'old'>((resolve) => {
      const tryAgain = async () => {
        const next = await connection.awaitChannel(60_000);
        const got = next ? await fromPc(connection, store) : undefined;
        if (got) resolve(got); else setTimeout(() => void tryAgain(), next ? 1_000 : 0); // a device that answered: not in a tight loop
      };
      void tryAgain();
    });
    if (late === 'old') { screens.update(() => void forget()); return; }
    ui = late;
  }
  mount(screens, ui);
}

/** The device's interface over the link (pc-ui.ts): its entry files (kept), 'old' without the marker or the list, undefined when it did not come. */
async function fromPc(connection: Connection, store: HostedStore): Promise<HostedUi | 'old' | undefined> {
  const entry = await fetchUi(connection.link, caches, SCOPE);
  if (entry && entry !== 'old') await store.saveUi(entry);
  return entry;
}

/**
 * Loads the PC UI into this document; the shell's frame goes once the UI rendered into #app. The two colour-scheme
 * theme-color metas become one without media, so the PC UI's own theme (main.tsx syncThemeColor) drives the bar.
 */
function mount(screens: Screens, ui: HostedUi): void {
  const metas = [...document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')];
  const current = metas.find((meta) => !meta.media || matchMedia(meta.media).matches)?.content ?? '';
  for (const meta of metas) meta.remove();
  document.head.append(Object.assign(document.createElement('meta'), { name: 'theme-color', content: current }));
  const app = document.getElementById('app') ?? document.body.appendChild(Object.assign(document.createElement('div'), { id: 'app' }));
  const style = document.createElement('link');
  style.rel = 'stylesheet';
  style.href = `${BASE}${ui.css}`;
  document.head.append(style);
  const watch = new MutationObserver(() => { if (app.childElementCount) { watch.disconnect(); if (!fileRefused) screens.remove(); } });
  watch.observe(app, { childList: true });
  const script = document.createElement('script');
  script.type = 'module';
  script.src = `${BASE}${ui.js}`;
  script.onerror = () => { if (!fileRefused) screens.status('Autark’s interface did not load. Check that Autark runs on a device of the company, then open this app again.'); };
  document.head.append(script);
}

const screens = new Screens(document.body);
main(screens).catch((error: unknown) => screens.failed(error instanceof Error && error.message ? error.message : 'Something on this iPhone stopped the start.'));
