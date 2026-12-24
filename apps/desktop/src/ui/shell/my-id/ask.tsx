// A new device asks (design 1.4): its two numbers are typed here, on a device that is in. The boxes go by themselves after the
// second digit; a wrong pair empties them and says what to do on the new device. Escape and Back leave it open – only Decline
// says no. Nothing the new device sent stands here: a stranger can ask too, and could write "PC, code 48" into a name.
// Owns: the view of a request and its line in the menu. Never: a name before the digits were proved, a second try by itself.

import { useEffect, useRef, useState } from 'preact/hooks';
import type { MyIdAsking } from '../../../shared/model/my-id.ts';
import { Icon } from '../../lib/icons.tsx';
import { Button } from '../../lib/ui.tsx';
import { useSubmit } from '../../settings/controls.tsx';
import { ShowButton, whole } from './bar.tsx';
import type { Speaker } from './bar.tsx';
import { plainDigits } from './digits.ts';
import { askMyId } from './door.ts';
import { andLoad } from './state.ts';
import { askElsewhere, askTitle, enteredLine, enterLine, NOT_YOURS, tooMany } from './words.ts';

/** What of a request the menu keeps while it is answered: how many and which kind. */
export type Asked = Pick<MyIdAsking, 'count' | 'kind'>;

/** Two large digits, one field: typed, pasted or read out by a screen reader as one. */
export function TwoDigits(props: { value: string; label: string; busy?: boolean; onType?: (digits: string) => void }) {
  const boxes = [0, 1].map((place) => <span key={place} class={`my-id-digit${props.onType && !props.busy && props.value.length === place ? ' next' : ''}`} aria-hidden="true">{props.value[place] ?? ''}</span>);
  if (!props.onType) return <div data-first tabIndex={-1} class="my-id-digits" role="img" aria-label={`${props.label}: ${[...props.value].join(' ')}`}>{boxes}</div>;
  return (
    <label class="my-id-digits" aria-busy={props.busy || undefined}>
      <input data-first inputMode="numeric" autoComplete="off" enterKeyHint="done" aria-label={props.label} value={props.value} readOnly={props.busy}
        onInput={(event) => { const field = event.currentTarget; const digits = plainDigits(field.value).replace(/\D/g, '').slice(0, 2); field.value = digits; props.onType!(digits); }} />
      {boxes}
    </label>
  );
}

export function AskView(props: { asking?: MyIdAsking; asked: Asked; onAdded: (device: string) => void; onLeave: () => void; onQr: () => void }) {
  const { asking, asked } = props;
  const [typed, setTyped] = useState('');
  const [said, setSaid] = useState('');
  const enter = useSubmit();
  const decline = useSubmit();
  const until = asking?.until;
  useEffect(() => { if (until) setSaid(''); }, [until]); // another request: what was said belonged to the last one
  const still = !!asking || !!said || enter.busy || !!enter.error || decline.busy;
  useEffect(() => { if (!still) props.onLeave(); }, [still]); // answered on another device, or its time is over
  const type = (digits: string) => {
    if (enter.busy || digits === typed) return;
    setTyped(digits); setSaid(''); enter.clear();
    if (digits.length === 2) void enter.submit(async () => {
      try {
        const came = await andLoad(askMyId('myId.enter', { digits }));
        if ('ok' in came) props.onAdded(came.device);
        else setSaid(enteredLine(came.no, asked.kind));
      } finally { setTyped(''); }
    });
  };
  const full = asking?.full;
  const problem = said || enter.error || decline.error;
  return (
    <div class="my-id-ask">
      {full ? <p class="my-id-lead">{whole(tooMany(asked.kind))}</p> : <>
        <p class="my-id-lead">{enterLine(asked)}</p>
        <TwoDigits value={typed} label="The two numbers" busy={enter.busy} onType={type} />
      </>}
      <p class="my-id-error" role="alert">{whole(problem)}</p>
      {full && asked.kind !== 'pc' && <Button onClick={props.onQr}>Open the QR code</Button>}
      <p class="my-id-small">{whole(NOT_YOURS)}</p>
      <Button busy={decline.busy} disabled={enter.busy} onClick={() => void decline.submit(async () => { await andLoad(askMyId('myId.decline')); props.onLeave(); })}>Decline</Button>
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
