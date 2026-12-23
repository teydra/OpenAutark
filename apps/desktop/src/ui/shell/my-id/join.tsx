// This device joins a My ID (design 1.4 and 1.7): first the number, with what every device of that My ID can then open here,
// then the two digits to type on the other device. A request that stands still says why and what helps; on a PC it never says
// to scan. Back ends the request, closing the menu does not.
// Owns: the view of the new device and the one behind "Use another My ID" and "Set up again". Never: joining by itself.

import { useState } from 'preact/hooks';
import type { MyId, MyIdJoining } from '../../../shared/model/my-id.ts';
import { validRemoteId } from '../../../shared/model/remote.ts';
import { isPersonNumber } from '../../../shared/person/proof.ts';
import { time } from '../../lib/format.ts';
import { Button, Spinner } from '../../lib/ui.tsx';
import { codeDigits, groupDigits, typedCode } from '../../settings/connect-text.ts';
import { useSubmit } from '../../settings/controls.tsx';
import { TwoDigits } from './ask.tsx';
import { BackRow, Choices } from './bar.tsx';
import { plainDigits } from './digits.ts';
import { onPhone } from './door.ts';
import { connectTo, digitsSince, newNumbers, scanTo, usePassed } from './state.ts';
import { companiesLine, givesUp, NOTHING_ARRIVES, SET_UP_AGAIN, stopOf, TYPE_THEM } from './words.ts';

const ARRIVES_MS = 20_000;

/** What the field holds: a whole My ID, or why it cannot be one (nothing while it is incomplete). */
export function readMyNumber(value: string): { number?: string; problem?: string } {
  const digits = codeDigits(plainDigits(value));
  if (!/^\d*$/.test(digits) || digits.length > 9) return { problem: 'My ID has 9 digits' };
  if (digits.length < 9) return {};
  if (isPersonNumber(digits)) return { number: digits };
  return { problem: validRemoteId(digits) ? 'Update Autark on the other device' : 'A digit is off – check the number' };
}

function NumberForm(props: { state: MyId; said?: string }) {
  const [typed, setTyped] = useState('');
  const form = useSubmit();
  const code = readMyNumber(typed);
  const instead = givesUp(props.state);
  const warning = companiesLine(props.state.companies);
  const connect = () => { const { number } = code; if (number) void form.submit(() => connectTo(number, instead)); };
  return (
    <form class="my-id-form" onSubmit={(event) => { event.preventDefault(); connect(); }}>
      {props.said && <p role="alert">{props.said}</p>}
      {warning && <p>{warning}</p>}
      <label class="my-id-field">
        <span>Type My ID</span>
        <input data-first class="input" autoComplete="off" inputMode="numeric" placeholder="482 913 076" value={typed} disabled={form.busy}
          onInput={(event) => { const field = event.currentTarget; const shown = typedCode(plainDigits(field.value)); field.value = shown; setTyped(shown); form.clear(); }} />
      </label>
      <p class="my-id-error" role="alert">{code.problem ?? form.error}</p>
      <div class="my-id-buttons">
        {onPhone() && <Button icon="camera" disabled={form.busy} onClick={() => void form.submit(() => scanTo(instead))}>Scan</Button>}
        <Button type="submit" variant="primary" busy={form.busy} disabled={!code.number}>Connect</Button>
      </div>
    </form>
  );
}

/** The two digits, large, while the other device is waited for. */
function Digits(props: { digits: string }) {
  const late = usePassed(digitsSince.value + ARRIVES_MS);
  return (
    <>
      <TwoDigits value={props.digits} label="Your two numbers" />
      <p class="my-id-lead">{TYPE_THEM}</p>
      <p class="my-id-small" role="status">{late ? NOTHING_ARRIVES : ''}</p>
    </>
  );
}

function Stopped(props: { joining: MyIdJoining; instead: boolean }) {
  const form = useSubmit();
  const { again, stop } = props.joining;
  const waits = !usePassed(again ?? 0);
  const { line, button } = stopOf(stop!, onPhone(), again && waits ? time(again) : undefined);
  return (
    <div class="my-id-stopped">
      <p role="alert">{line}</p>
      <div class="my-id-buttons">
        {onPhone() && <Button icon="camera" disabled={form.busy} onClick={() => void form.submit(() => scanTo(props.instead))}>Scan</Button>}
        <Button variant="primary" busy={form.busy} disabled={waits} onClick={() => void form.submit(newNumbers)}>{button}</Button>
      </div>
      {form.error && <p class="my-id-error" role="alert">{form.error}</p>}
    </div>
  );
}

export function ConnectView(props: { state: MyId; onBack: () => void }) {
  const { joining } = props.state;
  const stop = joining?.stop && stopOf(joining.stop, onPhone());
  const types = !joining || stop?.next === 'type';
  return (
    <>
      <BackRow onBack={props.onBack} />
      <div class="my-id-body">
        {types ? <NumberForm key={joining?.stop ?? ''} state={props.state} said={stop?.line} />
          : stop ? <Stopped joining={joining!} instead={givesUp(props.state)} />
            : joining!.proved ? <p class="my-id-wait" role="status"><Spinner size={16} label="" />Connected. Your devices are on their way.</p>
              : joining!.digits ? <Digits digits={joining!.digits} />
                : <p class="my-id-wait" role="status"><Spinner size={16} label="" />Looking for your other device</p>}
      </div>
    </>
  );
}

/** "Use another My ID" and "Set up again": what this device gives up, then the same two choices as a new one. */
export function ChoiceView(props: { state: MyId; again?: boolean; onBack: () => void; onFirst: () => void; onConnect: () => void }) {
  const { state } = props;
  const line = props.again ? SET_UP_AGAIN : `This device then leaves ${state.number ? `My ID ${groupDigits(state.number)}` : 'its My ID'}. Its companies stay.`;
  return (
    <>
      <BackRow onBack={props.onBack} />
      <div class="my-id-body">
        <p>{line}</p>
        <Choices state={state} onFirst={props.onFirst} onConnect={props.onConnect} />
      </div>
    </>
  );
}
