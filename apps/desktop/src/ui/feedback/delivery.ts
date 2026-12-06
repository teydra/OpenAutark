// What Send says (feedback panel): one button, "Send", and one status line. A report goes straight into the team's mailbox from
// the device that wrote it (direct.ts, outbox.ts) – so "Send" never waits for a runtime, and the form's close arrow stands in
// every state. A confirmed send names its short report number; Feedback 16.11.2026 (F11): it closes the form at once and says so
// in one status-line toast, "Feedback sent · No. ABCD1234", for SENT_TOAST_MS. A report that could not go yet (no connection)
// waits in this page's outbox and the line says where it is (heldText); it goes by itself, so there is no "Send again".
// Einfach-Runde 29.11.2026: feedback goes one way – each device writes its own row. Nothing is "saved on the PC" any more and
// no answer of a runtime decides whether a page may send (the old feedback.status question is gone from the form).
// Owns: the button's label, the held line and the sent toast. Never: publishes without a click or opens a browser.

import { FEEDBACK_IMAGES_MAX, reportNumber } from '../../shared/model/feedback-delivery.ts';
import { pushToast } from '../lib/toasts.ts';

/** The button. */
export function sendLabel(busy: boolean): string {
  return busy ? 'Sending…' : 'Send';
}

/** Feedback 16.11.2026 (F11): how long the status line says "Feedback sent · No. …". */
export const SENT_TOAST_MS = 4000;

/** The sent toast's words: the short number both sides show. */
export function sentText(report: { receiptId: string }): string {
  const number = reportNumber(report.receiptId);
  return number ? `Feedback sent · No. ${number}` : 'Feedback sent';
}

/** The one short line in the status line after a confirmed send. */
export function announceSent(report: { receiptId: string }): void {
  pushToast({ title: sentText(report) }, SENT_TOAST_MS);
}

/** Where a report waits that could not go yet: this page (outbox.ts) sends it once there is a connection again. */
export function heldText(where: 'window' | 'phone' | 'browser'): string {
  if (where === 'window') return 'Saved in this window – it goes by itself as soon as there is a connection.';
  return `Saved ${where === 'phone' ? 'on this phone' : 'in this browser'} – it goes by itself as soon as there is a connection.`;
}

/** The screenshot row: the checkbox and the one line under it. */
export const SHOT_LABEL = 'Screenshot';
export const SHOT_HINT = 'Paint over anything private.';
export const SHOT_MISSING = 'The window could not be captured.';
export const SHOT_NO_ROOM = `A report carries at most ${FEEDBACK_IMAGES_MAX} images – remove a photo to send the screenshot.`;
/** The form's + (everywhere): the person adds a screenshot or photo instead of the window's. */
export const PHOTO_ADD = 'Add photo or file';
/** R42: the +'s hint – images become photos to paint on, any other file goes as it is, within the limit. */
export const ATTACH_HINT = 'a screenshot, a photo or any file (files up to 400 KB together)';
export const PHOTO_HINT = 'A screenshot or a photo.';
/** The crash row (an Android crash report the app handed over). */
export const CRASH_LABEL = 'Crash report attached';
