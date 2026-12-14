// B-055 Q4: the feedback form – since feedback 16.11.2026 (F11, F15) the slim dock at the bottom of the snapshot
// overlay (FeedbackOverlay.tsx), three rows of fixed height: the attachments (the overlay's Screenshot chip, photos and
// Undo, an attached crash report – FeedbackRows.tsx –, the always reserved message slot (role=alert), the team's
// Inbox), then the close arrow (the draft stays), one field with the + (Add photo) and the mic inside it that grows with
// its text (tap to toggle; the cell's hold-to-talk adds text to the same field) and one action: Send (delivery.ts), and the privacy note. No categories. Owner 21.11.2026: the + adds photos (several, beside the window
// shot – never in its place); the report carries every image of the draft, each flattened with its marks into one JPEG
// at Send within its share of the image budget (draft.ts draftImages, paint-image.ts flatten – never a raw painted image). The draft lives in
// draft.ts, so closing keeps it; a sent report clears it. A report that waits for a connection is told in one line (heldText).
// Feedback 16.11.2026: Send first puts the report into this page's outbox (outbox.ts: written before anything goes out,
// with a clientId, so a lost answer never makes a second row), then sends it. A confirmed send closes the
// form at once and the status line says "Feedback sent · No. …" for 4 s (F11); a report that could not go yet
// waits in this page and goes by itself later (the line says so); a report the mailbox refuses comes back into the form with
// its reason. The report carries no kind (the person's report has no category), the device it was written on
// (client.ts) and an attached Android crash report (FeedbackRows.tsx); a crash report alone is enough to send.
// Owner 20.11.2026: a report is its words – a dictation goes as its transcript (`dictated`), never as a recording. While
// a take records or is transcribed (the field's mic or the cell's talk) the + turns 45° into × in one motion and cancels
// it: its words never reach the field. The mic is the app's one dictation cell (lib/field/MicCell.tsx over
// tasks/use-dictation.ts, key FEEDBACK_MIC in talk.ts) – the cell's talk uses the same key; the field's height and the photo
// picker are the text field island's too (lib/field/).
// Owner 24.11.2026 ("kein PC hat Vorrang, jeder PC ist gleich"; after a lost connection the dock said "Not sent" and could
// not be closed): the close arrow stands in every state – draft, sending, sent, held, not sent – and closing loses nothing
// (the report is in this page's outbox). Every device sends itself, straight to the mailbox (outbox.ts); there is no "Send again":
// a report that waits goes by itself.
// Einfach-Runde 29.11.2026: feedback goes one way – each device writes its own row; nothing is saved on a PC, nothing asks a PC.
// R42: the + picks any file – images become photos, anything else a file chip (attach.ts, FeedbackRows.tsx FilesRow); a file
// past the limit stays out and the message slot says its size and the limit.
// Owns: the dock's form and submitting it. Never: starts an app change, requests a login, opens a browser, discards
// a failed submission or holds the app: nothing here blocks a close.

import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { Icon } from '../lib/icons.tsx';
import { errorText } from '../lib/rpc.ts';
import { bridge } from '../lib/platform.ts';
import { isMobile } from '../lib/store.ts';
import { isPhoneApp } from '../pwa/native.ts';
import { useAutoHeight } from '../lib/field/auto-height.ts';
import { MicCell } from '../lib/field/MicCell.tsx';
import { pickFiles } from '../lib/field/pick-files.ts';
import { useFieldDictation } from '../tasks/use-dictation.ts';
import { attachPicked } from './attach.ts';
import { appendDraftText, canSubmit, clearDraft, feedbackDraft, fileRoom, photoRoom, sentDraft, shownDraft, updateDraft } from './draft.ts';
import { announceSent, ATTACH_HINT, heldText, PHOTO_ADD, sendLabel } from './delivery.ts';
import { FeedbackInboxEntry } from './FeedbackInbox.tsx';
import { FeedbackPrivacyNote } from './FeedbackPrivacy.tsx';
import { CrashRow, FilesRow } from './FeedbackRows.tsx';
import { PlusCancel } from '../chat/composer/PlusCancel.tsx';
import { announce, draftOf, feedbackOutbox } from './outbox.ts';
import type { OutboxEntry, Outcome } from './outbox.ts';
import { snapshotSettled } from './popover-state.ts';
import { entryOf } from './report.ts';
import { FEEDBACK_MIC } from './talk.ts';

/** How long the form waits for the mailbox before it says the report waits in this page (the delivery goes on). */
const FORM_WAIT_MS = 15_000;

/** Where a held report waits (heldText). */
const waitsIn = (): 'window' | 'phone' | 'browser' => (bridge ? 'window' : isPhoneApp() || isMobile.peek() ? 'phone' : 'browser');

/** Focus back on the feedback button after the form closed by itself (when the closed overlay left it nowhere). */
function focusBack(): void {
  requestAnimationFrame(() => {
    if (document.activeElement === document.body || !document.activeElement?.isConnected) document.querySelector<HTMLElement>('.feedback-toggle')?.focus({ preventScroll: true });
  });
}

/** The dock. `tools`: the overlay's screenshot box and paint tools (the first cells of the attachments row); `onInbox`: the team's inbox opens (the overlay closes). */
export function FeedbackForm(props: { onClose: () => void; onInbox: () => void; tools?: ComponentChildren }) {
  const draft = shownDraft(); // while a send is on its way: the draft as sent (17.11.2026)
  const [submittingNow, setBusy] = useState(false);
  const busy = submittingNow || sentDraft.value !== null; // a form opened again during a send shows it, disabled
  const [error, setError] = useState<string | null>(null);
  const [held, setHeld] = useState(false); // no way to the mailbox yet: the report waits in this page (outbox.ts) and goes by itself
  const submitting = useRef(false);
  const mounted = useRef(true);
  const field = useRef<HTMLTextAreaElement>(null);
  const mic = useFieldDictation(FEEDBACK_MIC, appendDraftText); // the app's one dictation (the cell's talk uses the same key)

  useEffect(() => {
    // The computer types at once; a phone keeps its keyboard down until the field is tapped (the frozen screen stays whole).
    const frame = isMobile.peek() ? 0 : requestAnimationFrame(() => {
      const area = field.current;
      if (!area) return;
      area.focus({ preventScroll: true });
      area.setSelectionRange(area.value.length, area.value.length);
    });
    return () => { cancelAnimationFrame(frame); mounted.current = false; };
  }, []);
  useAutoHeight(field, [draft.text, held]); // one line to start; feedback.css caps it, then it scrolls

  /** A delivery's outcome in the form – or, once the form is gone, in the status line. */
  const show = (outcome: Outcome, entry: OutboxEntry) => {
    if (!mounted.current) { announce(outcome, entry); return; }
    if (outcome.kind === 'sent') { // F11: read in a glance, the form goes at once
      props.onClose();
      announceSent(outcome.report);
      focusBack();
      return;
    }
    if (outcome.kind === 'held') { setHeld(true); if (outcome.error) setError(errorText(outcome.error)); return; } // not sent: why, in the line under it
    feedbackDraft.value = draftOf(entry); // refused: its words are back in the form, with the reason
    setError(errorText(outcome.error));
  };

  const submit = async () => {
    if (submitting.current || !canSubmit(feedbackDraft.peek())) return;
    submitting.current = true;
    setBusy(true);
    setError(null);
    try {
      await snapshotSettled(); // a new snapshot on its way: the report carries it (bounded)
      const entry = await entryOf(feedbackDraft.peek());
      await feedbackOutbox.put(entry); // kept before anything goes out
      sentDraft.value = feedbackDraft.peek(); // shown, disabled, until the outcome: what the person sent
      clearDraft(); // the outbox holds it now; the next press takes a fresh screenshot
      const delivery = feedbackOutbox.deliver(entry);
      const outcome = await Promise.race([delivery, new Promise<null>((resolve) => setTimeout(() => resolve(null), FORM_WAIT_MS))]);
      if (outcome) show(outcome, entry);
      else { void delivery.then((late) => announce(late, entry)); show({ kind: 'held' }, entry); }
    } catch (err) {
      setError(errorText(err)); // nothing left the page (the image could not be prepared): the draft is still here
    } finally {
      sentDraft.value = null;
      submitting.current = false;
      if (mounted.current) setBusy(false);
    }
  };

  // After Send without a way out yet: one line of where the report waits, in the dock's place (the report left the draft).
  if (held) {
    return (
      <div class="feedback-dock done" role="group" aria-label="Feedback">
        <div class="feedback-dock-main">
          <button type="button" class="icon-button feedback-close" aria-label="Close – your report is kept" title="Close (Esc) – your report is kept" onClick={props.onClose}>
            <Icon name="arrow-down" size={18} />
          </button>
          <p class="feedback-done">{heldText(waitsIn())}</p>
          <p class="feedback-message" role="alert" title={error ?? undefined}>{error}</p>
          <button type="button" class="button primary feedback-send" onClick={props.onClose}>Close</button>
        </div>
      </div>
    );
  }

  const taking = mic.active || mic.starting || mic.transcribing; // a take runs: the + is its ×
  const message = error;
  const picked = async (files: File[]) => {
    if (!files.length) return;
    try {
      setError(await attachPicked(files)); // R42: photos and any other file; the first reason one stayed out, with its size and the limit
    } catch (err) {
      setError(errorText(err));
    }
  };
  const phone = isMobile.value;
  // the phone's narrow row has no room for a message, nor a row holding file chips (R42): it takes the note's line while it stands
  const footMessage = phone || draft.files.length > 0;
  return (
    <div class="feedback-dock" role="group" aria-label="Feedback">
      <div class="feedback-dock-row">
        {props.tools}
        <FilesRow draft={draft} disabled={busy} />
        <CrashRow draft={draft} disabled={busy} />
        {!footMessage && <p class="feedback-message" role="alert" title={message ?? undefined}>{message}</p>}
        <FeedbackInboxEntry shown onOpen={props.onInbox} />
      </div>
      <div class="feedback-dock-main">
        <button type="button" class="icon-button feedback-close" aria-label="Close – your draft stays" title="Close (Esc) – your draft stays" onClick={props.onClose}>
          <Icon name="arrow-down" size={18} />
        </button>
        <div class="feedback-input">
          <PlusCancel class="feedback-plus" iconSize={18} disabled={(busy || (!photoRoom(draft) && !fileRoom(draft))) && !taking}
            cancel={mic.cancel}
            label={`${PHOTO_ADD} – ${ATTACH_HINT}`} onClick={() => void pickFiles({ multiple: true }).then(picked)} />
          <textarea
            ref={field}
            class="set-textarea"
            rows={1}
            aria-label="Your feedback"
            placeholder="What happened, or what would you like?"
            value={draft.text} disabled={busy}
            onInput={(event) => updateDraft({ text: (event.currentTarget as HTMLTextAreaElement).value })}
            onKeyDown={(event) => { if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) void submit(); }}
          />
          <div class="feedback-mic"><MicCell draftKey={FEEDBACK_MIC} size="small" hideWithoutText disabled={busy} onToggle={() => void mic.toggle()} /></div>
        </div>
        <button type="button" class="button primary feedback-send" disabled={busy || !canSubmit(draft)} onClick={() => void submit()}>
          {sendLabel(busy)}
        </button>
      </div>
      {footMessage && message
        ? <p class="feedback-message feedback-message-foot" role="alert" title={message}>{message}</p>
        : <FeedbackPrivacyNote />}
    </div>
  );
}