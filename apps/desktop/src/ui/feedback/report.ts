// Making a report from what the person has (Einfach-Runde 29.11.2026: feedback goes one way – each device writes its own row):
// the form's draft or a chat's "/feedback text" becomes ONE outbox entry (outbox.ts) – the text, and the images each flattened
// with the person's black marks painted in (paint-image.ts flatten: the original never goes beside a painted one; R42: their
// budget shrinks by the bytes of the attached files, which go as they are) – and
// goes with the one command (direct.ts sendReport) through the outbox, which keeps it until the mailbox has its row.
// Owns: the draft → entry step and "put it in the outbox, send it". Never: sends without the person's Send, reaches the
// mailbox itself (direct.ts) or keeps a list of reports (the outbox holds only what has not gone).

import { iosStoreTextOnly } from '../lib/store-text-only.ts';
import { settings } from '../lib/store.ts';
import { imageBudget } from '../../shared/model/feedback-delivery.ts';
import { currentClient } from './client.ts';
import { draftImages, fileBytes, reportText } from './draft.ts';
import type { DraftPlace, FeedbackDraft } from './draft.ts';
import { feedbackOutbox, newClientId } from './outbox.ts';
import type { OutboxEntry, Outcome } from './outbox.ts';
import { flatten } from './paint-image.ts';
import { here } from './popover-state.ts';

/** The report's images as JPEG data URLs, each with its marks flattened in (unpainted: re-encoded) within its budget share. */
export async function imagesOf(draft: Pick<FeedbackDraft, 'shot' | 'marks' | 'withShot' | 'photos'> & { files?: FeedbackDraft['files'] }, flat: typeof flatten = flatten): Promise<string[]> {
  const images = draftImages(draft);
  const budget = imageBudget(images.length, fileBytes(draft));
  return Promise.all(images.map((image) => flat(image.src, image.marks, budget)));
}

/** The outbox entry of what the draft holds now (only what the checkboxes let go). */
export async function entryOf(draft: FeedbackDraft, flat: typeof flatten = flatten): Promise<OutboxEntry> {
  if (iosStoreTextOnly()) throw new Error('Feedback unavailable.');
  const images = await imagesOf(draft, flat);
  return {
    clientId: newClientId(), at: Date.now(), text: reportText(draft),
    where: draft.where.view ? draft.where : here(),
    client: currentClient(settings.peek()?.profile.language),
    ...(images.length ? { images } : {}),
    ...(draft.files.length ? { files: draft.files.map(({ name, mime, base64 }) => ({ name, mime, base64 })) } : {}),
    ...(draft.dictated && draft.text.trim() ? { dictated: true as const } : {}),
    ...(draft.withDiagnostics && draft.diagnostics ? { clientDiagnostics: draft.diagnostics } : {}),
  };
}

/** The entry of a text alone ("/feedback text" in a chat). */
export function textEntry(text: string, where: DraftPlace): OutboxEntry {
  if (iosStoreTextOnly()) throw new Error('Feedback unavailable.');
  return { clientId: newClientId(), at: Date.now(), text: text.trim(), where, client: currentClient(settings.peek()?.profile.language) };
}

/** Keeps the entry in the page's outbox (before anything goes out), then sends it; what became of it. */
export async function submitEntry(entry: OutboxEntry): Promise<Outcome> {
  await feedbackOutbox.put(entry);
  return feedbackOutbox.deliver(entry);
}
