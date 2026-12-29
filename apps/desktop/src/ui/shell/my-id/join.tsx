// This device joins a My ID (design 1.4 and 1.7): first the number, with what every device of that My ID can then open here,
// then the four digits to type on the other device (two on a phone still). A PC also takes the link another device copied. A request that stands still says why and what helps; where this device can't
// scan (door.ts canScan) nothing here offers or names it. Back ends the request, closing the menu does not.
// Owns: the view of the new device and the one behind "Use another My ID" and "Set up again". Never: joining by itself.

import { useState } from 'preact/hooks';
import type { MyId, MyIdJoining } from '../../../shared/model/my-id.ts';
import { isNewCompanyId } from '../../../shared/company/codes.ts';
import { validRemoteId } from '../../../shared/model/remote.ts';
import { isPersonNumber } from '../../../shared/person/proof.ts';
import { time } from '../../lib/format.ts';
import { Button, Spinner } from '../../lib/ui.tsx';
import { groupDigits, typedCode } from '../../settings/connect-text.ts';
import { useSubmit } from '../../settings/controls.tsx';
import { DigitBoxes } from './ask.tsx';
import { BackRow, Choices, whole } from './bar.tsx';
import { plainDigits } from './digits.ts';
import { canScan, onPhone, ownPad, qrOn } from './door.ts';
import { PhonePad } from './pad.tsx';
import { connectTo, digitsSince, newNumbers, scanTo, usePassed } from './state.ts';
import { companiesLine, givesUp, nothingArrives, olderLine, SET_UP_AGAIN, stopOf, TYPE_THEM } from './words.ts';

const ARRIVES_MS = 20_000;

/** The number as typed in groups (spaces or dashes), or the one in a pasted QR link (https://openautark.com/pair/#482913076). */
const numberIn = (value: string): string => /\/pair\/?#(\d{9})(?!\d)/.exec(value)?.[1] ?? value.trim().replace(/[\s-]/g, '');

/** The link of an open QR code, as text (shared/link/find/links.ts qrText). It carries no number. */
const linkIn = (value: string): string | undefined => /^https:\/\/openautark\.com\/my-id\/#id2\.[\w-]{91}\.id$/.exec(value.trim())?.[0];

const NO_USER_NUMBER = 'This is a Company ID, or your other device needs an update.';
/** What the field holds: a whole My ID or a copied link, or why it cannot be one (nothing while it is incomplete). */
export function readMyNumber(value: string): { number?: string; url?: string; problem?: string } {
  const url = onPhone() ? undefined : linkIn(value);
  if (url) return { url };
  const digits = numberIn(plainDigits(value));
  if (!/^\d*$/.test(digits) || digits.length > 9) return { problem: 'My ID has 9 digits' };
  if (digits.length < 9) return {};
  if (isPersonNumber(digits)) return { number: digits };
  return { problem: validRemoteId(digits) || isNewCompanyId(digits) ? NO_USER_NUMBER : 'A digit is off – check the number' };
}

function NumberForm(props: { state: MyId; said?: string }) {
  const [typed, setTyped] = useState('');
  const form = useSubmit();
  const code = readMyNumber(typed);
  const instead = givesUp(props.state);
  const warning = companiesLine(props.state.companies, !!props.state.incomplete);
  const target = code.number ?? code.url;
  const connect = () => { if (target) void form.submit(() => connectTo(target, instead)); };
  return (
    <form class="my-id-form" onSubmit={(event) => { event.preventDefault(); connect(); }}>
      {props.said && <p role="alert">{whole(props.said)}</p>}
      {warning && <p>{whole(warning)}</p>}
      {props.state.home && <p>On your other device, open your profile and find My ID.</p>}
      {ownPad() ? <PhonePad mode="connect" instead={instead} busy={form.busy} press={(call, value) => {
        if (call === 'scan') { void form.submit(() => scanTo(instead)); return; }
        const { number } = readMyNumber(value);
        setTyped(value); form.clear();
        if (number) void form.submit(() => connectTo(number, instead));
      }} /> : <div class="my-id-field">
        <input data-first class="input" autoComplete="off" inputMode="numeric" aria-label="Type My ID" placeholder="Type My ID" value={typed} disabled={form.busy}
          onInput={(event) => { const field = event.currentTarget; const shown = readMyNumber(field.value).url ?? typedCode(plainDigits(field.value)); field.value = shown; setTyped(shown); form.clear(); }} />
        {canScan() && !typed
          ? <Button key="scan" disabled={form.busy} onClick={() => void form.submit(() => scanTo(instead))}>Scan</Button>
          : <Button key="connect" type="submit" variant="primary" busy={form.busy} disabled={!target}>Connect</Button>}
      </div>}
      <p class="my-id-error" role="alert">{code.problem ?? form.error}</p>
      {props.state.home && !props.state.home.name && code.problem === NO_USER_NUMBER && <p>To join a company, create a user first.</p>}
    </form>
  );
}

/** Its digits, large, while the other device is waited for. */
function Digits(props: { digits: string; older: boolean }) {
  const four = props.digits.length === 4;
  const late = usePassed(digitsSince.value + ARRIVES_MS);
  return (
    <>
      <DigitBoxes value={props.digits} places={props.digits.length} label={four ? 'Your four numbers' : 'Your two numbers'} />
      {four && <p class="my-id-small">{olderLine(props.older)}</p>}
      <p class="my-id-lead">{TYPE_THEM}</p>
      <p class="my-id-small" role="status">{late ? whole(nothingArrives(qrOn.value)) : ''}</p>
    </>
  );
}

function Stopped(props: { joining: MyIdJoining; instead: boolean; left: boolean }) {
  const form = useSubmit();
  const { again, stop } = props.joining;
  const waits = !usePassed(again ?? 0);
  const { line, button } = stopOf(stop!, canScan(), again && waits ? time(again) : undefined, props.left);
  return (
    <div class="my-id-stopped">
      <p data-first tabIndex={-1} role="alert">{whole(line)}</p>
      {ownPad() ? <PhonePad mode="again" instead={props.instead} newNumbers={button === 'New numbers'} busy={form.busy} waits={waits}
        press={(call) => void form.submit(call === 'scan' ? () => scanTo(props.instead) : newNumbers)} /> : <div class="my-id-buttons">
        {canScan() && <Button disabled={form.busy} onClick={() => void form.submit(() => scanTo(props.instead))}>Scan</Button>}
        <Button variant="primary" busy={form.busy} disabled={waits} onClick={() => void form.submit(newNumbers)}>{button}</Button>
      </div>}
      {form.error && <p class="my-id-error" role="alert">{form.error}</p>}
    </div>
  );
}

/** On a device without a company there is no way back once the digits are proved: the user is on the way, and nothing can be taken back. */
export function ConnectView(props: { state: MyId; onBack: () => void }) {
  const { joining } = props.state;
  const left = props.state.is === 'left';
  const stop = joining?.stop && stopOf(joining.stop, canScan(), undefined, left);
  const types = !joining || stop?.next === 'type';
  const finishing = !!joining?.proved && !stop && !!props.state.home;
  return (
    <>
      {!finishing && <BackRow onBack={props.onBack} />}
      <div class="my-id-body">
        {types ? <NumberForm key={joining?.stop ?? ''} state={props.state} said={stop?.line} />
          : stop ? <Stopped joining={joining!} instead={givesUp(props.state)} left={left} />
            : joining!.proved ? <p key="proved" data-first tabIndex={-1} class="my-id-wait" role="status"><Spinner size={16} label="" />{finishing ? 'Connected. Your name and devices are on their way. This can take a moment.' : 'Connected. Your devices are on their way.'}</p>
              : joining!.digits ? <Digits digits={joining!.digits} older={!!joining!.older} />
                : <p key="looks" data-first tabIndex={-1} class="my-id-wait" role="status"><Spinner size={16} label="" />{joining!.scanned ? 'Waiting for your other device' : 'Looking for your other device'}</p>}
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
        <p data-first tabIndex={-1}>{whole(line)}</p>
        <Choices state={state} onFirst={props.onFirst} onConnect={props.onConnect} />
      </div>
    </>
  );
}
