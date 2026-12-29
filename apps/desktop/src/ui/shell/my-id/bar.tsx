// My ID at the top of the profile menu (ProfileMenu.tsx). 26.12.2026: first the name and the picture, then a small
// QR code, and under it the number as text. Code and number are one button, which shows both large (qr.tsx). They stand below
// the name, so a long name may shorten and never touches the number. While there is no QR code in this build (door.ts qrOn) the
// number stands there alone. Where this device has no My ID to show: what is the case, with its question or button.
// Owns: these parts and the pieces the My ID views share (Back, Show, the older code's row, the two choices, a sentence). Never: which view stands (menu.tsx).

import type { ComponentChildren, RefObject } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import type { MyId } from '../../../shared/model/my-id.ts';
import { Icon } from '../../lib/icons.tsx';
import { Button } from '../../lib/ui.tsx';
import { groupDigits } from '../../settings/connect-text.ts';
import { useSubmit } from '../../settings/controls.tsx';
import { RegistrationNote } from '../LocalProfile.tsx';
import { onPhone, qrOn } from './door.ts';
import { beFirst, loadMyId, myId, myIdQr, qrFailed } from './state.ts';
import { Whose } from './whose.tsx';
import { asksFirst, comesLine, FIRST_HELP, FIRST_QUESTION, givesUp, goneLabel, noticeLine, numberLine, OLD_ROW, TWIN_BUTTON, twinLine } from './words.ts';

/** The window that speaks for this device's key, when it is another one: only there the buttons that sign work. */
export interface Speaker { name?: string; show: () => void }

const TOGETHER = /(My ID(?: \d{3} \d{3} \d{3})?|New numbers|Settings › Devices|Not yours\?|Tap Decline\.|\d+ minutes)/;
/** A sentence whose names and numbers never part at the end of a line. */
export const whole = (line: string, together = TOGETHER): ComponentChildren => line.split(together).map((piece, index) => (index % 2 ? <span key={index} class="my-id-whole">{piece}</span> : piece));

/** Holding down a key is not another digit, paste or press. A fresh press of the same key is fine. */
export function freshKey(event: KeyboardEvent): void {
  if (event.repeat && !onPhone() && (event.key === 'Enter' || event.key.length === 1)) event.preventDefault();
}

export function BackRow(props: { onBack: () => void }) {
  return <button type="button" class="menu-item" onClick={props.onBack}><Icon name="arrow-left" size={18} /><span class="menu-label">Back</span></button>;
}

/** To the open company's own code (company-code.tsx), which an iPhone and an older app ask for. */
export function OldRow(props: { button?: RefObject<HTMLButtonElement>; onPress: () => void }) {
  return <button ref={props.button} type="button" class="menu-item" onClick={props.onPress}><span class="menu-label">{OLD_ROW}</span><Icon name="caret-right" size={14} /></button>;
}

/** Brings the window to the front that can do it. */
export function ShowButton(props: { speaker: Speaker; row?: boolean }) {
  return <Button class="small" role={props.row ? 'menuitem' : undefined} aria-label={props.speaker.name ? `Show ${props.speaker.name}` : 'Show the other window'} onClick={props.speaker.show}>Show</Button>;
}

/** Under the name while there is no number yet: when it comes. */
export function WaitsLine(props: { state: MyId | null }) {
  const line = props.state?.number ? '' : numberLine(props.state);
  return line ? <span class="profile-company my-id-under">{line}</span> : null;
}

/** The small code with the number under it, one button. The code keeps its place while it loads, and has none when it can't come. */
export function MyIdButton(props: { state: MyId | null; button: RefObject<HTMLButtonElement>; onPress: () => void }) {
  if (props.state?.is !== 'in' || !props.state.number) return null;
  const { number } = props.state;
  const code = myIdQr.value;
  const here = code?.number === number ? code : undefined;
  const line = numberLine(props.state);
  return (
    <button ref={props.button} type="button" class={`my-id-show${qrOn.value ? ' coded' : ''}`} aria-label={`${line}. ${qrOn.value && here ? 'Show the QR code large' : 'Show My ID large'}`} onClick={props.onPress}>
      {qrOn.value && (here || !qrFailed.value) && <span class="my-id-small-code">{here && <img src={here.qrDataUrl} alt="" />}</span>}
      <span class="my-id-line-number"><span>My ID</span><span class="my-id-number">{groupDigits(number)}</span></span>
      {!qrOn.value && <Icon name="caret-right" size={14} />}
    </button>
  );
}

/** "Is this your first device?" with its two answers, the same wherever this device begins or changes. Before it, the
 *  question whose the My ID of another profile on this PC is. */
export function Choices(props: { state: MyId; onFirst: () => void; onConnect: () => void }) {
  const form = useSubmit();
  const [apart, setApart] = useState<string[]>([]);
  const unasked = (props.state.others ?? []).filter((id) => !apart.includes(id));
  const yes = () => void form.submit(async () => { if (await beFirst(givesUp(props.state), apart)) props.onFirst(); });
  // A second window can be setting up the first My ID. Its answer belongs to another profile, so it sends no update here.
  useEffect(() => {
    if (!form.error || props.state.incomplete || unasked.length) return;
    const checks = [1_000, 5_000, 15_000].map((ms) => setTimeout(() => void loadMyId(), ms));
    return () => { for (const timer of checks) clearTimeout(timer); };
  }, [form.error, props.state.incomplete, unasked.length]);
  if (props.state.incomplete) {
    const here = props.state.incomplete === 'current';
    const retry = async () => {
      await loadMyId();
      if (myId.peek()?.incomplete) throw new Error('Still unavailable. If this keeps happening, ask for help with your company profiles.');
    };
    return (
      <div class="my-id-choices" role="group" aria-label="Check profiles">
        <p>{here ? 'Autark can’t read this company’s profile.' : 'Autark can’t check every company on this PC for an existing My ID.'}</p>
        <p>You can keep working. {here ? 'Reopen this company' : 'Open each company'}, then try again.</p>
        <Button busy={form.busy} onClick={() => void form.submit(retry)}>Try again</Button>
        {!here && <Button disabled={form.busy} onClick={props.onConnect}>Enter an existing My ID</Button>}
        {form.error && <p class="my-id-error" role="alert">{form.error}</p>}
      </div>
    );
  }
  if (unasked.length) return <Whose key={unasked.join()} others={unasked} onNo={() => setApart([...apart, ...unasked])} onConnect={props.onConnect} />;
  return (
    <div class="my-id-choices" role="group" aria-label={FIRST_QUESTION}>
      <p class="my-id-question">{FIRST_QUESTION}</p>
      {props.state.is === 'ask' && <p class="my-id-small">{FIRST_HELP}</p>}
      <RegistrationNote kind="yes" />
      <Button busy={form.busy} onClick={yes}>Yes</Button>
      <Button disabled={form.busy} onClick={props.onConnect}>No, connect it to my other device</Button>
      {form.error && <p class="my-id-error" role="alert">{form.error}</p>}
    </div>
  );
}

/** Its My ID comes from another own device: which one, and what helps. The first question stays one step behind. */
function Comes(props: { from: NonNullable<MyId['from']>; speaker?: Speaker; onConnect: () => void; onGone: () => void }) {
  const { from, speaker } = props;
  return (
    <>
      <p role="status">{whole(comesLine(from))}</p>
      {speaker ? from.name && <ShowButton speaker={speaker} /> : <>
        {from.there && <Button onClick={props.onConnect}>Type My ID</Button>}
        {from.name && <button type="button" class="my-id-quietly" onClick={props.onGone}>{goneLabel(from.name)}</button>}
      </>}
    </>
  );
}

/** Where My ID would stand while this device shows none. On a device that is in one: only that another own device has a different one. */
export function Notice(props: { state: MyId | null; speaker?: Speaker; onFirst: () => void; onConnect: () => void; onSetUpAgain: () => void; onOther: () => void }) {
  const { state, speaker } = props;
  const form = useSubmit();
  const [gone, setGone] = useState(''); // the device the person says will not come back
  if (!state) return null;
  const joins = !!speaker && !!state.joining;
  if (state.is === 'in' && !joins) {
    return state.twin ? (
      <div class="my-id-notice" role="group" aria-label="My ID">
        <p>{whole(twinLine(state.twin))}</p>
        {speaker ? <ShowButton speaker={speaker} /> : <Button class="small" onClick={props.onOther}>{TWIN_BUTTON}</Button>}
      </div>
    ) : null;
  }
  if (state.is === 'ask' && state.from && !joins && !state.incomplete && (!gone || state.from.name !== gone)) {
    const { from } = state;
    return <div class="my-id-notice" onKeyDownCapture={freshKey} role="group" aria-label="My ID"><Comes from={from} speaker={speaker} onConnect={props.onConnect} onGone={() => setGone(from.name ?? '')} /></div>;
  }
  const line = joins ? 'This device is connecting to your My ID.' : noticeLine(state);
  const asks = !joins && asksFirst(state);
  const open = async () => { await loadMyId(); if (myId.peek()?.is === 'sealed') throw new Error('It still does not open.'); };
  return (
    <div class="my-id-notice" onKeyDownCapture={freshKey} role="group" aria-label="My ID">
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
