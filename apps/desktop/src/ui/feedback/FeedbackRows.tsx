// The feedback form's attachment row beside the screenshot box (the snapshot overlay shows the screenshot full size,
// its box is FeedbackOverlay.tsx's): "Crash report attached" – an Android crash report the app handed over (draft.ts
// attachCrashReport), checked by default; one fixed line, so it arriving moves nothing. Owner 20.11.2026: a report is
// its words – there is no recording row; a dictation goes into the text. R42: each attached file is one chip – its name,
// its size and an × (FilesRow); it goes as it is, nothing is shown of its content.
// Owns: these rows. Never: uploads or sends anything.

import { Icon } from '../lib/icons.tsx';
import { CRASH_LABEL } from './delivery.ts';
import { FILES_LIMIT_TEXT, removeFile, sizeText, updateDraft } from './draft.ts';
import type { FeedbackDraft } from './draft.ts';

/** R42: the attached files, one chip each (name · size, × removes it). */
export function FilesRow(props: { draft: FeedbackDraft; disabled: boolean }) {
  return (
    <>
      {props.draft.files.map((file) => (
        <span key={file.id} class="feedback-chip feedback-file" title={`${file.name} · ${sizeText(file.size)} – sent as it is. ${FILES_LIMIT_TEXT}`}>
          <Icon name="paperclip" size={14} />
          <span class="feedback-file-name">{file.name}</span>
          <span class="feedback-file-size">{sizeText(file.size)}</span>
          <button type="button" class="feedback-file-remove" aria-label={`Remove ${file.name}`} title="Remove" disabled={props.disabled}
            onClick={() => removeFile(file.id)}>
            <Icon name="x" size={10} />
          </button>
        </span>
      ))}
    </>
  );
}

export function CrashRow(props: { draft: FeedbackDraft; disabled: boolean }) {
  const { draft } = props;
  if (!draft.diagnostics) return null;
  return (
    <label class="feedback-check feedback-crash" title={draft.diagnostics.slice(0, 600)}>
      <input type="checkbox" checked={draft.withDiagnostics} disabled={props.disabled}
        onChange={(event) => updateDraft({ withDiagnostics: (event.currentTarget as HTMLInputElement).checked })} />
      {CRASH_LABEL}
    </label>
  );
}
