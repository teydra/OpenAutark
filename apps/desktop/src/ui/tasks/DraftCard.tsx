// "Recording interrupted" (12.12.2026, Vera's design B): the Android bubble's text is a task line in the draft state on the PC.
// When its bubble is closed (or nobody wrote to it for a few minutes) it stands here, at the top of the Tasks page – never
// inside a quest –, as one card per draft: the title, the first lines of the saved text with its character count, the audio
// pieces saved (or "12/30 audio pieces on the PC" while the phone still sends the rest; a tap lists them to play), and three
// answers: Continue (the phone's bubble opens on it, else the page's field holds it – draft-actions.ts), Send (the line as it
// stands) and Delete (asks first: it removes the audio). Same card frame as "Waiting on you" (tasks.css .wcard).
// Owns: the card's markup. Never: which drafts show (use-drafts.ts, draft-model.ts) or what a button does (draft-actions.ts).

import { useState } from 'preact/hooks';
import type { Task } from '../../shared/model/tasks.ts';
import { AttachmentList } from '../chat/Attachments.tsx';
import { confirm } from '../lib/dialog.tsx';
import { dayZone } from '../lib/day-store.ts';
import { continueDraft, deleteDraft, sendDraft } from './draft-actions.ts';
import { draftChars, draftPieces, draftPreview } from './draft-model.ts';
import type { PageScope } from './page-state.ts';
import { noteWhenText } from './when-text.ts';

function Card(props: { task: Task; scope: PageScope; now: number }) {
  const { task, scope, now } = props;
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const preview = draftPreview(task);
  const pieces = draftPieces(task);
  const files = task.files ?? [];
  const run = async (call: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    try { await call(); } finally { setBusy(false); }
  };
  return (
    <li class="wcard draft-card" data-draft={task.id} aria-busy={busy}>
      <h4 class="draft-card-title">Recording interrupted</h4>
      <p class="draft-card-meta">
        <span class="tabular">{draftChars(task)}</span>
        {pieces && <> · <span class="tabular">{pieces}</span></>}
        {' · '}Last written {noteWhenText(task.updatedAt, now, dayZone.value)}
      </p>
      {preview ? <p class="draft-card-text">{preview}</p> : <p class="draft-card-text quiet">No text yet – only audio.</p>}
      {files.length > 0 && (
        <>
          <button type="button" class="draft-card-pieces" aria-expanded={listening} onClick={() => setListening(!listening)}>{listening ? 'Hide the audio' : 'Listen to the audio'}</button>
          {listening && <AttachmentList attachments={files} />}
        </>
      )}
      <div class="wcard-actions" aria-disabled={busy}>
        <button type="button" class="wcard-btn primary" disabled={busy} onClick={() => { continueDraft(task, scope); }}>Continue</button>
        <button type="button" class="wcard-btn" disabled={busy} onClick={() => void run(() => sendDraft(task))}>Send</button>
        <button type="button" class="wcard-btn quiet" disabled={busy} onClick={() => void run(() => deleteDraft(task, () => confirm({
          title: 'Delete this recording?',
          body: `The saved text${files.length ? ` and its ${files.length} audio ${files.length === 1 ? 'piece' : 'pieces'}` : ''} will be removed. This cannot be undone.`,
          confirmLabel: 'Delete', danger: true,
        })))}>Delete</button>
      </div>
    </li>
  );
}

export function DraftCards(props: { drafts: readonly Task[]; scope: PageScope; now: number }) {
  if (!props.drafts.length) return null;
  return (
    <section class="wcards draft-cards" aria-label="Recording interrupted">
      <ul class="wcard-list">{props.drafts.map((task) => <Card key={task.id} task={task} scope={props.scope} now={props.now} />)}</ul>
    </section>
  );
}
