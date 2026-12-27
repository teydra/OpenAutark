// The feedback form (owner 18.12.2026, #275: no page of its own, sent from where the person is): a text field (typed or
// dictated), an optional screenshot, Send. Under it, what has not arrived yet and why. It shows in the window's one fixed
// area (lib/panel.tsx) over whatever is open; the shell mounts it once (shell/Shell.tsx Overlays). In the Android app it
// also teaches the volume keys until the person says "Got it" (shortcut.ts).
// Owns: the form's layout. Never: storage, the sending or when it opens (feedback.ts).

import { useState } from 'preact/hooks';
import { Icon } from '../lib/icons.tsx';
import { Panel, PanelActions } from '../lib/panel.tsx';
import { MicCell } from '../lib/field/MicCell.tsx';
import { pickFiles } from '../lib/field/pick-files.ts';
import { useFieldDictation } from '../tasks/use-dictation.ts';
import { joinSaid } from '../tasks/when-text.ts';
import { TEXT_MAX } from '../../shared/feedback.ts';
import { canSendFeedback, closeFeedback, discardFeedback, draftImage, draftText, feedbackOpen, sending, shrink, submitFeedback, unsent } from './feedback.ts';
import { learnKeys, teachKeys } from './shortcut.ts';

export function FeedbackPanel() {
  if (!canSendFeedback()) return null;
  return <Panel open={feedbackOpen.value} onClose={closeFeedback} title="Feedback"><FeedbackForm /></Panel>;
}

function FeedbackForm() {
  const mic = useFieldDictation('feedback', (said) => { draftText.value = joinSaid(draftText.peek(), said); });
  const [note, setNote] = useState<{ text: string; tone: 'ok' | 'error' } | null>(null);

  const attach = async (file: File | null | undefined) => {
    if (!file?.type.startsWith('image/')) return;
    const url = URL.createObjectURL(file);
    try { draftImage.value = await shrink(url); setNote(null); }
    catch { setNote({ text: 'This image could not be opened.', tone: 'error' }); }
    finally { URL.revokeObjectURL(url); }
  };
  const pick = async () => { await attach((await pickFiles({ accept: 'image/*' }))[0]); };
  const send = async () => {
    const said = await mic.settle();
    if (said) draftText.value = joinSaid(draftText.peek(), said);
    const text = draftText.peek().trim();
    if (!text) return;
    const image = draftImage.peek();
    draftText.value = '';
    draftImage.value = undefined;
    setNote(null);
    if (await submitFeedback(text, image)) setNote({ text: 'Sent. Thank you.', tone: 'ok' });
  };

  return (
    <div class="feedback-form">
      {teachKeys() && (
        <div class="feedback-keys">
          <p><strong>Quicker: press volume up and volume down together.</strong> It works on every screen of the app; hold both to dictate.</p>
          <p class="muted">Once you have it, the megaphone leaves the top row and feedback stays at the bottom of Settings.</p>
          <button type="button" class="button small" onClick={learnKeys}>Got it</button>
        </div>
      )}
      <textarea class="feedback-field" rows={6} maxLength={TEXT_MAX} value={draftText.value} aria-label="Feedback"
        placeholder={mic.active ? 'Listening…' : 'What is wrong, or what would be better?'}
        onInput={(event) => { draftText.value = event.currentTarget.value; setNote(null); }}
        onPaste={(event) => { void attach([...(event.clipboardData?.files ?? [])][0]); }}
        onKeyDown={(event) => { if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) void send(); }} />
      {draftImage.value && (
        <div class="feedback-shot">
          <img src={draftImage.value} alt="Screenshot that goes along" />
          <button type="button" class="icon-button small" aria-label="Remove screenshot" title="Remove screenshot" onClick={() => { draftImage.value = undefined; }}><Icon name="x" size={14} /></button>
        </div>
      )}
      <div class="feedback-add">
        <button type="button" class="button ghost small" onClick={() => { void pick(); }}>Add screenshot</button>
        <MicCell draftKey="feedback" size="small" onToggle={() => { void mic.toggle(); }} />
      </div>
      <p class="muted">Goes straight to the makers of Autark, as you see it here.</p>
      {unsent.value.filter((entry) => entry.error).map((entry) => (
        <div class="feedback-unsent" key={entry.clientId}>
          <div>
            <p>{entry.text}</p>
            <p class="feedback-error" role="alert">Not sent – {entry.error}</p>
          </div>
          <button type="button" class="icon-button small" aria-label="Delete this report" title="Delete" onClick={() => { void discardFeedback(entry.clientId); }}><Icon name="x" size={14} /></button>
        </div>
      ))}
      <PanelActions message={sending.value ? 'Sending…' : note?.text ?? ''} tone={sending.value ? 'muted' : note?.tone}>
        <button type="button" class="button primary" disabled={!draftText.value.trim() && !mic.active} onClick={() => { void send(); }}>Send</button>
      </PanelActions>
    </div>
  );
}
