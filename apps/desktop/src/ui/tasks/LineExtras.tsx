// The one field's + (review R2.8/R2.4; rebuild tasks P5, 30.11.2026: whom a line goes to is the receiver chip now –
// RecipientMenu.tsx): a click picks files – they go with the new task, on its first log line and its row. While a take
// records or is transcribed the + is the × that cancels it (chat/composer/PlusCancel.tsx); in quest mode it is only a mark
// beside the field. The picked files show as removable chips in the field's one chip row ("Uploading…" while one goes up).
// Owns: the file pick and the file chips. Never: sends the line (TaskInput.tsx) or routes it.

import { useRef } from 'preact/hooks';
import type { Attachment } from '../../shared/model/chat.ts';
import { PlusCancel } from '../chat/composer/PlusCancel.tsx';
import { toAttachment, uploadFile } from '../lib/files.ts';
import { bridge } from '../lib/platform.ts';
import { toastError } from '../lib/toasts.ts';
import { Icon } from '../lib/ui.tsx';
import type { Line } from './page-state.ts';
import type { FieldDictation } from './use-dictation.ts';

/** Uploads the picked files one by one (`onBusy` +1 / −1 around each: the field's Add waits while any goes up). */
async function addFiles(line: Line, list: File[], onBusy: (delta: number) => void): Promise<void> {
  for (const file of list) {
    onBusy(1);
    try { line.files.value = [...line.files.peek(), await uploadFile(file)]; } catch (error) { toastError(error, 'Upload failed'); }
    onBusy(-1);
  }
}

/** The field's +: the file pick, a mark in quest mode, the × while a take runs. */
export function LinePlus(props: { line: Line; mic: FieldDictation; field: { current: HTMLElement | null }; questMode: boolean; onBusy: (delta: number) => void }) {
  const { line } = props;
  const input = useRef<HTMLInputElement>(null);
  if (props.questMode) return <PlusCancel mark cancel={props.mic.cancel} label="New task with parts" class="task-input-plus" iconSize={16} onClick={() => props.field.current?.focus()} />;
  const pickFiles = async () => {
    if (!bridge) { input.current?.click(); return; }
    try {
      const refs = await bridge.files.pick('files');
      if (refs.length) line.files.value = [...line.files.peek(), ...refs.map(toAttachment)];
    } catch (error) { toastError(error, 'Upload failed'); }
  };
  return (
    <>
      <PlusCancel class="task-input-plus" label="Add files" iconSize={16} cancel={props.mic.cancel} onClick={() => void pickFiles()} />
      <input ref={input} type="file" multiple hidden onChange={(event) => {
        const el = event.currentTarget as HTMLInputElement;
        void addFiles(line, [...(el.files ?? [])], props.onBusy);
        el.value = '';
      }} />
    </>
  );
}

function FileChip(props: { file: Attachment; onRemove: () => void }) {
  return (
    <span class="task-chip file" title={props.file.name}>
      <Icon name="paperclip" size={12} /><span class="task-chip-text">{props.file.name ?? 'File'}</span>
      <button type="button" class="task-chip-x" aria-label={`Remove ${props.file.name ?? 'the file'}`} title="Remove" onClick={props.onRemove}>×</button>
    </span>
  );
}

/** The picked files as chips (and "Uploading…" while one goes up). */
export function FileChips(props: { line: Line; busy: number }) {
  const { line } = props;
  return (
    <>
      {line.files.value.map((file, index) => (
        <FileChip key={`${file.fileId}:${index}`} file={file} onRemove={() => { line.files.value = line.files.peek().filter((_, at) => at !== index); }} />
      ))}
      {props.busy > 0 && <span class="task-chip">Uploading…</span>}
    </>
  );
}
