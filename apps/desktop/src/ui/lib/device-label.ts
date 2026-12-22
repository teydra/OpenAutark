// Which device this page runs on, in a few words: "Android app 0.3.40 · Pixel 9", "Windows app", "iPhone browser".
// Owns: that label. Never: a name or an id that tells one person's device from another's of the same model.

import { bridge } from './platform.ts';

/** A feedback report says it (feedback/feedback.ts), and a recording to the model that hears it (spoken-from.ts). */
export function deviceLabel(userAgent = typeof navigator === 'undefined' ? '' : navigator.userAgent): string {
  const android = /AutarkAndroid\/([\w.+-]+)(?:\s*\(([^)]*)\))?/.exec(userAgent);
  if (android) return ['Android app ' + android[1], android[2]].filter(Boolean).join(' · ');
  return `${/Windows|Mac OS X|iPhone|iPad|Android|Linux/.exec(userAgent)?.[0] ?? 'unknown'} ${bridge ? 'app' : 'browser'}`;
}
