// task_zz5dc291 (01.12.2026): "Paste picture from clipboard" in the composer's Plus menu – a way to a copied picture
// that needs no keyboard (Samsung's keyboard strikes pictures through in some fields). Only in the Android app whose
// 'status' says clip:true. The tap asks the app ({t:'clip', id}); the app reads Android's current clipboard entry then
// – Android hands only that one, and only to the app in front – and answers {t:'clip', id, name, mime, data} (the same
// picture message as the keyboard's, keyboard-paste.ts pastedPicture: image types, at most 15 MB) or {t:'clip', id,
// problem} with problem 'empty' | 'type' | 'size' | 'unreadable'. The composer attaches the File like a photo.
// Owns: the request, its answer and the line for each problem. Never: reads a clipboard itself or uploads.

import { nativeCan, onNative, sendNative } from './native-port.ts';
import { isAndroidApp } from './native.ts';
import { pastedPicture } from './keyboard-paste.ts';

/** How long the app may take to read and hand over a picture (15 MB as base64 over the port takes a few seconds). */
export const CLIP_WAIT_MS = 15_000;

/** The line for each way the clipboard gave no picture. */
export const CLIP_PROBLEMS = {
  empty: 'The clipboard holds no picture. Copy one first, then try again.',
  type: 'What is on the clipboard is not a picture.',
  size: 'The picture on the clipboard is larger than 15 MB.',
  unreadable: 'The picture on the clipboard could not be read.',
} as const;

export type ClipProblem = keyof typeof CLIP_PROBLEMS;

/** True in the Android app that reads pictures from its clipboard (its 'status' says clip:true). */
export function clipPictureAvailable(): boolean {
  return isAndroidApp() && nativeCan('clip');
}

let next = 0;

/** The picture on the phone's clipboard as a File, or the line why there is none. */
export function requestClipPicture(waitMs: number = CLIP_WAIT_MS): Promise<File | string> {
  const id = `clip${++next}`;
  return new Promise((resolve) => {
    let done = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let off: () => void = () => undefined;
    const finish = (value: File | string) => {
      if (done) return;
      done = true;
      if (timer !== undefined) clearTimeout(timer);
      off();
      resolve(value);
    };
    off = onNative('clip', (msg) => {
      if (msg.id !== id) return;
      const problem = typeof msg.problem === 'string' && msg.problem in CLIP_PROBLEMS ? msg.problem as ClipProblem : undefined;
      if (problem) { finish(CLIP_PROBLEMS[problem]); return; }
      finish(pastedPicture(msg) ?? CLIP_PROBLEMS.unreadable);
    });
    timer = setTimeout(() => finish(CLIP_PROBLEMS.unreadable), waitMs);
    if (!sendNative({ t: 'clip', id })) finish(CLIP_PROBLEMS.unreadable);
  });
}
