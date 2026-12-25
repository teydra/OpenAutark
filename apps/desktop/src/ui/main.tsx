// UI composition root (desktop window and PWA – one bundle).
// Order matters: on desktop the runtime connector is claimed before anything else, then appearance (no flash), the read of the
// ticks this device kept (lib/kept-ticks.ts, needed by the first line drawn), routing/layout, then – in the browser build –
// this device's copy of the last data and chats (pwa/device-copy.ts) and pairing (it must finish before the first WebSocket
// Hello), then the first render (the frame), event wiring, the repair watch, the person's theme.css, desktop bridge glue and
// finally the RPC connection.
// Owns: startup order and the few global effects (theme-color, the theme.css style). Never: view logic, data
// shaping or anything a component could own.

import './styles/index.css';
import { render } from 'preact';
import { effect } from '@preact/signals';
import { applyTheme } from './lib/theme.ts';
import { readTicks } from './lib/kept-ticks.ts';
import { startRouter } from './lib/router.ts';
import { bridge, platform, watchLayout } from './lib/platform.ts';
import { atDevice } from './lib/at-device.ts';
import { rpc } from './lib/rpc.ts';
import { claimConnector } from './lib/runtime-port.ts';
import { wireEvents } from './lib/store-events.ts';
import { followWork } from './lib/follow-work.ts';
import { voiceSessions } from './lib/shell-state.ts';
import { realtimeChat } from './chat/call/realtime-call.ts';
import { startRepairWatch } from './repair/repair-state.ts';
import { rememberLastChat } from './shell/navigation.ts';
import { theme, watchTheme } from './blocks/host.ts';
import { startPwa } from './pwa/install.ts';
import { restoreDeviceCopy } from './pwa/device-copy.ts';
import { watchGonePictures } from './pwa/gone-pictures.ts';
import { startNativePort } from './pwa/native-port.ts';
import { startPhoneTerms } from './pwa/phone-terms.ts';
import { startPhoneShell } from './pwa/phone-companies.ts';
import { startDesktopBridge } from './boot/desktop.ts';
import { followPluginAuthors } from './boot/plugin-authors.ts';
import { startChatOutbox } from './chat/pending-sends.ts';
import { startLineSync } from './tasks/line-sync.ts';
import { App } from './App.tsx';
import { reportAppOpened } from './lib/app-opened.ts';
import { startScreenSettings } from './lib/screen-settings.ts';
import { followTextSizes } from './lib/text-size.ts';
import { isAndroidApp } from './pwa/native.ts';

/** Keeps the browser/OS chrome color (PWA title bar, Android task switcher) on the theme. */
function syncThemeColor(): void {
  const meta = document.querySelector<HTMLMetaElement>('meta[name=theme-color]');
  if (!meta) return;
  effect(() => {
    void theme.value;
    const chrome = getComputedStyle(document.documentElement).getPropertyValue('--chrome').trim();
    if (chrome) meta.content = chrome;
  });
}

/** <data>/theme.css (runtime/root/theme.ts) as the last stylesheet: read on every (re)connect, replaced on each change. */
function applyThemeCss(): void {
  const style = document.createElement('style');
  style.id = 'wf-theme-css';
  document.head.append(style);
  const set = (css: string) => { if (style.textContent !== css) style.textContent = css; };
  rpc.on('theme.updated', (file) => set(file.css));
  rpc.onOpen(() => { void rpc.call('theme.get').then((file) => set(file.css)).catch(() => undefined); });
}

async function boot(): Promise<void> {
  if (platform === 'desktop') {
    // Fails closed: if someone claimed it first, the public connect() rejects for us too.
    try { claimConnector(bridge); } catch (error) { console.error('[ui] runtime connector already claimed', error); }
  }
  applyTheme(); // data-theme / platform attributes on <html>
  watchTheme();
  syncThemeColor();
  void readTicks(); // on every platform, the desktop window too
  startRouter();
  rpc.onOpening(() => { void rpc.call('calls.showsRecording').catch(() => undefined); }); // this page draws the sign of a recorded meeting (meeting/MeetingRecording.tsx); a PC from before that does not know the call
  startNativePort(); startPhoneShell(); // the Android app's port (B-084, before any await: its hello comes at page load)
  watchLayout();
  atDevice(); // from now on it sees a hand on this window: the click that opens the first chat already counts
  startLineSync(); // the unsent task line: kept here, the same on the PC and the phone (before held recordings look for their place)
  if (platform === 'pwa') {
    startPhoneTerms(); // before the copy and before anything else asks the PC: the question never comes after the company
    void restoreDeviceCopy(); // 19.11.2026: the whole app with its last data until the PC answers; 29.11.2026: each chat opens with its newest lines at once – one restore (pwa/device-copy.ts)
    await startPwa(); // #pair=<secret> → device token, service worker, push, the offline copy kept current
  }
  // The first paint is the frame (19.11.2026, D1) – after pairing, since a mounted view may call the PC (rpc.call starts
  // the connection, whose Hello must carry the new token); its effects run after the wiring below.
  const root = document.getElementById('app');
  if (root) render(<App />, root);
  wireEvents(); // event deltas → store signals; loadAll() on every (re)connect
  followPluginAuthors(); // a plugin's lines and tasks show its title and icon of now
  followWork(() => realtimeChat.value !== null || voiceSessions.value.length > 0); // who works: only while somebody sees this page or talks on it
  watchGonePictures(); // a removed or replaced profile picture leaves this device
  startScreenSettings(isAndroidApp()); // an agent reads and changes this screen's own settings
  followTextSizes();
  startRepairWatch(); // desktop: repair.state on every connect – the start notice when this start could not open the company
  applyThemeCss();
  rememberLastChat();
  reportAppOpened(); // an offer may follow, in a quiet moment (runtime/offers/offers.ts)
  startDesktopBridge(); // updates, notification clicks, pre-restart flush, restart readiness
  startChatOutbox(); // lines a reload left on this device show again and go to the PC (chat/pending-sends.ts)
  rpc.start();
}

boot().catch((error: unknown) => console.error('[ui] boot failed', error));
