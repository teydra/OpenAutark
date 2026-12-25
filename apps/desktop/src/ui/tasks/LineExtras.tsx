// The one field's + (review R2.8/R2.4): a click picks files – they go with the new task, on its first log line and its row. While a take
// records or is transcribed the + is the × that cancels it (chat/composer/PlusCancel.tsx). The picked files and kept recordings show as removable chips in the field's one chip row ("Uploading" while one goes up); a recording has "Transcribe again".
// 04.12.2026: the owner removed the field's "task with parts" mode (its mark went); the receiver decides whether a line needs parts.
// 22.12.2026 (owner: "aus Zwischenablage … Bilder"): a picture pasted into the field or files dropped on it go up
// here as well (addLineFiles), the same way a picked file does.
// Owns: the file pick, the upload of pasted and dropped files, and the file chips. Never: sends the line (TaskInput.tsx) or routes it.

import type { Attachment } from '../../shared/model/chat.ts';
import { PlusCancel } from '../chat/composer/PlusCancel.tsx';
import { pickFiles } from '../lib/field/pick-files.ts';
import { toAttachment, uploadFile } from '../lib/files.ts';
import { bridge } from '../lib/platform.ts';
import { toastError } from '../lib/toasts.ts';
import { Icon, Spinner } from '../lib/ui.tsx';
import type { Line } from './page-state.ts';
import type { FieldDictation } from './use-dictation.ts';

/** Uploads picked, pasted or dropped files one by one (`onBusy` +1 / −1 around each: the field's Give waits while any goes up). */
export async function addLineFiles(line: Line, list: File[], onBusy: (delta: number) => void): Promise<void> {
  for (const file of list) {
    onBusy(1);
    try { const up = await uploadFile(file); line.files.value = [...line.files.peek(), up]; } catch (error) { toastError(error, 'Upload failed'); } // the chips as they are now: a file removed meanwhile stays removed
    onBusy(-1);
  }
}

/** The field's +: the file pick, the × while a take runs. */
export function LinePlus(props: { line: Line; mic: FieldDictation; onBusy: (delta: number) => void }) {
  const { line } = props;
  const pickLineFiles = async () => {
    if (!bridge) { void pickFiles({ multiple: true }).then((list) => addLineFiles(line, list, props.onBusy)); return; }
    try {
      const refs = await bridge.files.pick('files');
      if (refs.length) line.files.value = [...line.files.peek(), ...refs.map(toAttachment)];
    } catch (error) { toastError(error, 'Upload failed'); }
  };
  return (
    <PlusCancel class="task-input-plus" label="Add files" iconSize={16} cancel={props.mic.cancel} onClick={() => void pickLineFiles()} />
  );
}

function FileChip(props: { file: Attachment; onRemove: () => void; onAgain?: () => void }) {
  return (
    <span class="task-chip file" title={props.file.name}>
      <Icon name="paperclip" size={12} /><span class="task-chip-text">{props.file.name ?? 'File'}</span>
      {props.onAgain && <button type="button" class="task-chip-x" aria-label="Transcribe again" title="Transcribe again" onClick={props.onAgain}><Icon name="microphone" size={12} /></button>}
      <button type="button" class="task-chip-x" aria-label={`Remove ${props.file.name ?? 'the file'}`} title="Remove" onClick={props.onRemove}>×</button>
    </span>
  );
}

/** The line's files as chips (and "Uploading" while one goes up). `again`: hears a recording once more, its words take its place. */
export function FileChips(props: { line: Line; busy: number; again?: FieldDictation['again'] }) {
  const { line, again } = props;
  return (
    <>
      {line.files.value.map((file, index) => (
        <FileChip key={`${file.fileId}:${index}`} file={file} {...(again && file.mime.startsWith('audio/') ? { onAgain: () => again(file) } : {})} onRemove={() => { line.files.value = line.files.peek().filter((_, at) => at !== index); }} />
      ))}
      {props.busy > 0 && <span class="task-chip"><Spinner size={12} label="" />Uploading</span>}
    </>
  );
}
