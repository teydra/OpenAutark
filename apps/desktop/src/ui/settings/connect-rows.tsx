// Joining a company (identity-sync §3.4): IdRows are the Company ID and My ID in Team's small windows (AddPanel.tsx), each with
// its QR on show (remote.qr) and Copy. JoinCode is "Enter a code" for the first run's "Connect to an existing company" card
// (onboarding/ConnectCard.tsx) – a Company ID, or a person's My ID to join as one of their devices, typed or pasted as its
// QR's link (remote.connect, my profile name going with it as the name I propose for my person); a code already typed under
// "+" › Connect (remote.state `enter`) fills it in and goes out by itself, once – and, while this device's own request
// runs, that request: the code to type on the device that answered and Cancel (an older one there shows the code, and
// after typed digits CodeCheck asks for it, remote.checkCode; it stands below the digits while no device has answered), or Yes / Cancel while an agent's request waits for a person
// (remote.confirm), then the outcome with Close (remote.cancel). Plus the live-state hooks they read (remote.state /
// remote.relay, kept current by their events). CEO 17.12.2026: the joining side picks whom it joins as – one of the
// company's people or a new person (JoinAs, remote.joinAs); the accepting side only accepts or declines.
// Owns: these rows and hooks. Never: shows keys, accepts a device, or names a device "the PC".

import { signal } from '@preact/signals';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { RelayState } from '../../shared/model/relay.ts';
import { codeText, type RemoteOutgoing, type RemoteSelf } from '../../shared/model/remote.ts';
import { inTime } from '../lib/in-time.ts';
import { errorText, rpc } from '../lib/rpc.ts';
import { OLD_SHOWS, OLD_SHOWS_HINT, olderAsks } from './join-text.ts';
import { can, negotiated, sessionConnection } from '../lib/session.ts';
import { settings } from '../lib/store.ts';
import { pushToast, toastError } from '../lib/toasts.ts';
import { Button, Spinner } from '../lib/ui.tsx';
import { act, Row, useAsync, useBusy, useSubmit } from './controls.tsx';
import { myIdHere } from '../shell/my-id/door.ts';
import { COMPANY_ID_HINT, enterCodeHint, groupDigits, idHint, joinAsHint, joinLine, MY_ID_HINT, readCode, typedCode, type JoinLine } from './connect-text.ts';

/** A value kept current by an event (`on` returns its unsubscribe) and read again after every reconnect (useAsync). What an
 *  event said while a reading was on its way is the newer one of the two. `wait`: a reading without an answer fails then. */
export function useLive<T>(readable: boolean, load: () => Promise<T>, on?: (set: (next: T) => void) => () => void, wait?: number) {
  const heard = useRef<{ next?: T; times: number }>({ times: 0 }).current;
  const state = useAsync(async () => {
    if (!readable) return undefined;
    const { times } = heard;
    const read = await (wait ? inTime(load(), wait) : load());
    return times === heard.times ? read : heard.next;
  }, [readable]);
  useEffect(() => (readable && on ? on((next) => { heard.next = next; heard.times++; state.set(next); }) : undefined), [readable]);
  return state;
}

/** This device's pairing state (remote.state) and the meeting server's (remote.relay), both kept current. `wait`: how long the
 *  first may take, for a screen that offers to ask again. `codes` false: this screen shows no code, so its reading lets no device
 *  in (a plain one opens the linking window, which asks the home router and the local network). */
export function useConnectState(wait?: number, codes = true) {
  const remote = useLive(can('remote.state'), () => (codes ? rpc.call('remote.state') : rpc.call('remote.state', { codes: false })), (set) => rpc.on('remote.updated', set), wait);
  const relay = useLive<RelayState>(can('remote.relay'), () => rpc.call('remote.relay'), (set) => rpc.on('relay.updated', set));
  return { remote, relay };
}

/** My profile name – the name I propose for my person when I join with a Company ID (travels with remote.connect). */
const profileName = (): string => settings.value?.profile.name?.trim() ?? '';

/** "Enter a code", or – while this device's own request runs or until its outcome is closed – that request.
 *  `code`: typed under "+" › Connect before this window opened. `hint`: the field's line in place of the usual one. `home`: a
 *  user without a company, who can go Back while a code still looks: the card then stands for that one try, however often it
 *  is opened. `starting`: remote.state says that one looks. */
export function JoinCode(props: { outgoing?: RemoteOutgoing; code?: string; hint?: string; home?: boolean; starting?: boolean }) {
  return props.outgoing ? <JoinRunning out={props.outgoing} /> : <EnterCode given={props.code} hint={props.hint} home={props.home} starting={props.starting} />;
}

/** A typed code still looks for its company: remote.state says nothing of it yet, and the person may have gone Back meanwhile. */
export const joinStarts = signal(false);
/** Why the last code led to no request. It stands until it was seen: the person may have been back in the menu by then. */
export const joinFailed = signal<string | null>(null);

/** The given code went out by itself; from then on the person presses Join. */
let sentGiven = false;

function EnterCode({ given, hint, home, starting }: { given?: string; hint?: string; home?: boolean; starting?: boolean }) {
  const [typed, setTyped] = useState('');
  const form = useSubmit();
  const inMenu = myIdHere();
  const code = readCode(typed, inMenu);
  const looks = !!home && (joinStarts.value || !!starting);
  const problem = looks ? undefined : (home ? joinFailed.value : form.error) || code.problem;
  const says = looks ? 'Looking for the company' : problem ?? hint ?? enterCodeHint(inMenu);
  const join = () => code.code && !looks && void form.submit(async () => {
    const name = profileName();
    joinStarts.value = true;
    joinFailed.value = null;
    try { await rpc.call('remote.connect', { code: code.code!, ...(name ? { name } : {}) }); } catch (cause) { joinFailed.value = errorText(cause); throw cause; } finally { joinStarts.value = false; } // remote.updated brings the request
    setTyped('');
  });
  useEffect(() => () => { joinFailed.value = null; }, []); // it stood here
  useEffect(() => { if (given) setTyped(typedCode(given)); }, [given]);
  useEffect(() => {
    if (!given || code.code !== given || sentGiven) return;
    sentGiven = true;
    join();
  }, [given, code.code]);
  return (
    <Row class="remote-enter-row" label="Enter a code" reserve hint={<span class={problem ? 'remote-error' : undefined} role="status" title={says}>{says}</span>}>
      <input class="set-input remote-code-input" aria-label={inMenu ? 'Code' : 'Company ID or device code'} placeholder="482 913 076" value={typed} autoComplete="off" inputMode="numeric"
        readOnly={looks} onInput={(event) => { setTyped(typedCode((event.currentTarget as HTMLInputElement).value)); form.clear(); joinFailed.value = null; }}
        onKeyDown={(event) => { if (event.key === 'Enter') join(); }} />
      <Button variant="primary" class="small" busy={form.busy || looks} disabled={!code.code} onClick={join}>Join</Button>
    </Row>
  );
}

function JoinRunning(props: { out: RemoteOutgoing }) {
  const line = joinLine(props.out, myIdHere());
  const [busy, run] = useBusy();
  const yes = () => void run(() => rpc.call('remote.confirm'));
  const end = () => void act(() => rpc.call('remote.cancel'), line.act === 'close' ? 'Could not close' : 'Could not cancel');
  if (line.check && !line.code) return <CodeCheck line={line} cancel={end} />;
  return (
    <div class="remote-join" role="status" aria-live="polite">
      <Row class="remote-join-row" label={<span class={line.tone ? `remote-${line.tone}` : undefined}>{line.title}</span>} hint={line.hint} reserve={line.tone === 'error' || line.code ? 2 : true}>
        {line.code && <span class="remote-code-big" aria-label={`Code ${line.code.split('').join(' ')}`}>{codeText(line.code)}</span>}
        {line.act === 'confirm' && <Button variant="primary" class="small" busy={busy} onClick={yes}>Yes</Button>}
        <Button variant="ghost" class="small" onClick={end}>{line.act === 'close' ? 'Close' : 'Cancel'}</Button>
      </Row>
      {line.older && <p class="remote-older muted">{olderAsks(line.older)}</p>}
      {line.check && <CodeCheck line={{ title: OLD_SHOWS, hint: OLD_SHOWS_HINT }} />}
      {props.out.kind === 'company' && !props.out.invite && !(props.out.right && !props.out.qr) && (props.out.status === 'waiting' || props.out.status === 'confirm') && <JoinAs out={props.out} />}
    </div>
  );
}

/** After typed digits, with an older device there: the person types the 4 digits it shows; until then nothing here says who answered. */
function CodeCheck({ line, cancel }: { line: Pick<JoinLine, 'title' | 'hint'>; cancel?: () => void }) {
  const [typed, setTyped] = useState('');
  const field = useRef<HTMLInputElement>(null);
  const form = useSubmit();
  useEffect(() => { if (cancel) field.current?.focus(); }, []); // below the digits it is only for an older version there
  const send = () => typed.length === 4 && void form.submit(() => rpc.call('remote.checkCode', { code: typed }).finally(() => { setTyped(''); field.current?.focus(); }));
  return (
    <Row class="remote-check-row" label={line.title} hint={<span class={form.error ? 'remote-error' : undefined} role="status">{form.error || line.hint}</span>}>
      <input ref={field} class="set-input remote-check-input" aria-label={line.title} placeholder="0000" value={typed} autoComplete="off" inputMode="numeric" maxLength={4}
        onInput={(event) => { const input = event.currentTarget as HTMLInputElement; input.value = input.value.replace(/\D/g, ''); setTyped(input.value); form.clear(); }}
        onKeyDown={(event) => { if (event.key === 'Enter') send(); }} />
      <Button variant="primary" class="small" busy={form.busy} disabled={typed.length !== 4} onClick={send}>Continue</Button>
      {cancel && <Button variant="ghost" class="small" onClick={cancel}>Cancel</Button>}
    </Row>
  );
}

/** A Company ID request: whom this device joins as – one of the company's people, or a new person (remote.joinAs). */
function JoinAs(props: { out: RemoteOutgoing }) {
  const [typed, setTyped] = useState('');
  const form = useSubmit();
  const mine = props.out.myName ?? '';
  const pick = (name: string) => name.trim() && void form.submit(() => rpc.call('remote.joinAs', { name: name.trim() }));
  return (
    <Row class="remote-join-as" label="Join as" hint={form.error || joinAsHint(props.out)} reserve>
      {(props.out.people ?? []).map((name) => (
        <Button key={name} variant={name.toLowerCase() === mine.toLowerCase() ? 'primary' : 'ghost'} class="small" onClick={() => pick(name)}>{name}</Button>
      ))}
      <input class="set-input" aria-label="New person" placeholder="New person" value={typed} autoComplete="off"
        onInput={(event) => { setTyped((event.currentTarget as HTMLInputElement).value); form.clear(); }}
        onKeyDown={(event) => { if (event.key === 'Enter') pick(typed); }} />
      <Button variant="ghost" class="small" busy={form.busy} disabled={!typed.trim()} onClick={() => pick(typed)}>Join as new</Button>
    </Row>
  );
}

/** The Company ID and My ID (each once this device has it), each with its QR on show and Copy; `only` shows just one of them.
 *  Where My ID stands in the profile menu, nothing here shows or names it. */
export function IdRows(props: IdRowsProps) {
  void negotiated.value; // drawn again when the link is cut or a new one has answered
  return <LinkIdRows key={sessionConnection()} {...props} />;
}

interface IdRowsProps { self?: RemoteSelf; relay?: RelayState; only?: 'company' | 'my' }

/** The rows of one link: a QR code goes with the link that gave it. */
function LinkIdRows(props: IdRowsProps) {
  const self = props.self;
  const inMenu = myIdHere();
  const qr = useAsync(() => (can('remote.qr') ? rpc.call('remote.qr') : Promise.resolve(undefined)), [self?.companyId, self?.myId, useFreshQr()]);
  return (
    <>
      {self?.companyId && props.only !== 'my' && <IdRow label="Company ID" id={self.companyId} hint={qr.error ?? idHint(props.relay, self.findable, COMPANY_ID_HINT)} url={qr.data?.companyId?.qrDataUrl} link={qr.data?.companyId?.url} loading={qr.loading && !qr.data} />}
      {self?.myId && !inMenu && props.only !== 'company' && <IdRow label="Device code" id={self.myId} hint={qr.error ?? MY_ID_HINT} url={qr.data?.myId?.qrDataUrl} loading={qr.loading && !qr.data} />}
    </>
  );
}

/** The company's QR code lets in one device and ends after a while: counts up when it is time to read the next one. */
function useFreshQr(): number {
  const [round, setRound] = useState(0);
  useEffect(() => {
    if (!can('remote.qr')) return undefined;
    let scanned = '';
    const next = () => setRound((at) => at + 1);
    const timer = setInterval(next, QR_FRESH_MS);
    const off = rpc.on('remote.updated', ({ incoming }) => {
      const now = incoming.filter((request) => request.typed === 'accept').map((request) => request.id).sort().join(' ');
      if (now !== scanned) next();
      scanned = now;
    });
    return () => { clearInterval(timer); off(); };
  }, []);
  return round;
}
/** Well within the time a shown code lives (rules.ts CODE_FOR). */
const QR_FRESH_MS = 10 * 60_000;

/** One code: its digits in groups of three, Copy, and its QR in a fixed box (the loader in it until it is here). `link`: the QR's text, for a PC that cannot scan. */
function IdRow(props: { label: string; id: string; hint: string; url?: string; link?: string; loading: boolean }) {
  const copy = (text = groupDigits(props.id), what = props.label) => {
    navigator.clipboard.writeText(text).then(() => pushToast({ title: `${what} copied` }), (cause: unknown) => toastError(cause, 'Could not copy'));
  };
  return (
    <Row class="remote-id-row with-qr" label={props.label} hint={props.hint}>
      <span class="remote-id">{groupDigits(props.id)}</span>
      <button type="button" class="button ghost small" onClick={() => copy()}>Copy</button>
      {props.link && <button type="button" class="button ghost small remote-copy-link" title="The QR code as a link, for a PC" onClick={() => copy(props.link, 'Link')}>Copy link</button>}
      {can('remote.qr') && (
        <div class={`remote-qr${props.url ? '' : ' empty'}`}>
          {props.url && <img class="remote-qr-code" src={props.url} alt={`QR code of the ${props.label}`} width={96} height={96} />}
          {!props.url && props.loading && <Spinner size={20} label="Loading the QR code" />}
        </div>
      )}
    </Row>
  );
}
