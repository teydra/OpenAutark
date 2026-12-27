// The recordings nobody has heard yet (B-082: nothing is lost): a piece held on this device while the link was down, its upload, and its way
// back to where it was spoken – a chip in the draft, the line of a field that keeps recordings, or a lasting toast with "Transcribe again".
// 16.1.20 (24.12.2026): each belongs to whoever recorded it. Its chip, its toast and its words come only while that person is at this page
// (take-wait.ts stay); until then the piece stays stored and the toast waits.
// Owns: those toasts, uploads and chips. Never: a microphone, the running take (voice.ts), or a piece of somebody else.

import type { Attachment } from '../../../shared/model/chat.ts';
import type { FileRef } from '../../../shared/model/system.ts';
import { dictation, dictationNote } from '../../lib/dictation.ts';
import { resolveChat } from '../../lib/chat-target.ts';
import { pageStorage } from '../../lib/outbox.ts';
import { takeUpload } from '../../lib/take-chat.ts';
import { recordKeyFor } from '../../pwa/take-rows.ts';
import { valid } from '../outbox-line.ts';
import { authorConnected, localAuthor } from '../../lib/draft-author.ts';
import { toAttachment, uploadRef } from '../../lib/files.ts';
import { heldAttachment, heldKey, HELD_PREFIX, takeStore, type HeldTake } from '../../lib/take-store.ts';
import { dismissToastsWhere, pushToast, toasts, type Toast } from '../../lib/toasts.ts';
import { draftFor, draftKnown, draftsReady, draftsSeeded, saveDraftLocally, updateDraft } from './draft.ts';
import { fieldTake, keepOf } from './field-words.ts';
import type { TakeEnd } from './take-outcome.ts';
import { busy, dictating, stay, transcribing, waitFor } from './take-wait.ts';

/** The kept recordings' toasts: they stay, and one may hold words, so each shows only while its author is at this page. */
const OFFER = 'dictation-kept';
type Offer = Omit<Toast, 'id'>;
const away = new Map<string, Offer[]>();

function sayKept(toast: Offer, author = stay.author): void {
  const offer = { ...toast, tag: OFFER };
  if (author === stay.author) pushToast(offer, 0);
  else away.set(author, [...(away.get(author) ?? []), offer]);
}

/** The toasts of `before` wait for them; those of `now` are there again. */
export function swapOffers(before: string, now: string): void {
  const open = toasts.peek().filter((toast) => toast.tag === OFFER).map(({ id: _id, ...offer }) => offer);
  dismissToastsWhere((toast) => toast.tag === OFFER);
  if (open.length) away.set(before, [...(away.get(before) ?? []), ...open]);
  const waiting = away.get(now) ?? [];
  away.delete(now);
  for (const offer of waiting) pushToast(offer, 0);
}

/** A field without chips (the Tasks page): a kept recording as a lasting toast whose "Transcribe again" gives `onText` its words;
 *  `key`: the field's – while they are heard it shows so (its + an ×) and an Add waits for them (field-words.ts); `author`: whose recording it is. */
export function offerRetry(attachment: Attachment, onText: (text: string) => void, error?: string, key?: string, author?: string): void {
  const held = heldKey(attachment.fileId) !== undefined;
  if (held) heldFields.set(heldKey(attachment.fileId) as string, { onText, ...(key ? { key } : {}) }); // its words still go to this field once uploaded
  const run = () => retryField(attachment, onText, key);
  // `action`: the toast's button (lib/toasts.ts) – a held recording has none until it is uploaded.
  const toast = { title: 'Dictation not transcribed', tone: 'error' as const, body: `${error ? `${error} ` : ''}${held ? 'The recording waits in this page.' : 'The recording is kept.'}`, ...(held ? {} : { action: { label: 'Transcribe again', run } }) };
  sayKept(toast, author);
}

/** Hears a field's kept recording again: its words go to `onText` (or the Add that waits), and it leaves the line that kept it. */
export function retryField(attachment: Attachment, onText: (text: string) => void, key?: string): void {
  const free = key !== undefined && dictating.peek() !== key && !transcribing.peek().has(key); // a take of its own runs: the retry stays apart
  const words = hearKept(attachment, onText, free ? key : undefined).then((said) => { if (said) keepOf(key)?.drop(attachment.fileId); return said; });
  if (free) void fieldTake(key, words, onText); else void words.then((said) => { if (said) onText(said); });
}

/** Held pieces uploaded before their chip reached the draft (the take was still running or finishing): their uploads. */
const uploadedHeld = new Map<string, Attachment>();
/** Held pieces on the PC already whose bytes stay here a while longer (landHeld): the next round does not upload them again. */
const uploadedRefs = new Map<string, FileRef>();
/** Somebody else is at this page: what this page noted about uploads under way goes; the pieces stay stored for their author (restoreHeld). */
export function forgetUploads(): void {
  uploadedHeld.clear();
  uploadedRefs.clear();
}

/** Held pieces whose uploaded file a draft or field has: it never gets one twice, also when the person removed or sent it since. */
const handed = new Set<string>();
/** A held piece of a field without chips (offerRetry): where its words go (and that field's key). */
const heldFields = new Map<string, { onText: (text: string) => void; key?: string }>();

/** The toast's "Transcribe again": the words ('' when none); `key` marks the field as transcribing, so its × can drop them. */
async function hearKept(attachment: Attachment, onText: (text: string) => void, key?: string): Promise<string> {
  const { author } = stay;
  const wait = key ? waitFor(key) : undefined;
  const ended = (): TakeEnd | undefined => (wait ? wait.ended() : author === stay.author ? undefined : 'left');
  try {
    const heard = await dictation.hear(attachment.fileId, { language: navigator.language, author });
    if (!ended()) {
      if (!heard.text.trim()) pushToast({ title: 'Nothing heard in the recording' });
      return heard.text.trim();
    }
  } catch (failed) {
    if (!ended()) offerRetry(attachment, onText, failed instanceof Error ? failed.message : undefined, key);
  } finally {
    wait?.end();
  }
  if (ended() === 'left') offerRetry(attachment, onText, undefined, key, author); // its author finds the offer again
  return '';
}

/** A kept piece's chip as it goes into the draft: the uploaded file when its held piece was uploaded meanwhile. */
export function uploadedChip(attachment: Attachment): Attachment {
  const key = heldKey(attachment.fileId);
  const uploaded = key ? uploadedHeld.get(key) : undefined;
  if (!key || !uploaded) return attachment;
  uploadedHeld.delete(key);
  handed.add(key);
  flushHeld(); // its bytes waited for this
  return uploaded;
}

/** Only a bound chat can reclaim a chat recording. A utility draft is not a chat. */
function destination(held: HeldTake): string | undefined {
  if (held.chatRef) return resolveChat(held.chatRef)?.conversationId;
  return held.owner?.startsWith('local:') ? held.owner : undefined;
}

/** A page may have closed after persisting the Send but before dropping its pieces. */
async function free(held: HeldTake, author: string): Promise<boolean> {
  if (!held.chatRef) return !held.owner || !!keepOf(held.owner) || !!destination(held);
  if (!destination(held)) return false;
  const key = recordKeyFor(author, held.chatRef);
  try {
    const rows = await pageStorage?.values('chat-v2:' + key + ':') ?? [];
    return !rows.some((row) => valid(row) && row.recordKey === key && row.chatRef === held.chatRef && !row.refused && row.held?.[HELD_PREFIX + held.key]);
  } catch { return false; }
}

/** Uploads the pieces this person's page held while the link was down; each one's chip becomes the uploaded file (a field's: a toast, and a chip where its line keeps it). */
export function flushHeld(): void {
  const here = stay, { author } = here;
  if (localAuthor() !== author) return;
  const upload = async (blob: Blob, name: string, _owner: string | undefined, key: string, chatRef?: string): Promise<FileRef> => {
    const target = takeUpload(author, chatRef);
    const known = uploadedRefs.get(key);
    if (known) return known;
    const ref = await uploadRef(blob, name, undefined, undefined, target);
    target?.beforeCall?.();
    if (here === stay) uploadedRefs.set(key, ref);
    return ref;
  };
  const ready = () => here === stay && authorConnected();
  void takeStore.flush(upload, landHeld, ready, async (held) => {
    if (!await free(held, author) || !ready() || !takeStore.available(held, author)) return false;
    if (held.chatRef && !draftsSeeded.peek()) return false;
    try { takeUpload(author, held.chatRef); return true; } catch { return false; }
  });
}

/** A held piece is on the PC: false keeps its bytes on this device, because its take still runs or this device has not saved its draft yet. */
async function landHeld(held: HeldTake, ref: FileRef): Promise<boolean> {
  const attachment = toAttachment(ref);
  const line = held.chatRef ? undefined : keepOf(held.owner);
  const owner = destination(held);
  const landed = !held.chatRef && (!held.owner || line) ? landInField(held, attachment, line) : !!owner && await landAsChip(held, owner, attachment);
  if (landed) uploadedRefs.delete(held.key);
  return landed;
}

function landInField(held: HeldTake, attachment: Attachment, line: ReturnType<typeof keepOf>): boolean {
  if (handed.has(held.key)) return true;
  if (held.owner && busy(held.owner)) { uploadedHeld.set(held.key, attachment); return false; } // only Stop adds it to the line; Cancel discards it
  line?.add(attachment);
  handed.add(held.key);
  const field = heldFields.get(held.key);
  heldFields.delete(held.key);
  if (line && dictationNote()) return true; // nothing here can hear it: the chip says enough
  offerRetry(attachment, field?.onText ?? line?.say ?? ((text) => sayKept({ title: 'Dictation', body: text })), undefined, field?.key ?? held.owner);
  return true;
}

async function landAsChip(held: HeldTake, owner: string, attachment: Attachment): Promise<boolean> {
  const id = HELD_PREFIX + held.key;
  const list = draftFor(owner).peek().attachments;
  const there = list.some((entry) => entry.fileId === attachment.fileId);
  if (list.some((entry) => entry.fileId === id)) {
    updateDraft(owner, { attachments: there ? list.filter((entry) => entry.fileId !== id) : list.map((entry) => (entry.fileId === id ? attachment : entry)) });
  } else if (handed.has(held.key)) {
    if (!there) return true; // removed or sent since
  } else {
    if (busy(owner)) { uploadedHeld.set(held.key, attachment); return false; } // no chip yet: voice.ts landInDraft puts the uploaded file in (uploadedChip)
    if (!there) updateDraft(owner, { attachments: [...list, attachment] });
  }
  handed.add(held.key);
  const here = stay;
  const saved = owner.startsWith('local:') || await saveDraftLocally(owner);
  return saved && here === stay && localAuthor() === here.author && destination(held) === owner;
}

/** The held pieces of whoever is here are chips of their drafts again (after a reload, or once that person is back), then they upload. */
export async function restoreHeld(): Promise<void> {
  const here = stay;
  for (let ready = draftsReady(); ;) {
    await ready;
    if (ready === draftsReady()) break;
    ready = draftsReady(); // another person's drafts are being read since
  }
  const list = await takeStore.list();
  if (here !== stay || localAuthor() !== here.author) return;
  here.restored = draftsSeeded.peek();
  for (const held of list) {
    if (!destination(held) || (!held.chatRef && keepOf(held.owner)) || !await free(held, here.author)) continue;
    if (here !== stay || localAuthor() !== here.author) return;
    const owner = destination(held);
    if (!owner || handed.has(held.key) || !takeStore.available(held, here.author)) continue;
    if (held.at >= here.since && busy(owner)) continue; // the running take's own: it puts them in
    const { attachments } = draftFor(owner).peek();
    // A row this device already knows can recover offline. Don't turn an untouched, still blank
    // placeholder into a save that would overwrite the PC's words when they arrive.
    if (held.chatRef && !draftKnown(owner)) continue;
    if (!attachments.some((entry) => entry.fileId === HELD_PREFIX + held.key)) updateDraft(owner, { attachments: [...attachments, heldAttachment(held)] });
  }
  flushHeld();
}
