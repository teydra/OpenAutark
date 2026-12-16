// PWA page-side helpers: whether this page holds a device token, service worker registration (never inside a phone app:
// its files are the interface), install prompt, Web Push subscription, this device's copy of the last data and chats
// (device-copy.ts), SW navigation and the socket check on every push ('wf.wake'), and Back layer by layer (back.ts).
// identity-sync P5 (30.11.2026, owner answer 3): no pairing here any more – the `#pair=` link, the 6-digit code and the
// tokenless exchange went with the browser pairing a device served itself; phones join in their apps with a code.
// Inside the iPhone web app (pwa/hosted.ts): the shell's worker instead of /sw.js, and the notices of read chats and calls
// closed while the app is in front (Apple gets no clear pushes).
// Owns: everything the browser/phone build needs beyond the shared UI.
// Never: runs inside the Electron window (desktop has the preload bridge), never logs or
// displays the token; the token is kept only in localStorage 'wf.token' (read by lib/rpc.ts).

import { effect, signal } from '@preact/signals';
import { platform } from '../lib/platform.ts';
import { checkAlive, rpc } from '../lib/rpc.ts';
import { cachedAt, conversations, loaded } from '../lib/store.ts';
import { parseRoute, route } from '../lib/router.ts';
import { keepDeviceCopy } from './device-copy.ts';
import { localPage } from './local-page.ts';
import { watchPersonMark } from './person-access.ts';
import { startBack } from './back.ts';
import { hostedShell } from './hosted.ts';
import { requestBadgeSync } from './badge.ts';
import { inNativeApp } from './native.ts';
import { PACE, againIn } from '../../shared/flow/again.ts';

const TOKEN_KEY = 'wf.token';

export function hasDeviceToken(): boolean {
  try { return Boolean(localStorage.getItem(TOKEN_KEY)); } catch { return false; }
}

// ------------------------------------------------------------------ service worker

let registration: ServiceWorkerRegistration | null = null;

/** Live data is shown – not this device's copy (device-copy.ts), whose unread counts may be old. */
const live = (): boolean => loaded.peek() && cachedAt.peek() === null;

export async function registerServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  // Inside a phone app the app's own files are the interface (owner 27.11.2026): no worker of this page – the app serves
  // a small /sw.js that only removes the one a PC-served page registered before.
  if (platform === 'desktop' || inNativeApp() || !('serviceWorker' in navigator) || !isSecureContext) return null;
  try {
    // Inside the iPhone web app the shell's own worker controls this page (ui/hosted/sw.ts): no /sw.js of the PC here.
    registration = hostedShell() ? await navigator.serviceWorker.ready : await navigator.serviceWorker.register('/sw.js', { scope: '/' });
    navigator.serviceWorker.addEventListener('message', (event: MessageEvent) => {
      const data = event.data as { type?: string; url?: string } | null;
      if (data?.type === 'wf.wake') checkAlive(); // a push arrived: the socket must be live to bring it
      if (data?.type === 'wf.navigate' && data.url) {
        const target = new URL(data.url, location.origin);
        if (target.hash) {
          history.pushState(null, '', target.hash);
          route.value = parseRoute(target.hash);
        }
      }
    });
    const refreshNotices = () => {
      if (live() && document.visibilityState === 'visible') void closeReadNotices();
      else requestBadgeSync(registration);
    };
    navigator.serviceWorker.addEventListener('controllerchange', refreshNotices);
    refreshNotices();
    return registration;
  } catch (error) {
    console.warn('[pwa] service worker registration failed', error);
    return null;
  }
}

// ------------------------------------------------------------------ install prompt

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

/** Set when the browser offers installation (Chromium); iOS uses "Add to Home Screen". */
export const installAvailable = signal(false);
let deferredPrompt: BeforeInstallPromptEvent | null = null;

function watchInstallPrompt(): void {
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferredPrompt = event as BeforeInstallPromptEvent;
    installAvailable.value = true;
  });
  window.addEventListener('appinstalled', () => { deferredPrompt = null; installAvailable.value = false; });
}

export async function promptInstall(): Promise<boolean> {
  if (!deferredPrompt) return false;
  await deferredPrompt.prompt();
  const { outcome } = await deferredPrompt.userChoice;
  deferredPrompt = null;
  installAvailable.value = false;
  return outcome === 'accepted';
}

export function isStandalone(): boolean {
  return matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
}

// ------------------------------------------------------------------ web push

function base64UrlToBytes(value: string): Uint8Array<ArrayBuffer> {
  const padded = (value + '='.repeat((4 - (value.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(padded);
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

/** Notifications of this browser: 'on' only when the PC holds its subscription (DEV5A). */
export type PushStatus = 'on' | 'off' | 'blocked' | 'unsupported' | 'insecure';
export interface PushResult { ok: boolean; message: string }

/** Why this browser cannot get notifications at all (undefined = it can). */
function pushBlocker(): 'unsupported' | 'insecure' | undefined {
  if (!isSecureContext) return 'insecure';
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return 'unsupported';
  return undefined;
}

async function swRegistration(): Promise<ServiceWorkerRegistration | null> {
  return registration ?? (await registerServiceWorker());
}

/** True when `subscription` was made with `key` (a reset PC has a new VAPID key). */
function sameKey(subscription: PushSubscription, key: Uint8Array): boolean {
  const used = subscription.options?.applicationServerKey;
  if (!used) return true; // the browser does not tell: keep it
  const bytes = new Uint8Array(used);
  return bytes.length === key.length && bytes.every((value, index) => value === key[index]);
}

/** This browser's notification state; 'on' is asked from the PC, a granted permission alone is not enough. */
export async function pushStatus(): Promise<PushStatus> {
  const blocker = pushBlocker();
  if (blocker) return blocker;
  if (Notification.permission === 'denied') return 'blocked';
  const reg = await swRegistration();
  const subscription = await reg?.pushManager.getSubscription();
  if (!subscription) return 'off';
  const config = await rpc.call('pwa.pushConfig', { endpoint: subscription.endpoint });
  return config.subscribed ? 'on' : 'off';
}

/** Asks for notification permission and registers this browser for Web Push; says what went wrong. */
export async function enablePush(): Promise<PushResult> {
  const blocker = pushBlocker();
  if (blocker === 'insecure') return { ok: false, message: 'Notifications need HTTPS. Open the app through the HTTPS address.' };
  if (blocker === 'unsupported') {
    const ios = /iPhone|iPad/.test(navigator.userAgent);
    return { ok: false, message: ios ? 'On iPhone, add the app to the Home Screen first, then turn notifications on there.' : 'This browser cannot show notifications.' };
  }
  // First, while the tap still counts as the person's gesture (iOS refuses a request that comes after a round trip).
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') return { ok: false, message: 'Notifications are blocked for this site in the browser settings.' };
  const reg = await swRegistration();
  if (!reg) return { ok: false, message: 'The app could not start its background worker.' };
  try {
    const config = await rpc.call('pwa.pushConfig');
    if (!config.pushReady || !config.vapidPublicKey) return { ok: false, message: config.reason ?? 'The PC cannot send notifications right now.' };
    const key = base64UrlToBytes(config.vapidPublicKey);
    let subscription = await reg.pushManager.getSubscription();
    if (subscription && !sameKey(subscription, key)) {
      await subscription.unsubscribe();
      subscription = null;
    }
    subscription ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
    await rpc.call('pwa.pushSubscribe', { subscription: subscription.toJSON() });
    return { ok: true, message: 'Notifications on' };
  } catch (error) {
    return { ok: false, message: `Could not turn notifications on: ${error instanceof Error ? error.message : String(error)}` };
  }
}

/** Removes this browser's subscription from the PC and from the browser. */
export async function disablePush(): Promise<PushResult> {
  try {
    const subscription = await (await swRegistration())?.pushManager.getSubscription();
    await rpc.call('pwa.pushUnsubscribe', subscription ? { endpoint: subscription.endpoint } : undefined);
    await subscription?.unsubscribe();
    return { ok: true, message: 'Notifications off' };
  } catch (error) {
    return { ok: false, message: `Could not turn notifications off: ${error instanceof Error ? error.message : String(error)}` };
  }
}

/**
 * The iPhone web app: Apple's push service gets no `{clear}` pushes (iOS revokes a subscription that receives pushes
 * without a notice – runtime/pwa/read-clear.ts), so read chats' notices close here when the loaded app comes to the
 * front or its chat list changes. Call notices close too: the app itself shows the call. Returns how many it closed.
 */
export async function closeReadNotices(reg: Pick<ServiceWorkerRegistration, 'getNotifications' | 'active'> | null = registration, chats = conversations.peek()): Promise<number> {
  const read = new Set(chats.filter((chat) => chat.unread === 0).map((chat) => `chat:${chat.id}`));
  let closed = 0;
  for (const notice of (await reg?.getNotifications?.().catch(() => [])) ?? []) {
    if (notice.tag && (read.has(notice.tag) || notice.tag.startsWith('call:'))) { notice.close(); closed++; }
  }
  requestBadgeSync(reg);
  return closed;
}

function watchReadNotices(): void {
  const visible = () => document.visibilityState === 'visible';
  document.addEventListener('visibilitychange', () => { if (visible() && live()) void closeReadNotices(); });
  effect(() => { void conversations.value; void cachedAt.value; if (loaded.value && live() && visible()) void closeReadNotices(); });
}

/**
 * Entry for the browser/phone build. Call (and await) before rpc.start(): registers the service worker and the PWA helpers.
 */
export async function startPwa(): Promise<void> {
  if (platform === 'desktop') return;
  watchInstallPrompt();
  void registerServiceWorker();
  keepDeviceCopy(); // 19.11.2026: the whole app opens without the PC, with its last data – 29.11.2026: and each chat with its newest lines, one module (device-copy.ts)
  keepPhoneStore(); // a phone app: its local store takes what the PC has new
  watchPersonMark(); // F-52: a person's token – a removed person sees their own screen (App.tsx NoAccess)
  startBack(); // B-078: one Back layer by layer (the Android app calls window.autarkBack, the iPhone app an edge swipe)
  watchReadNotices();
}

/** Tries again of a failed phone pull (1, 2, 4, 8 s on PACE.link); after that the next link-up, poke or front pulls. */
const PULL_TRIES = 4;

/**
 * The phone's store (units.ts) pulls at each link-up, when a PC says it has something new and when the app comes to the
 * front; a failed pull tries again a few times (16.12.2026: before, it only warned and the chat could stay behind).
 * It asks the browser to keep the store (16.12.2026): a "best-effort" store may be evicted, and the chats with it.
 */
function keepPhoneStore(): void {
  const units = localPage()?.units;
  if (!units) return;
  void navigator.storage?.persist?.().catch(() => false);
  let tries = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const pull = (): void => {
    clearTimeout(timer);
    void units.pull().then(() => { tries = 0; }, (error: unknown) => {
      console.warn('[units] not up to date yet', error);
      clearTimeout(timer);
      if (++tries <= PULL_TRIES) timer = setTimeout(pull, againIn(tries, PACE.link)); else tries = 0;
    });
  };
  rpc.serve('feed.changed', async () => { pull(); return { ok: true }; });
  rpc.onOpen(pull);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && live()) pull(); });
}
