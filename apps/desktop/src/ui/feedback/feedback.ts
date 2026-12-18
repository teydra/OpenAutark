// A page's feedback: the draft, and every report not yet in Firebase. A report is kept in the page's storage before it
// goes and until Firebase has it; while it waits, its real error shows. The form (FeedbackPanel.tsx) is the one place for
// it and opens over whatever the person is at: no page to go to, no toast.
// Owns: the draft, whether the form is open, the unsent reports and their retry. Never: drawing.

import { effect, signal } from '@preact/signals';
import { IMAGE_MAX, sendFeedback, type FeedbackTarget } from '../../shared/feedback.ts';
import { closeFloating } from '../lib/back-layers.ts';
import { iosStoreTextOnly } from '../lib/store-text-only.ts';
import { Outbox, pageStorage, type KeyValue } from '../lib/outbox.ts';
import { bridge } from '../lib/platform.ts';
import { isMobile, route } from '../lib/store.ts';
import { consumeNative, hasNativePort, onNative, requestNativeShot, sendNative } from '../pwa/native-port.ts';
import { joinSaid } from '../tasks/when-text.ts';
import { listenVolumeKeys } from './volume-keys.ts';

declare const __FEEDBACK_RECEIVER__: FeedbackTarget | null | undefined;
declare const __APP_VERSION__: string | undefined;
declare const __AUTARK_IOS_STORE_BUNDLE__: boolean | undefined;

const RETRY_MS = 60_000;
const DRAFT_KEY = 'feedback-draft';
/** Longest side of a screenshot that goes along. */
const SIDE_MAX = 1600;

const target = (): FeedbackTarget | null => (typeof __FEEDBACK_RECEIVER__ === 'object' && __FEEDBACK_RECEIVER__) || null;
export const canSendFeedback = (): boolean => !iosStoreTextOnly() && target() !== null;
// The App Store build carries no sender: with the flag set at build time esbuild drops sendFeedback and its Firebase host
// (apps/ios/Tools/verify-store-ui.sh fails the upload if one is left).
const send = typeof __AUTARK_IOS_STORE_BUNDLE__ !== 'undefined' && __AUTARK_IOS_STORE_BUNDLE__ ? null : sendFeedback;

/** A report on its way. The field names are those of the outbox before 14.12.2026, so what it still holds goes too. */
export interface Unsent { clientId: string; at: number; text: string; image?: string; images?: string[]; client: string; error?: string }

const valid = (value: unknown): value is Unsent => {
  const entry = value as Partial<Unsent> | null;
  return !!entry && typeof entry.clientId === 'string' && typeof entry.at === 'number' && typeof entry.text === 'string';
};
const newBox = (kv: KeyValue | null) => new Outbox<Unsent>({ prefix: 'feedback:', key: (e) => e.clientId, at: (e) => e.at, valid }, kv);
let box = newBox(pageStorage);

export const unsent = signal<Unsent[]>([]);
export const sending = signal(false);
/** The form shows (FeedbackPanel.tsx). */
export const feedbackOpen = signal(false);
export const draftText = signal(read());
export const draftImage = signal<string | undefined>(undefined);

function read(): string { try { return localStorage.getItem(DRAFT_KEY) ?? ''; } catch { return ''; } }
effect(() => { try { localStorage.setItem(DRAFT_KEY, draftText.value); } catch { /* the draft lives while the page does */ } });

/** Which device a report was written on. */
export function deviceLabel(userAgent = typeof navigator === 'undefined' ? '' : navigator.userAgent): string {
  const android = /AutarkAndroid\/([\w.+-]+)(?:\s*\(([^)]*)\))?/.exec(userAgent);
  if (android) return ['Android app ' + android[1], android[2]].filter(Boolean).join(' · ');
  return `${/Windows|Mac OS X|iPhone|iPad|Android|Linux/.exec(userAgent)?.[0] ?? 'unknown'} ${bridge ? 'app' : 'browser'}`;
}

let round: Promise<void> | null = null;
let again = false;
let timer: ReturnType<typeof setTimeout> | undefined;

/** Sends what waits, oldest first; what does not go keeps its reason and is tried again in a minute and when back online. */
export function flush(run: typeof fetch = fetch): Promise<void> {
  if (round) { again = true; return round; }
  clearTimeout(timer);
  round = (async () => {
    sending.value = true;
    do {
      again = false;
      for (const entry of await box.list()) {
        const to = target();
        if (!to || !send || iosStoreTextOnly()) break;
        const image = entry.image ?? entry.images?.[0];
        try {
          await send(to, {
            id: entry.clientId, at: entry.at, text: entry.text, device: entry.client,
            ...(image && image.length <= IMAGE_MAX ? { image } : {}),
            appVersion: typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev',
          }, run);
          await box.remove(entry.clientId);
        } catch (error) {
          await box.put({ ...entry, error: error instanceof Error ? error.message : String(error) });
        }
        unsent.value = await box.list();
      }
    } while (again);
    unsent.value = await box.list();
  })().finally(() => {
    round = null;
    sending.value = false;
    if (unsent.peek().length) {
      timer = setTimeout(() => { void flush(run); }, RETRY_MS);
      (timer as { unref?: () => void }).unref?.();
    }
  });
  return round;
}

/** Keeps the report, then sends it. True once Firebase has it. */
export async function submitFeedback(text: string, image?: string, run: typeof fetch = fetch): Promise<boolean> {
  const clientId = crypto.randomUUID?.() ?? `fb-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  await box.put({ clientId, at: Date.now(), text, client: deviceLabel(), ...(image ? { image } : {}) });
  unsent.value = await box.list();
  await flush(run);
  return !unsent.peek().some((entry) => entry.clientId === clientId);
}

export async function discardFeedback(clientId: string): Promise<void> {
  await box.remove(clientId);
  unsent.value = await box.list();
}

/** A picture (data or object URL) as a JPEG data URL small enough to go along. */
export async function shrink(source: string): Promise<string> {
  const picture = new Image();
  picture.src = source;
  await picture.decode();
  const canvas = document.createElement('canvas');
  for (let side = SIDE_MAX; ; side = Math.round(side * 0.75)) {
    const scale = Math.min(1, side / Math.max(picture.naturalWidth, picture.naturalHeight, 1));
    canvas.width = Math.max(1, Math.round(picture.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(picture.naturalHeight * scale));
    canvas.getContext('2d')!.drawImage(picture, 0, 0, canvas.width, canvas.height);
    const out = canvas.toDataURL('image/jpeg', 0.82);
    if (out.length <= IMAGE_MAX || side < 400) return out;
  }
}

async function captureWindow(): Promise<string | null> {
  if (bridge) return (await bridge.capture?.window()) || null;
  return hasNativePort() ? requestNativeShot() : null;
}

/** The megaphone, and the phone's volume keys: a screenshot of what is on screen now, an open menu included, then the form without that menu. */
export async function openFeedback(): Promise<void> {
  if (!canSendFeedback()) return;
  if (!feedbackOpen.peek()) {
    try {
      const shot = await captureWindow().finally(closeFloating);
      if (shot) draftImage.value = await shrink(shot);
    } catch { /* the form opens without a screenshot */ }
  } else closeFloating();
  feedbackOpen.value = true;
}

/** The person closes the form; its draft stays. The Android app hears it: a pairing may wait behind the page (MainActivity.feedbackClosed). */
export function closeFeedback(): void {
  if (!feedbackOpen.peek()) return;
  feedbackOpen.value = false;
  sendNative({ t: 'feedback.closed' });
}

/** The form with the picture the app took before the page was up. */
async function openWith(image: unknown): Promise<void> {
  if (typeof image === 'string' && image.startsWith('data:image/')) {
    try { draftImage.value = await shrink(image); } catch { /* the form opens without a screenshot */ }
  }
  feedbackOpen.value = true;
}

/** Once per page: send what an earlier run left, take over the Android app's crash report, listen to its volume keys, and on
 *  the phone – where the form is the whole screen – close it when the person goes elsewhere. */
export function startFeedback(): () => void {
  if (iosStoreTextOnly()) return () => undefined;
  const online = () => { void flush(); };
  window.addEventListener('online', online);
  void flush();
  const stop = onNative('crash', (message) => {
    consumeNative('crash');
    if (typeof message.text !== 'string') return;
    draftText.value = `Autark crashed:\n${message.text.slice(0, 12_000)}`;
    feedbackOpen.value = true;
  });
  const stopOpen = onNative('feedback.open', (message) => { // the keys were pressed where no page was up
    consumeNative('feedback.open');
    if (canSendFeedback()) void openWith(message.image);
  });
  const stopKeys = canSendFeedback() ? listenVolumeKeys(openFeedback, (said) => { draftText.value = joinSaid(draftText.peek(), said); }) : () => undefined;
  let at = route.peek();
  const stopRoute = effect(() => {
    if (route.value === at) return;
    at = route.value;
    if (isMobile.peek()) feedbackOpen.value = false;
  });
  return () => { window.removeEventListener('online', online); stop(); stopOpen(); stopKeys(); stopRoute(); };
}

/** Tests: a fresh page over `kv`. */
export function resetFeedback(kv: KeyValue | null): void {
  clearTimeout(timer);
  box = newBox(kv);
  unsent.value = [];
  draftText.value = '';
  draftImage.value = undefined;
  feedbackOpen.value = false;
}
