// The text field island (lib/field/, Einfach-Runde 2 point 29): the one mic cell of every field that takes dictation – the
// chat composer (36 px) and, `size` small, the Tasks page's input line and the feedback form (before: composer/MicButton.tsx
// and tasks/FieldMic.tsx, the same states twice, and only one of them said why it waits). D13: Dictate → starting (a spinner
// from the tap until the microphone is open) → Stop → transcribing (a spinner); cancelling is the + turned × beside the field
// (composer/PlusCancel.tsx, owner's feedback FCMWNSOZ 20.11.2026). It never takes the focus from the field (mousedown is
// prevented), so a take goes to the field's caret or selection, read at the click (targetOf). Its title says why this page
// gives no text right now (lib/dictation.ts dictationNote); while this device's speech model still downloads ("Speech model
// downloading NN %") every cell stays disabled with that title. `hideWithoutText`: a field that has no place for the reason
// shows no mic where dictation gives no text at all. useDictationField puts the caret after the inserted words.
// Redesign PR 5 (Sara "keep": dictation first): `labelled` – the chat composer's cell says what it does, "Sprechen", and
// while it listens "Fertig" (the words go in); the busy states keep the same box, a spinner beside the word.
// Owns: the cell and the caret hand-over. Never: dictation itself (chat/composer/voice.ts).

import { iosStoreTextOnly } from '../store-text-only.ts';
import type { RefObject } from 'preact';
import { useEffect } from 'preact/hooks';
import { dictationNote } from '../dictation.ts';
import { Icon, IconButton, Spinner } from '../ui.tsx';
import { t } from '../i18n.ts';
import type { DictationTarget } from '../../chat/composer/dictation-insert.ts';
import { dictating, dictationCaret, dictationStarting, transcribing } from '../../chat/composer/voice.ts';

/** The field's caret/selection right now (`focused`: the take goes there, else it is appended). */
export function targetOf(field: HTMLTextAreaElement | null): DictationTarget | undefined {
  if (!field) return undefined;
  return { start: field.selectionStart, end: field.selectionEnd, focused: typeof document !== 'undefined' && document.activeElement === field };
}

/** The mic waits for this device's speech model (its download or unpacking) – nothing could hear a take yet. */
export function waitsForSpeechModel(note: string | undefined): boolean {
  return note?.startsWith('Speech model') === true;
}

export interface MicCellProps {
  /** The draft or field key dictation runs under (a chat id, 'tasks:main', the feedback form's). */
  draftKey: string;
  /** Starts, or stops – the caller knows where the words go. */
  onToggle: () => void;
  size?: 'small';
  disabled?: boolean;
  hideWithoutText?: boolean;
  /** The chat composer: a labelled pill ("Sprechen" / "Fertig") instead of the bare icon. */
  labelled?: boolean;
}

export function MicCell(props: MicCellProps) {
  if (iosStoreTextOnly()) return null;
  const key = props.draftKey;
  const small = props.size === 'small';
  const busy = transcribing.value.has(key) ? 'Transcribing dictation' : dictationStarting.value === key ? 'Starting dictation' : '';
  if (busy && props.labelled) return <button type="button" class="mic-pill dictation-busy" aria-label={busy} title={busy} disabled><Spinner size={16} label={busy} /><span>{t('composer.dictate')}</span></button>;
  if (busy) return <button type="button" class={`icon-button${small ? ' small' : ''} dictation-busy`} aria-label={busy} title={busy} disabled><Spinner size={small ? 14 : 16} label={busy} /></button>;
  const active = dictating.value === key;
  const note = active ? undefined : dictationNote();
  const loading = waitsForSpeechModel(note);
  if (props.hideWithoutText && note && !loading) return null;
  const label = active ? 'Stop dictation' : 'Dictate';
  if (props.labelled) {
    const word = t(active ? 'composer.dictateDone' : 'composer.dictate');
    return (
      <button type="button" class={`mic-pill${active ? ' selected' : ''}`} aria-pressed={active} aria-label={word}
        title={note ?? t(active ? 'composer.dictateDoneTitle' : 'composer.dictateTitle')} disabled={props.disabled || loading}
        onMouseDown={(event) => event.preventDefault()} // the field keeps its focus and caret
        onClick={props.onToggle}>
        <Icon name={active ? 'stop' : 'microphone'} size={16} /><span>{word}</span>
      </button>
    );
  }
  return (
    <IconButton icon={active ? 'stop' : 'microphone'} {...(small ? { size: 'small' as const } : {})} label={label} pressed={active}
      title={note ?? label} disabled={props.disabled || loading}
      onMouseDown={(event) => event.preventDefault()} // the field keeps its focus and caret
      onClick={props.onToggle} />
  );
}

/** After a take went into this draft: the caret after its words (when the field still has the focus). */
export function useDictationField(key: string, field: RefObject<HTMLTextAreaElement>, onCaret?: (caret: number) => void): void {
  const placed = dictationCaret.value;
  useEffect(() => {
    if (!placed || placed.conversationId !== key) return;
    const frame = requestAnimationFrame(() => {
      const area = field.current;
      if (!area || document.activeElement !== area) return;
      const caret = Math.min(placed.caret, area.value.length);
      area.setSelectionRange(caret, caret);
      onCaret?.(caret);
    });
    return () => cancelAnimationFrame(frame);
  }, [placed?.seq]);
}
