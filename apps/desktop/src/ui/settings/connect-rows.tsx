// Joining a company – the one door at the front (identity-sync §3.4, P5 30.11.2026), shared by Settings › Devices
// (DevicesGroup.tsx) and the first run's "Connect to an existing company" card (onboarding/ConnectCard.tsx):
// JoinCode is "Enter a code" – a Company ID, or a person's My ID to join as one of their devices, typed in groups of three
// or pasted as its QR's link; a ninth digit that does not fit is said before anything is sent (remote.connect, my profile
// name going with it as the name I propose for my person). While this device's own request runs the same place shows it:
// the 4-digit code big (both screens show it), "Joining Dojo" / "Joining Dojo as a device of Anna", for a Company ID join
// "Your name" (remote.name), Cancel – or Yes / Cancel while an agent's request waits for a person's yes (remote.confirm) –
// and once it ended the outcome with Close (remote.cancel). IdRows are the Company ID and My ID with Copy and each code's
// QR on demand (remote.qr), and on a CEO's device "New Company ID" (remote.newCompanyId, after a confirm). Plus the
// live-state hooks they read (remote.state / remote.relay, kept current by their events).
// Owns: these rows and hooks. Never: shows keys, accepts a device (connect-incoming.tsx), or names a device "the PC".

import { useEffect, useState } from 'preact/hooks';
import type { RelayState } from '../../shared/model/relay.ts';
import type { RemoteOutgoing, RemoteSelf } from '../../shared/model/remote.ts';
import { confirm } from '../lib/dialog.tsx';
import { errorText, rpc } from '../lib/rpc.ts';
import { can } from '../lib/session.ts';
import { settings } from '../lib/store.ts';
import { pushToast, toastError } from '../lib/toasts.ts';
import { Button } from '../lib/ui.tsx';
import { act, Row, TextField, useAsync, useBusy } from './controls.tsx';
import { COMPANY_ID_HINT, ENTER_CODE_HINT, groupDigits, idHint, joinLine, MY_ID_HINT, NEW_COMPANY_ID_HINT, readCode, typedCode } from './connect-text.ts';

/** A value kept current by an event (`on` returns its unsubscribe) and read again after every reconnect (useAsync). */
export function useLive<T>(readable: boolean, load: () => Promise<T>, on?: (set: (next: T) => void) => () => void) {
  const state = useAsync(() => (readable ? load() : Promise.resolve(undefined)), [readable]);
  useEffect(() => (readable && on ? on((next) => state.set(next)) : undefined), [readable]);
  return state;
}

/** This device's pairing state (remote.state) and the meeting server's (remote.relay), both kept current. */
export function useConnectState() {
  const remote = useLive(can('remote.state'), () => rpc.call('remote.state'), (set) => rpc.on('remote.updated', set));
  const relay = useLive<RelayState>(can('remote.relay'), () => rpc.call('remote.relay'), (set) => rpc.on('relay.updated', set));
  return { remote, relay };
}

/** My profile name – the name I propose for my person when I join with a Company ID (remote.connect / remote.name). */
const profileName = (): string => settings.value?.profile.name?.trim() ?? '';

/** "Enter a code", or – while this device's own request runs or until its outcome is closed – that request. */
export function JoinCode(props: { outgoing?: RemoteOutgoing }) {
  return props.outgoing ? <JoinRunning out={props.outgoing} /> : <EnterCode />;
}

function EnterCode() {
  const [typed, setTyped] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const code = readCode(typed);
  const problem = error ?? code.problem;
  const join = async () => {
    if (!code.digits || busy) return;
    setBusy(true);
    setError(null);
    const name = profileName();
    try {
      await rpc.call('remote.connect', { code: code.digits, ...(name ? { name } : {}) }); // remote.updated brings the request
      setTyped('');
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Row class="remote-enter-row" label="Enter a code" reserve hint={<span class={problem ? 'remote-error' : undefined} role="status" title={problem ?? ENTER_CODE_HINT}>{problem ?? ENTER_CODE_HINT}</span>}>
      <input class="set-input remote-code-input" aria-label="Company ID or My ID" placeholder="482 913 076" value={typed} autoComplete="off" inputMode="numeric"
        onInput={(event) => { setTyped(typedCode((event.currentTarget as HTMLInputElement).value)); setError(null); }}
        onKeyDown={(event) => { if (event.key === 'Enter') void join(); }} />
      <Button variant="primary" class="small" busy={busy} disabled={!code.digits} onClick={() => void join()}>Join</Button>
    </Row>
  );
}

function JoinRunning(props: { out: RemoteOutgoing }) {
  const { out } = props;
  const line = joinLine(out);
  const [busy, run] = useBusy();
  const yes = () => void run(() => rpc.call('remote.confirm'));
  const end = () => void act(() => rpc.call('remote.cancel'), line.act === 'close' ? 'Could not close' : 'Could not cancel');
  const rename = (name: string) => {
    if (name.trim()) void rpc.call('remote.name', { name: name.trim() }).catch((cause) => toastError(cause, 'Could not change the name'));
  };
  return (
    <div class="remote-join" role="status" aria-live="polite">
      <Row class="remote-join-row" label={<span class={line.tone ? `remote-${line.tone}` : undefined}>{line.title}</span>} hint={line.hint} reserve>
        {line.code && <span class="remote-code-big" aria-label={`Code ${line.code.split('').join(' ')}`}>{line.code}</span>}
        {line.act === 'confirm' && <Button variant="primary" class="small" busy={busy} onClick={yes}>Yes</Button>}
        <Button variant="ghost" class="small" onClick={end}>{line.act === 'close' ? 'Close' : 'Cancel'}</Button>
      </Row>
      {line.name && (
        <Row label="Your name" hint="The device that accepts sees it and makes you a person of the company">
          <TextField label="Your name" placeholder="Your name" maxLength={80} value={out.myName ?? profileName()} onCommit={rename} />
        </Row>
      )}
    </div>
  );
}

/** The Company ID and My ID (each once this device has it), each with Copy and its QR on demand; "New Company ID" on a CEO's device. */
export function IdRows(props: { self?: RemoteSelf; relay?: RelayState }) {
  const self = props.self;
  const [shown, setShown] = useState<'company' | 'mine' | null>(null);
  const qr = useAsync(() => (shown && can('remote.qr') ? rpc.call('remote.qr') : Promise.resolve(undefined)), [shown !== null, self?.companyId, self?.myId]);
  const toggle = (which: 'company' | 'mine') => setShown((now) => (now === which ? null : which));
  const fresh = async () => {
    const yes = await confirm({
      title: 'Make a new Company ID?',
      body: 'Only for someone who left on bad terms: every device of the company takes the new ID, the old one stops working. Devices in the company stay; give the new ID to anyone who should still join.',
      confirmLabel: 'New Company ID', danger: true,
    });
    if (!yes) return;
    const made = await act(() => rpc.call('remote.newCompanyId'), 'Could not make a new Company ID');
    if (made) pushToast({ title: 'New Company ID', body: groupDigits(made.companyId) });
  };
  const box = (which: 'company' | 'mine') => (shown !== which ? undefined : { url: (which === 'company' ? qr.data?.companyId : qr.data?.myId)?.qrDataUrl, error: qr.error });
  return (
    <>
      {self?.companyId && <IdRow label="Company ID" id={self.companyId} hint={idHint(props.relay, self.findable, COMPANY_ID_HINT)} qr={box('company')} onQr={() => toggle('company')} />}
      {self?.myId && <IdRow label="My ID" id={self.myId} hint={MY_ID_HINT} qr={box('mine')} onQr={() => toggle('mine')} />}
      {self?.ceo && self.companyId && can('remote.newCompanyId') && (
        <Row label="New Company ID" hint={NEW_COMPANY_ID_HINT} reserve>
          <Button variant="ghost" class="small danger" onClick={() => void fresh()}>New ID…</Button>
        </Row>
      )}
    </>
  );
}

/** One code: its digits in groups of three, Copy, and QR – which opens the code's QR in a fixed box (`qr`: shown; no url while it loads). */
function IdRow(props: { label: string; id: string; hint: string; qr?: { url?: string; error: string | null }; onQr: () => void }) {
  const copy = () => {
    navigator.clipboard.writeText(groupDigits(props.id)).then(() => pushToast({ title: `${props.label} copied` }), (cause: unknown) => toastError(cause, 'Could not copy'));
  };
  const { qr } = props;
  const waiting = Boolean(qr && !qr.url && !qr.error);
  return (
    <Row class={`remote-id-row${qr ? ' with-qr' : ''}`} label={props.label} hint={qr?.error ?? props.hint} reserve>
      <span class="remote-id">{groupDigits(props.id)}</span>
      <button type="button" class="button ghost small" onClick={copy}>Copy</button>
      {can('remote.qr') && <button type="button" class="button ghost small" aria-pressed={Boolean(qr)} onClick={props.onQr}>QR</button>}
      {qr && (
        <div class={`remote-qr${waiting ? ' loading' : ''}`} aria-busy={waiting || undefined}>
          {qr.url && <img class="remote-qr-code" src={qr.url} alt={`QR code of the ${props.label}`} width={96} height={96} />}
        </div>
      )}
    </Row>
  );
}
