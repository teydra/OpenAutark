// The one field's + (review R2.8/R2.4): a click picks files – they go with the new task, on its first log line and its row. While a take
// records or is transcribed the + is the × that cancels it (chat/composer/PlusCancel.tsx). The picked files and kept recordings show as removable chips in the field's one chip row ("Uploading" while one goes up); a recording has "Transcribe again".
// 04.12.2026: the owner removed the field's "task with parts" mode (its mark went); the receiver decides whether a line needs parts.
// 22.12.2026 (owner: "aus Zwischenablage … Bilder"): a picture pasted into the field or files dropped on it go up
// here as well (addLineFiles), the same way a picked file does.
// Owns: the file pick, staging pasted and dropped files, and the file chips. Never: sends the line (TaskInput.tsx) or routes it.

import type { Attachment } from '../../shared/model/chat.ts';
import { PlusCancel } from '../chat/composer/PlusCancel.tsx';
import { pickFiles } from '../lib/field/pick-files.ts';
import { holdChip, isLocalFile, stageFile } from '../lib/local-files.ts';
import { toAttachment, useFileUrl } from '../lib/files.ts';
import { bridge } from '../lib/platform.ts';
import { toastError } from '../lib/toasts.ts';
import { Icon, Spinner } from '../lib/ui.tsx';
import { activeLineSync } from './line-sync.ts';
import { source } from './line-delivery.ts';
import type { Line } from './page-state.ts';
import type { FieldDictation } from './use-dictation.ts';

/** The chip stands before any read or transfer; LineSync owns uploads and retries, even after leaving the page. */
export function addLineFiles(line: Line, list: File[]): void {
  for (const file of list) {
    try {
      if (line.files.peek().length >= 20) throw new Error('A task takes up to 20 files.');
      const chip = stageFile(file);
      line.files.value = [...line.files.peek(), chip];
      void holdChip(chip, () => {
        const files = line.files.peek();
        line.files.value = files.filter((other) => source(other) !== chip.fileId);
        return line.files.peek().length < files.length; // else removed or given meanwhile
      });
    } catch (error) { toastError(error, 'Could not add the file'); }
  }
}

/** The field's +: the file pick, the × while a take runs. */
export function LinePlus(props: { line: Line; mic: FieldDictation; onBusy: (delta: number) => void }) {
  const { line } = props;
  const pickLineFiles = async () => {
    const owner = activeLineSync();
    if (!bridge) { void pickFiles({ multiple: true }).then((list) => { if (owner === activeLineSync()) addLineFiles(line, list); }); return; }
    props.onBusy(1); // the desktop's native picker copies by path
    try {
      const refs = await bridge.files.pick('files');
      if (owner === activeLineSync() && refs.length) line.files.value = [...line.files.peek(), ...refs.map(toAttachment)];
    } catch (error) { toastError(error, 'Upload failed'); } finally { props.onBusy(-1); }
  };
  return (
    <PlusCancel class="task-input-plus" label="Add files" iconSize={16} cancel={props.mic.cancel} onClick={() => void pickLineFiles()} />
  );
}

/** A small picture from this device, including while its draft already has a PC id. */
function ChipIcon({ file }: { file: Attachment }) {
  const url = useFileUrl(file.mime.startsWith('image/') ? source(file) : undefined);
  return url ? <img src={url} alt="" width={18} height={18} style={{ objectFit: 'cover' }} /> : <Icon name="paperclip" size={12} />;
}

export function FileChip(props: { file: Attachment; disabled?: boolean; onRemove: () => void; onAgain?: () => void }) {
  return (
    <span class="task-chip file" title={props.file.name}>
      <ChipIcon file={props.file} /><span class="task-chip-text">{props.file.name ?? 'File'}</span>
      {props.onAgain && <button type="button" class="task-chip-x" aria-label="Transcribe again" title="Transcribe again" onClick={props.onAgain}><Icon name="microphone" size={12} /></button>}
      <button type="button" class="task-chip-x" aria-label={`Remove ${props.file.name ?? 'the file'}`} title="Remove" disabled={props.disabled} onClick={props.onRemove}>×</button>
    </span>
  );
}

/** The line's files as chips (and "Uploading" while one goes up). `again`: hears a recording once more, its words take its place. */
export function FileChips(props: { line: Line; busy: number; again?: FieldDictation['again'] }) {
  const { line, again } = props;
  return (
    <>
      {line.files.value.map((file, index) => (
        <FileChip key={`${file.fileId}:${index}`} file={file} {...(again && !isLocalFile(file.fileId) && file.mime.startsWith('audio/') ? { onAgain: () => again(file) } : {})} onRemove={() => { line.files.value = line.files.peek().filter((_, at) => at !== index); }} />
      ))}
      {props.busy > 0 && <span class="task-chip"><Spinner size={12} label="" />Uploading</span>}
    </>
  );
}
