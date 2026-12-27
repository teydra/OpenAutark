// My ID in the bar of the profile menu (ProfileMenu.tsx): the number under the name, the small QR code before the gear, and,
// where this device has no My ID to show, what is the case with its question or button. The name may shorten, the number goes
// onto a line of its own instead, and the QR code and the gear never change.
// Owns: these parts and the pieces the My ID views share (Back, Show, the two choices, a sentence). Never: which view stands (menu.tsx).

import type { ComponentChildren, RefObject } from 'preact';
import type { MyId } from '../../../shared/model/my-id.ts';
import { Icon } from '../../lib/icons.tsx';
import { Button } from '../../lib/ui.tsx';
import { useSubmit } from '../../settings/controls.tsx';
import { beFirst, loadMyId, myId, myIdQr } from './state.ts';
import { asksFirst, FIRST_QUESTION, givesUp, noticeLine, numberLine } from './words.ts';

/** The window that speaks for this device's key, when it is another one: only there the buttons that sign work. */
export interface Speaker { name?: string; show: () => void }

const TOGETHER = /(My ID(?: \d{3} \d{3} \d{3})?|New numbers|Settings › Devices|Not yours\?|Tap Decline\.|\d+ minutes)/;
/** A sentence whose names and numbers never part at the end of a line. */
export const whole = (line: string, together = TOGETHER): ComponentChildren => line.split(together).map((piece, index) => (index % 2 ? <span key={index} class="my-id-whole">{piece}</span> : piece));

export function BackRow(props: { onBack: () => void }) {
  return <button type="button" class="menu-item" onClick={props.onBack}><Icon name="arrow-left" size={18} /><span class="menu-label">Back</span></button>;
}

/** Brings the window to the front that can do it. */
export function ShowButton(props: { speaker: Speaker; row?: boolean }) {
  return <Button class="small" role={props.row ? 'menuitem' : undefined} aria-label={props.speaker.name ? `Show ${props.speaker.name}` : 'Show the other window'} onClick={props.speaker.show}>Show</Button>;
}

export function NumberLine(props: { state: MyId | null }) {
  const line = numberLine(props.state);
  return line ? <span class="profile-company my-id-under">{whole(line, /(\d.*)/)}</span> : null;
}

/** The small code: a press shows it large, another one closes it. It keeps its place while the code loads. */
export function QrButton(props: { state: MyId | null; button: RefObject<HTMLButtonElement>; pressed: boolean; onPress: () => void }) {
  if (props.state?.is !== 'in' || !props.state.number) return null;
  const code = myIdQr.value;
  const label = props.pressed ? 'Close the QR code' : 'Show the QR code of My ID';
  return (
    <button ref={props.button} type="button" class="my-id-qr" aria-label={label} title={label} aria-expanded={props.pressed} onClick={props.onPress}>
      {code && code.number === props.state.number && <img src={code.qrDataUrl} alt="" width={40} height={40} />}
    </button>
  );
}

/** "Is this your first device?" with its two answers, the same wherever this device begins or changes. */
export function Choices(props: { state: MyId; onFirst: () => void; onConnect: () => void }) {
  const form = useSubmit();
  const yes = () => void form.submit(async () => { await beFirst(givesUp(props.state)); props.onFirst(); });
  return (
    <div class="my-id-choices" role="group" aria-label={FIRST_QUESTION}>
      <p class="my-id-question">{FIRST_QUESTION}</p>
      <Button busy={form.busy} onClick={yes}>Yes</Button>
      <Button disabled={form.busy} onClick={props.onConnect}>No, connect it to my other device</Button>
      {form.error && <p class="my-id-error" role="alert">{form.error}</p>}
    </div>
  );
}

/** Where My ID would stand while this device shows none; nothing on a device that is in one. */
export function Notice(props: { state: MyId | null; speaker?: Speaker; onFirst: () => void; onConnect: () => void; onSetUpAgain: () => void }) {
  const { state, speaker } = props;
  const form = useSubmit();
  if (!state) return null;
  const joins = !!speaker && !!state.joining;
  if (state.is === 'in' && !joins) return null;
  const line = joins ? 'This device is connecting to your My ID.' : noticeLine(state);
  const asks = !joins && asksFirst(state);
  const open = async () => { await loadMyId(); if (myId.peek()?.is === 'sealed') throw new Error('It still does not open.'); };
  return (
    <div class="my-id-notice" role="group" aria-label="My ID">
      {line && <p>{whole(line)}</p>}
      {speaker && <>{asks && <p class="my-id-question">{FIRST_QUESTION}</p>}{(joins || asks || state.is === 'sealed') && <ShowButton speaker={speaker} />}</>}
      {!speaker && asks && <Choices state={state} onFirst={props.onFirst} onConnect={props.onConnect} />}
      {!speaker && state.is === 'sealed' && (
        <div class="my-id-sealed">
          <Button class="small" busy={form.busy} onClick={() => void form.submit(open)}>Try again</Button>
          <button type="button" class="my-id-quietly" onClick={props.onSetUpAgain}>Set up again</button>
        </div>
      )}
      {!speaker && state.is === 'sealed' && form.error && <p class="my-id-error" role="alert">{form.error}</p>}
    </div>
  );
}
