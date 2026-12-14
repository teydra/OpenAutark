// The one feedback page: a text field (typed or dictated), an optional screenshot, Send. Under it, what has not arrived
// yet and why.
// Owns: the page's layout. Never: storage or the sending.

import { useRef, useState } from 'preact/hooks';
import { Icon } from '../lib/icons.tsx';
import { MicCell } from '../lib/field/MicCell.tsx';
import { useFieldDictation } from '../tasks/use-dictation.ts';
import { joinSaid } from '../tasks/when-text.ts';
import { TEXT_MAX } from '../../shared/feedback.ts';
import { canSendFeedback, discardFeedback, draftImage, draftText, sending, shrink, submitFeedback, unsent } from '../feedback/feedback.ts';

export function FeedbackPage() {
  const picker = useRef<HTMLInputElement>(null);
  const mic = useFieldDictation('feedback', (said) => { draftText.value = joinSaid(draftText.peek(), said); });
  const [note, setNote] = useState('');
  if (!canSendFeedback()) return <p class="muted">Feedback cannot be sent from this version.</p>;

  const attach = async (file: File | null | undefined) => {
    if (!file?.type.startsWith('image/')) return;
    const url = URL.createObjectURL(file);
    try { draftImage.value = await shrink(url); setNote(''); }
    catch { setNote('This image could not be opened.'); }
    finally { URL.revokeObjectURL(url); }
  };
  const send = async () => {
    const said = await mic.settle();
    if (said) draftText.value = joinSaid(draftText.peek(), said);
    const text = draftText.peek().trim();
    if (!text) return;
    const image = draftImage.peek();
    draftText.value = '';
    draftImage.value = undefined;
    setNote('');
    if (await submitFeedback(text, image)) setNote('Sent. Thank you.');
  };

  return (
    <div class="feedback-page" id="settings-feedback">
      <textarea class="feedback-field" rows={6} maxLength={TEXT_MAX} value={draftText.value} aria-label="Feedback"
        placeholder={mic.active ? 'Listening…' : 'What is wrong, or what would be better?'}
        onInput={(event) => { draftText.value = event.currentTarget.value; setNote(''); }}
        onPaste={(event) => { void attach([...(event.clipboardData?.files ?? [])][0]); }}
        onKeyDown={(event) => { if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) void send(); }} />
      {draftImage.value && (
        <div class="feedback-shot">
          <img src={draftImage.value} alt="Screenshot that goes along" />
          <button type="button" class="icon-button small" aria-label="Remove screenshot" title="Remove screenshot" onClick={() => { draftImage.value = undefined; }}><Icon name="x" size={14} /></button>
        </div>
      )}
      <div class="feedback-actions">
        <button type="button" class="button ghost small" onClick={() => picker.current?.click()}>Add screenshot</button>
        <input ref={picker} type="file" accept="image/*" hidden onChange={(event) => { void attach(event.currentTarget.files?.[0]); event.currentTarget.value = ''; }} />
        <MicCell draftKey="feedback" size="small" onToggle={() => { void mic.toggle(); }} />
        <button type="button" class="button primary" disabled={!draftText.value.trim() && !mic.active} onClick={() => { void send(); }}>Send</button>
      </div>
      <p class="muted" role="status">{sending.value ? 'Sending…' : note || 'Goes straight to the makers of Autark, as you see it here.'}</p>
      {unsent.value.filter((entry) => entry.error).map((entry) => (
        <div class="feedback-unsent" key={entry.clientId}>
          <div>
            <p>{entry.text}</p>
            <p class="feedback-error" role="alert">Not sent – {entry.error}</p>
          </div>
          <button type="button" class="icon-button small" aria-label="Delete this report" title="Delete" onClick={() => { void discardFeedback(entry.clientId); }}><Icon name="x" size={14} /></button>
        </div>
      ))}
    </div>
  );
}
