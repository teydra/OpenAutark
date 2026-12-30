// The one field a question is answered in by hand: type, speak or attach (Stanislaus, 30.12.2026: "text field with mic and
// attachments"). A form with a single text field and a choice's "Other" are this field, in the chat and in the Tasks list
// alike. Enter sends on the PC, Shift+Enter starts a new line; sending while it dictates waits for the words.
// Owns: the field, its draft (words `<draftKey>.note`, files `<draftKey>.files`) and its markup. Never: what an answer looks
// like (Form.tsx, Choice.tsx) or the way it is sent (AskBlock.tsx).

import { useEffect, useRef, useState } from 'preact/hooks';
import type { Attachment } from '../../../shared/model/chat.ts';
import { holdField } from '../../chat/composer/take-targets.ts';
import { PlusCancel } from '../../chat/composer/PlusCancel.tsx';
import { useAutoHeight } from '../../lib/field/auto-height.ts';
import { MicCell } from '../../lib/field/MicCell.tsx';
import { pickFiles } from '../../lib/field/pick-files.ts';
import { uploadFile } from '../../lib/files.ts';
import { isMobile } from '../../lib/store.ts';
import { toastError } from '../../lib/toasts.ts';
import { IconButton, Spinner } from '../../lib/ui.tsx';
import { FileChip } from '../../tasks/LineExtras.tsx';
import { useFieldDictation, type FieldDictation } from '../../tasks/use-dictation.ts';
import { joinSaid } from '../../tasks/when-text.ts';
import { useDraft } from './use-draft.ts';

/** What was given: the words, and the files as an answer carries them (none: no keys). */
export interface Given { text: string; files?: { files: string[]; names: string[] } }

export interface Answering {
  key: string;
  text: string;
  setText: (text: string) => void;
  files: Attachment[];
  add: (files: File[]) => void;
  remove: (file: Attachment) => void;
  mic: FieldDictation;
  uploading: boolean;
  /** Something is there to send (words still being said count) and no file is on its way. */
  ready: boolean;
  /** The words, with those still being heard, and the files; undefined when there is nothing. */
  take: () => Promise<Given | undefined>;
}

const MAX_FILES = 20; // what an answer carries (runtime/tasks/answer-files.ts)

/** `optional`: nothing is an answer too. */
export function useAnswering(draftKey: string, initial = '', optional = false): Answering {
  const key = `${draftKey}.note`;
  const [text, keepText] = useDraft(key, initial);
  const [files, keepFiles] = useDraft<Attachment[]>(`${draftKey}.files`, []);
  const [uploads, setUploads] = useState(0);
  const now = useRef({ text, files }); // words and files arrive after the render that asked for them
  const setText = (next: string) => { now.current.text = next; keepText(next); };
  const setFiles = (next: Attachment[]) => { now.current.files = next; keepFiles(next); };
  const mic = useFieldDictation(key, (said) => setText(joinSaid(now.current.text, said)));
  const addOne = async (file: File) => {
    setUploads((count) => count + 1);
    try {
      const stored = await uploadFile(file, file.name);
      if (now.current.files.length >= MAX_FILES) throw new Error(`An answer takes up to ${MAX_FILES} files.`);
      setFiles([...now.current.files, stored]);
    } catch (error) { toastError(error, 'Could not add the file'); } finally { setUploads((count) => count - 1); }
  };
  return {
    key, text, setText, files, mic,
    add: (list) => { for (const file of list) void addOne(file); },
    remove: (file) => setFiles(now.current.files.filter((other) => other !== file)),
    uploading: uploads > 0,
    ready: uploads === 0 && (optional || Boolean(text.trim()) || files.length > 0 || mic.active || mic.transcribing),
    take: async () => {
      const said = await mic.settle();
      if (said) setText(joinSaid(now.current.text, said));
      const words = now.current.text.trim();
      const sent = now.current.files;
      if (!optional && !words && !sent.length) return undefined;
      return { text: words, ...(sent.length ? { files: { files: sent.map((file) => file.fileId), names: sent.map((file) => file.name ?? 'File') } } : {}) };
    },
  };
}

/** `onSend` absent: the block has a Send of its own (a choice of several). */
export function AnswerField(props: { field: Answering; label: string; placeholder?: string; busy: boolean; sendLabel?: string; onSend?: (given: Given) => void }) {
  const { field, busy, onSend } = props;
  const { mic } = field;
  const box = useRef<HTMLTextAreaElement>(null);
  const [dragOver, setDragOver] = useState(false);
  useAutoHeight(box, [field.text], 160);
  useEffect(() => (box.current ? holdField(field.key, box.current) : undefined), [field.key]);
  const send = async () => {
    if (!onSend || busy || !field.ready) return;
    const given = await field.take();
    if (given) onSend(given);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape' && mic.cancel) { event.preventDefault(); event.stopPropagation(); mic.cancel.run(); return; }
    if (onSend && event.key === 'Enter' && !event.shiftKey && !event.isComposing && !isMobile.value) { event.preventDefault(); void send(); }
  };
  const addFrom = (event: Event, data: DataTransfer | null) => {
    const list = [...(data?.files ?? [])];
    if (!list.length) return; // words land in the field as usual
    event.preventDefault();
    if (!busy) field.add(list);
  };
  return (
    <form class={`task-input answer-field${dragOver ? ' drag-over' : ''}`} onSubmit={(event) => { event.preventDefault(); void send(); }}
      onDragOver={(event) => { if (event.dataTransfer?.types.includes('Files')) { event.preventDefault(); setDragOver(true); } }}
      onDragLeave={() => setDragOver(false)} onDrop={(event) => { setDragOver(false); addFrom(event, event.dataTransfer); }}>
      <div class="task-input-row">
        <PlusCancel class="task-input-plus" label="Add files" iconSize={16} cancel={mic.cancel} disabled={busy}
          onClick={() => void pickFiles({ multiple: true }).then(field.add)} />
        <div class="task-input-box">
          <textarea ref={box} class="task-input-field" rows={1} value={field.text} disabled={busy} aria-label={props.label}
            placeholder={mic.active ? 'Listening…' : props.placeholder ?? props.label}
            onInput={(event) => field.setText((event.currentTarget as HTMLTextAreaElement).value)}
            onKeyDown={onKeyDown} onPaste={(event) => addFrom(event, event.clipboardData)} />
        </div>
        <MicCell draftKey={field.key} size="small" hideWithoutText disabled={busy} onToggle={() => void mic.toggle()} />
        {onSend && <IconButton icon="arrow-up" size="small" type="submit" class="task-input-go" label={props.sendLabel || 'Send'} disabled={busy || !field.ready} />}
      </div>
      {(field.files.length > 0 || field.uploading) && (
        <div class="task-input-chips">
          {field.files.map((file) => <FileChip key={file.fileId} file={file} disabled={busy} onRemove={() => field.remove(file)} />)}
          {field.uploading && <span class="task-chip"><Spinner size={12} label="" />Uploading</span>}
        </div>
      )}
    </form>
  );
}
