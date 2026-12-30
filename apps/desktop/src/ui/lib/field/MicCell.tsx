// The text field island (lib/field/, Einfach-Runde 2 point 29): the one mic cell of every field that takes dictation – the
// chat composer (36 px) and, `size` small, the Tasks page's input line and the feedback form (before: composer/MicButton.tsx
// and tasks/FieldMic.tsx, the same states twice, and only one of them said why it waits). D13: Dictate → starting (a spinner
// from the tap until the microphone is open) → Stop → transcribing (a spinner); cancelling is the + turned × beside the field
// (composer/PlusCancel.tsx, owner's feedback FCMWNSOZ 20.11.2026). It never takes the focus from the field (mousedown is
// prevented), so a take goes to the field's caret or selection, read at the click (targetOf). Its title says why this page
// gives no text right now (lib/dictation.ts dictationNote); while this device's speech model still downloads ("Speech model
// downloading NN %") every cell stays disabled with that title. `hideWithoutText`: a field that has no place for the reason
// shows no mic where dictation gives no text at all. useDictationField puts the caret after the inserted words.
// `onHoldEnd` (the chat composer with an empty field, owner's wish 20.12.2026 "press and hold records, release sends"):
// the take starts at the press; let go after HOLD_MS and it goes out (a voice message); a short tap leaves it recording
// (Stop or Send end it), and so do a finger slid away or a cancelled touch. Keyboard activation still toggles. While
// held, no long-press menu opens anywhere (21.12.2026: Send's, which slides under the finger). A second tap within
// DOUBLE_TAP_MS of a take's start (a double tap) neither stops it here nor sends it from Send (justStarted).
// Owns: the cell, its hold gesture and the caret hand-over. Never: dictation itself (chat/composer/voice.ts).

import { iosStoreTextOnly } from '../store-text-only.ts';
import type { RefObject } from 'preact';
import { useEffect } from 'preact/hooks';
import { dictationNote } from '../dictation.ts';
import { IconButton, Spinner } from '../ui.tsx';
import type { DictationTarget } from '../../chat/composer/dictation-insert.ts';
import { holdField } from '../../chat/composer/take-targets.ts';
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

/** Held at least this long, letting go sends the take; shorter is a tap (the take keeps recording). */
export const HOLD_MS = 350;
/** A finger slid this far from the mic before letting go keeps the take (it is not sent). */
export const HOLD_SLIDE_PX = 48;

export interface MicCellProps {
  /** The draft or field key dictation runs under (a chat id, 'tasks:main', the feedback form's). */
  draftKey: string;
  /** Starts, or stops – the caller knows where the words go (a start may return its promise). */
  onToggle: () => unknown;
  size?: 'small';
  disabled?: boolean;
  hideWithoutText?: boolean;
  /** The chat composer with nothing to send: the mic stands in Send's place, in its filled round look. */
  inSendPlace?: boolean;
  /** Press and hold records, letting go calls this (the composer's Send); without it the cell only toggles. */
  onHoldEnd?: (() => void) | undefined;
}

/** The click that follows a press the cell already handled (it started the take) does nothing more. */
let handledPress: { key: string; until: number } | null = null;

/** Whether a press held `heldMs` and let go `slidPx` from where it began sends the take. */
export function holdSends(heldMs: number, slidPx: number, cancelled = false): boolean {
  return !cancelled && heldMs >= HOLD_MS && slidPx < HOLD_SLIDE_PX;
}

/** After letting go, a long press's late `contextmenu` is still the hold's for this long. */
export const MENU_GRACE_MS = 500;

/** A tap this soon after the one that started the take is the same gesture's second tap: it neither stops nor sends.
 *  Counted from the first tap's release (a click without a press: from the click); Android's double tap allows 300 ms
 *  between the taps, 500 covers it with the second touch's own time. */
export const DOUBLE_TAP_MS = 500;
let startedTake: { key: string; at: number } | null = null;

/** 21.12.2026 (owner, S23): a fast double tap started the take and its second tap ended it at once ("Nothing heard"). */
export function justStarted(key: string, now = Date.now()): boolean {
  return startedTake?.key === key && now - startedTake.at < DOUBLE_TAP_MS;
}

function startHold(event: PointerEvent, key: string, start: () => unknown, end: () => void): void {
  if (event.button !== 0 || !event.isPrimary) return;
  // The take turns this button into a disabled spinner before the mousedown comes, so the cell's own handler for that no longer
  // hears it, and the empty field lost its caret: whoever typed on after speaking typed into nothing.
  if (event.pointerType === 'mouse') event.preventDefault();
  // How long the finger rested is asked of the events themselves: the start of a take keeps a slow phone's page busy, the "up" is
  // heard late, and by the page's clock a short tap would be a hold that sends (23.12.2026).
  const down = { at: event.timeStamp, x: event.clientX, y: event.clientY };
  // 21.12.2026 (owner, S23): the take makes the draft sendable, so Send slides into the mic's place under the finger, and
  // Android hands the long press's contextmenu to it – its "Send as important" sheet opened mid-hold and took the finger.
  // No menu while held: on the window, capture, before any element's own handler (each hold its own, a quick second
  // hold's is never removed by the first one's grace).
  const noMenu = (menu: Event) => { menu.preventDefault(); menu.stopPropagation(); };
  window.addEventListener('contextmenu', noMenu, true);
  startedTake = { key, at: Date.now() };
  const started = Promise.resolve(start());
  handledPress = { key, until: Number.POSITIVE_INFINITY };
  // On the window: while the microphone opens the cell is a spinner, and a finger may slide off the button.
  const release = (up: PointerEvent) => {
    if (up.pointerId !== event.pointerId) return;
    window.removeEventListener('pointerup', release);
    window.removeEventListener('pointercancel', release);
    setTimeout(() => window.removeEventListener('contextmenu', noMenu, true), MENU_GRACE_MS);
    handledPress = { key, until: Date.now() + 500 };
    const heldMs = up.timeStamp - down.at;
    if (heldMs < HOLD_MS) startedTake = { key, at: Date.now() }; // a tap: a double tap's second one counts from here
    const slid = Math.hypot(up.clientX - down.x, up.clientY - down.y);
    if (!holdSends(heldMs, slid, up.type === 'pointercancel')) return;
    void started.then(() => { if (dictating.peek() === key) end(); });
  };
  window.addEventListener('pointerup', release);
  window.addEventListener('pointercancel', release);
}

export function MicCell(props: MicCellProps) {
  if (iosStoreTextOnly()) return null;
  const key = props.draftKey;
  const small = props.size === 'small';
  const busy = transcribing.value.has(key) ? 'Transcribing dictation' : dictationStarting.value === key ? 'Starting dictation' : '';
  const place = props.inSendPlace ? ' in-send-place' : '';
  if (busy) return <button type="button" class={`icon-button${small ? ' small' : ''} dictation-busy${place}`} aria-label={busy} title={busy} disabled><Spinner size={small ? 14 : 16} label={busy} /></button>;
  const active = dictating.value === key;
  const note = active ? undefined : dictationNote();
  const loading = waitsForSpeechModel(note);
  if (props.hideWithoutText && note && !loading) return null;
  const label = active ? 'Stop dictation' : 'Dictate';
  const end = props.onHoldEnd;
  // While held the composer re-renders without onHoldEnd (the field is no longer empty): the press keeps its look.
  const held = handledPress?.key === key && Date.now() < handledPress.until;
  return (
    <IconButton icon={active ? 'stop' : 'microphone'} {...(small ? { size: 'small' as const } : {})} label={label} pressed={active}
      class={`${place.trim()}${end || held ? ' mic-hold' : ''}`.trim()}
      title={note ?? label} disabled={props.disabled || loading}
      onMouseDown={(event) => event.preventDefault()} // the field keeps its focus and caret
      onPointerDown={end && !active ? (event) => startHold(event, key, props.onToggle, end) : undefined}
      onContextMenu={end || held ? (event) => event.preventDefault() : undefined} // a long press is the hold, not a menu
      onClick={() => {
        const press = handledPress;
        handledPress = null;
        if (press?.key === key && Date.now() < press.until) return; // the press already started the take
        if (active && justStarted(key)) return; // a double tap's second tap: the take keeps recording
        if (!active) startedTake = { key, at: Date.now() };
        void props.onToggle();
      }} />
  );
}

/** After a take went into this draft: the caret after its words (when the field still has the focus). */
export function useDictationField(key: string, field: RefObject<HTMLTextAreaElement>, onCaret?: (caret: number) => void): void {
  const placed = dictationCaret.value;
  useEffect(() => (field.current ? holdField(key, field.current) : undefined), [key]);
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
