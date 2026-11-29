// Host capabilities the feedback panel uses: window screenshot (desktop preload, capture.window() → PNG data URL); without a
// bridge (phone, browser) an image the person picks (file input: a screenshot from the gallery or a new camera photo), scaled to
// PICK_MAX_SIDE and re-encoded through a canvas, so photo metadata such as the location never leaves the device.
// The window shot includes the side browser (main/capture.ts composites it). Feedback 16.11.2026: the Android app (0.3.15+)
// takes the shot of its own window over the port (native-port.ts requestNativeShot, at most 2 s); the picker ("Add photo",
// the form's +) works everywhere.
// Einfach-Runde 29.11.2026: the dictation copy that lived here (DictationButton, useDictation) is gone – the feedback mics use
// the app's one dictation (tasks/use-dictation.ts, chat/composer/voice.ts; see talk.ts).
// Owns: the screenshot and picked-image helpers. Never: uploads anything (the outbox sends, direct.ts) or keeps audio.

import { bridge } from '../lib/platform.ts';
import { hasNativePort, requestNativeShot } from '../pwa/native-port.ts';
import { androidShell, versionAtLeast } from './client.ts';

/** The first Android app that answers {t:'shot'} (older ones would only let the request time out). */
export const NATIVE_SHOT_SINCE = '0.3.15';

/** The Android app can take the shot of its window (its port is here and it is new enough). */
export function nativeShotHere(userAgent: string = typeof navigator === 'undefined' ? '' : navigator.userAgent): boolean {
  return hasNativePort() && versionAtLeast(androidShell(userAgent)?.version, NATIVE_SHOT_SINCE);
}

/** Takes a screenshot of the app window if the host can; null otherwise. */
export async function captureWindow(): Promise<string | null> {
  if (!bridge && nativeShotHere()) return requestNativeShot();
  try {
    return (await bridge?.capture.window()) || null;
  } catch {
    return null;
  }
}

/** True when this host can screenshot the app window itself (desktop, the Android app); else the panel offers a picker. */
export function canCaptureWindow(): boolean {
  return typeof bridge?.capture?.window === 'function' || nativeShotHere();
}

/** Longest side of a picked image after scaling (enough to read a phone screenshot). */
export const PICK_MAX_SIDE = 1600;
/** Largest image file the picker accepts before decoding. */
export const PICK_MAX_BYTES = 30 * 1024 * 1024;

/** Why a picked file cannot be used, or null (an unknown type is left to decoding). */
export function pickProblem(file: { type: string; size: number }): string | null {
  if (file.type && !/^image\//i.test(file.type)) return 'Choose an image – a screenshot or a photo.';
  if (file.size > PICK_MAX_BYTES) return `This image is larger than ${PICK_MAX_BYTES / (1024 * 1024)} MB.`;
  return null;
}

/** `width`×`height` scaled down (never up) so the longer side is at most `max`. */
export function fitWithin(width: number, height: number, max: number = PICK_MAX_SIDE): { width: number; height: number } {
  const scale = Math.min(1, max / Math.max(width, height, 1));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** Photos stay JPEG (small), everything else becomes PNG (sharp text). */
export function pickedMime(type: string): 'image/jpeg' | 'image/png' {
  return /^image\/(jpe?g|heic|heif)$/i.test(type) ? 'image/jpeg' : 'image/png';
}

/** A picked image as a scaled data URL (re-encoded: no metadata). Throws with a readable message. */
export async function pickedImage(file: File): Promise<string> {
  const problem = pickProblem(file);
  if (problem) throw new Error(problem);
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    try { await image.decode(); } catch { throw new Error('This image could not be opened. Try a PNG or JPEG.'); }
    const size = fitWithin(image.naturalWidth, image.naturalHeight);
    const canvas = document.createElement('canvas');
    canvas.width = size.width;
    canvas.height = size.height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('This image could not be opened.');
    context.drawImage(image, 0, 0, size.width, size.height);
    return canvas.toDataURL(pickedMime(file.type), 0.9);
  } finally {
    URL.revokeObjectURL(url);
  }
}
