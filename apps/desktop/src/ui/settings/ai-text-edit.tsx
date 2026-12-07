// One AI text with its own copy: the text (read-only or in a tall monospace field), Save, and "back" to the copy below
// (the standard or the company's) behind one confirm. Used by Settings › AI (the company's copy) and by an agent's system
// prompt view (the agent's copy). `collapsed`: the text starts hidden behind "Show text" (a long one).
// Owns: the draft and the confirm step. Never: decides what a save means – `onSave` does (null = back).

import { useEffect, useState } from 'preact/hooks';
import { Button } from '../lib/ui.tsx';

type View = 'closed' | 'read' | 'edit';

export function TextEditor(props: {
  id: string; text: string; editable: boolean; collapsed?: boolean; rows?: number;
  editLabel?: string; saveLabel: string; backLabel?: string; label: string;
  onSave: (text: string | null) => Promise<boolean>;
}) {
  const [view, setView] = useState<View>(props.collapsed ? 'closed' : props.editable ? 'edit' : 'read');
  const [draft, setDraft] = useState(props.text);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  useEffect(() => setDraft(props.text), [props.text, props.id]);
  const shown: View = view === 'edit' && !props.editable ? 'read' : view;
  const dirty = draft !== props.text;
  const run = async (text: string | null) => {
    setBusy(true);
    try {
      if (await props.onSave(text) && props.collapsed) setView('closed');
    } finally { setBusy(false); setConfirming(false); }
  };
  const cancel = () => { setDraft(props.text); if (props.collapsed) setView('closed'); };
  return (
    <div class="ai-text">
      {shown !== 'closed' && (
        <textarea class="set-textarea mono ai-text-area" rows={props.rows ?? 12} value={draft} readOnly={shown === 'read'} spellcheck={false}
          aria-label={props.label} onInput={(event) => setDraft(event.currentTarget.value)} />
      )}
      <div class="ai-text-actions">
        {shown === 'closed' && <Button variant="secondary" class="small" onClick={() => setView('read')}>Show text</Button>}
        {shown === 'read' && props.collapsed && <Button variant="ghost" class="small" onClick={() => setView('closed')}>Hide text</Button>}
        {shown !== 'edit' && props.editable && props.editLabel && <Button variant="secondary" class="small" onClick={() => setView('edit')}>{props.editLabel}</Button>}
        {shown === 'edit' && <Button variant="primary" class="small" busy={busy} disabled={!dirty} onClick={() => void run(draft)}>{props.saveLabel}</Button>}
        {shown === 'edit' && (props.collapsed || dirty) && <Button variant="ghost" class="small" disabled={busy} onClick={cancel}>{props.collapsed ? 'Cancel' : 'Discard changes'}</Button>}
        {props.editable && props.backLabel && !confirming && <Button variant="ghost" class="small" disabled={busy} onClick={() => setConfirming(true)}>{props.backLabel}</Button>}
        {props.editable && props.backLabel && confirming && (
          <>
            <Button variant="danger" class="small" busy={busy} onClick={() => void run(null)}>Yes, go back</Button>
            <Button variant="ghost" class="small" disabled={busy} onClick={() => setConfirming(false)}>Keep it</Button>
          </>
        )}
      </div>
    </div>
  );
}
