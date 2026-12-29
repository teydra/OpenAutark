// A new device asks (design 1.4): its four numbers are typed here, on a device that is in, two for one with an older version. The
// boxes go by themselves after the last digit, and a wrong one can be typed again while tries are left. Cancel takes back only an entry still waiting for a try. Escape and Back leave it open – only Decline
// says no. Nothing the new device sent stands here: a stranger can ask too, and could write "PC, code 48" into a name.
// Owns: the view of a request and its line in the menu. Never: a name before the digits were proved, a second try by itself.

import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { MyIdAsking, MyIdEntered } from '../../../shared/model/my-id.ts';
import { Icon } from '../../lib/icons.tsx';
import { errorText } from '../../lib/rpc-error.ts';
import { Button } from '../../lib/ui.tsx';
import { useSubmit } from '../../settings/controls.tsx';
import { ShowButton, whole } from './bar.tsx';
import type { Speaker } from './bar.tsx';
import { plainDigits } from './digits.ts';
import { askMyId, onPhone, ownPad } from './door.ts';
import { PhonePad } from './pad.tsx';
import { andLoad, myId } from './state.ts';
import { askElsewhere, askTitle, codeHelps, enteredLine, enterLine, NOT_YOURS, tooMany } from './words.ts';

/** What of a request the menu keeps while it is answered: how many, which kind, and how it is answered. */
export type Asked = Pick<MyIdAsking, 'count' | 'kind' | 'digits' | 'tap'>;

/** Four large digits, or the two of an older version, in one field: typed, pasted or read out by a screen reader as one. */
export function DigitBoxes(props: { value: string; places: number; label: string; busy?: boolean; onType?: (digits: string) => void }) {
  const boxes = Array.from({ length: props.places }, (_, place) => <span key={place} class={`my-id-digit${props.onType && !props.busy && props.value.length === place ? ' next' : ''}`} aria-hidden="true">{props.value[place] ?? ''}</span>);
  if (!props.onType) return <div data-first tabIndex={-1} class="my-id-digits" role="img" aria-label={`${props.label}: ${[...props.value].join(' ')}`}>{boxes}</div>;
  return (
    <label class="my-id-digits" aria-busy={props.busy || undefined}>
      <input data-first inputMode="numeric" autoComplete="off" enterKeyHint="done" aria-label={props.label} value={props.value} readOnly={props.busy}
        onInput={(event) => { const field = event.currentTarget; const digits = plainDigits(field.value).replace(/\D/g, '').slice(0, props.places); field.value = digits; props.onType!(digits); }} />
      {boxes}
    </label>
  );
}

/** A late reply belongs to this wait alone, not to the next button that takes its place. */
function CancelWait({ waiting, onPress }: { waiting: string; onPress: () => void }) {
  const cancel = useSubmit();
  return <>
    {cancel.error && <p class="my-id-error" role="alert">{whole(cancel.error)}</p>}
    <Button busy={cancel.busy} onClick={() => void cancel.submit(async () => {
      onPress();
      await andLoad(askMyId('myId.cancel', { waiting }));
    })}>Cancel</Button>
  </>;
}

export function AskView(props: { asking?: MyIdAsking; asked: Asked; onAdded: (device: string) => void; onLeave: () => void; onQr?: () => void }) {
  const { asking, asked } = props;
  const four = asked.digits;
  const places = four ?? 2;
  const [typed, setTyped] = useState('');
  // The picture can arrive or go away while an answer stands. Keep the result, not a sentence about the previous picture.
  const [said, setSaid] = useState<string | Extract<MyIdEntered, { no: string }>>('');
  const active = useRef<{ withdrawn: boolean } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const decline = useSubmit();
  const { group, waiting, checking } = asking?.entry ?? {};
  const busy = submitting || !!waiting || !!checking;
  // Without an entry there is nothing to type for: the app's own keys would be dead. An app without them names no entry.
  const unavailable = (!onPhone() || ownPad()) && !group;
  // Also check the state at the instant a reply arrives: the replacement may not have drawn yet.
  const current = () => {
    const now = myId.peek();
    return onPhone() || (!!now && !now.elsewhere && (!now.asking || (now.asking.entry?.group === group && now.asking.scanned === asking?.scanned)));
  };
  useLayoutEffect(() => () => { active.current = null; }, []);
  const until = asking?.until;
  // A scan needs all digits afresh, even when it arrived between keystrokes or before the previous answer.
  useLayoutEffect(() => {
    if (!asking) return;
    // A replacement may take input while the old reply is in flight. No replacement: keep its result.
    active.current = null;
    setSubmitting(false);
    setTyped(''); setSaid(''); decline.clear();
  }, [group, asking?.scanned]);
  useLayoutEffect(() => {
    if (!onPhone() && !submitting && (asking?.full || waiting || checking || !group)) setTyped('');
  }, [asking?.full, waiting, checking, group, submitting]);
  useEffect(() => { if (until) setSaid(''); }, [until]); // another request: what was said belonged to the last one
  const still = !!asking || !!said || submitting || decline.busy;
  useEffect(() => { if (!still && current()) props.onLeave(); }, [still]); // answered on another device, or its time is over
  const type = async (digits: string) => {
    if (busy || active.current || digits === typed || unavailable) return;
    if (!onPhone()) {
      const live = myId.peek()?.asking;
      if (!current() || !live || live.full || live.entry?.waiting || live.entry?.checking) return;
    }
    setTyped(digits); setSaid(''); decline.clear();
    if (digits.length !== places) return;
    const entry = { withdrawn: false };
    active.current = entry;
    setSubmitting(true);
    try {
      const came = await andLoad(askMyId('myId.enter', { digits, ...(group ? { group } : {}) }));
      if (active.current !== entry || !current()) return;
      if ('ok' in came) props.onAdded(came.device);
      else if (came.no !== 'none' || !entry.withdrawn) setSaid({ no: came.no, ...(came.left ? { left: came.left } : {}) });
    } catch (cause) {
      if (active.current === entry && current()) setSaid(errorText(cause));
    } finally {
      if (active.current === entry) {
        active.current = null;
        setSubmitting(false);
        setTyped('');
      }
    }
  };
  const full = !busy && asking?.full;
  const many = tooMany(asked.kind, !!props.onQr, four);
  const line = typeof said === 'string' ? said : enteredLine(said, asked.kind, !!props.onQr, four);
  const suggestsScan = typeof said !== 'string' && (said.no === 'scan' || said.no === 'full');
  const problem = (full && suggestsScan ? '' : line) || decline.error;
  return (
    <div class="my-id-ask">
      {full ? <p class="my-id-lead">{whole(many)}</p>
        : unavailable && !submitting ? asking && <p class="my-id-lead">This request can’t be answered here. Reopen My ID on the device that received it.</p> : <>
        <p class="my-id-lead" role="status">{busy ? 'Checking…' : enterLine(asked)}</p>
        {ownPad() ? group && <PhonePad mode="enter" group={group} places={places} busy={busy} press={(_, digits) => void type(digits)} />
          : <DigitBoxes value={typed} places={places} label={four ? 'The four numbers' : 'The two numbers'} busy={busy} onType={type} />}
      </>}
      <p class="my-id-error" role="alert">{whole(problem)}</p>
      {!busy && (full || suggestsScan) && codeHelps(asked.kind, four) && props.onQr && <Button onClick={props.onQr}>Open the QR code</Button>}
      {!busy && !unavailable && <p class="my-id-small">{whole(NOT_YOURS)}</p>}
      {waiting ? <CancelWait key={waiting} waiting={waiting} onPress={() => { if (active.current) active.current.withdrawn = true; }} />
        : !unavailable && <Button busy={decline.busy} disabled={busy} onClick={() => void decline.submit(async () => {
          await andLoad(askMyId('myId.decline'));
          if (current()) props.onLeave();
        })}>Decline</Button>}
    </div>
  );
}

/** One line in the menu while a new device asks: it opens the request, or brings the window to the front that can answer it. */
export function AskRow(props: { asking: MyIdAsking; speaker?: Speaker; onOpen: () => void }) {
  const icon = props.asking.kind === 'phone' ? 'device-mobile' : 'monitor';
  if (props.speaker) {
    return <div class="my-id-row"><Icon name={icon} size={18} /><span>{askElsewhere(props.asking)}</span><ShowButton speaker={props.speaker} row /></div>;
  }
  return <button type="button" role="menuitem" class="menu-item my-id-asks" onClick={props.onOpen}><Icon name={icon} size={18} /><span class="menu-label">{askTitle(props.asking)}</span><Icon name="caret-right" size={14} /></button>;
}
