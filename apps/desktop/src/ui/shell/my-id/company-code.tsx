// My ID in the profile menu while the open company still has a code of its own for this person (remote.qr): the small QR code
// with the number under it, and both large. Once this device has the one My ID (door.ts myIdHere) that stands here instead.
// A page can be served by another person's PC: their code never stands under this person's name. So a code is asked for only
// on a link that said who it is, an answer from an earlier link is thrown away, and on a person's link nothing is kept.
// While the menu is open the code can be scanned, so remote.state is read then: that lets a device in for a while (codesShown).
// SmallCode and LargeCode need nothing but their props, so a screen without an open company can draw them too.
// Owns: these two parts and the code they show. Never: which view stands (menu.tsx), accepting a request (Settings › Devices).

import { signal } from '@preact/signals';
import type { RefObject } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import type { RelayState } from '../../../shared/model/relay.ts';
import type { CodeQr, RemoteState } from '../../../shared/model/remote.ts';
import { Icon } from '../../lib/icons.tsx';
import { rpc } from '../../lib/rpc.ts';
import { can, negotiated, session, sessionConfirmed, sessionConnection } from '../../lib/session.ts';
import { toastError } from '../../lib/toasts.ts';
import { groupDigits } from '../../settings/connect-text.ts';
import { BackRow } from './bar.tsx';
import { myIdHere } from './door.ts';

const COPIED_MS = 1600;
/** Reading remote.state lets devices in for 15 minutes; a code that stays open longer asks again before that. */
const STILL_OPEN_MS = 10 * 60_000;

/** The code of the last answer, kept between two openings of the menu; null: this device has none. */
const kept = signal<CodeQr | null | undefined>(undefined);
let turn = 0;

/** Whether this link shows its own person's code. A link of another person does not, whatever it would answer. */
const mine = (): boolean => session.value?.kind !== 'person' && can('remote.qr');

async function load(): Promise<void> {
  const at = ++turn;
  const link = sessionConnection();
  const answer = await rpc.call('remote.qr').catch(() => undefined);
  if (!answer || at !== turn || link !== sessionConnection() || !sessionConfirmed() || !mine()) return;
  kept.value = answer.myId ?? null;
}

export interface CompanyCode {
  /** Undefined while the first answer is on its way. */
  code?: CodeQr;
  /** The devices that ask to join. */
  asking: RemoteState['incoming'];
  /** Why a scan can fail right now. */
  note?: string;
}

function noteOf(state: RemoteState | undefined, relay: RelayState | undefined): string | undefined {
  if (state?.self.findable === false) return 'This device takes no join requests.';
  return relay?.status === 'off' || relay?.status === 'error' ? 'Right now this works only on the same network.' : undefined;
}

/** The open company's My ID for this person while the menu is `open`; undefined where there is none to show. */
export function useCompanyCode(open: boolean): CompanyCode | undefined {
  const [state, setState] = useState<RemoteState>();
  const [relay, setRelay] = useState<RelayState>();
  const own = mine() && !myIdHere();
  const link = negotiated.value;
  const asks = open && own && link !== null && link === session.value;
  useEffect(() => {
    if (own) return;
    turn++;
    kept.value = undefined;
    setState(undefined);
  }, [own]);
  useEffect(() => {
    if (!asks) return undefined;
    let here = true;
    const read = () => {
      if (can('remote.state')) rpc.call('remote.state').then((next) => { if (here) setState(next); }, () => undefined);
      if (can('remote.relay')) rpc.call('remote.relay').then((next) => { if (here) setRelay(next); }, () => undefined);
    };
    void load();
    read();
    const again = setInterval(read, STILL_OPEN_MS);
    const offs = [rpc.on('remote.updated', (next) => { setState(next); void load(); }), rpc.on('relay.updated', setRelay)];
    return () => { here = false; clearInterval(again); for (const off of offs) off(); };
  }, [asks, link]);
  if (!own || kept.value === null || (!kept.value && !asks)) return undefined;
  return { code: kept.value, asking: state?.incoming ?? [], note: noteOf(state, relay) };
}

/** The small code with the number under it, one button. Its place stands while the first answer is on its way. */
export function SmallCode(props: { code?: Pick<CodeQr, 'code' | 'qrDataUrl'>; button?: RefObject<HTMLButtonElement>; onPress: () => void }) {
  const digits = props.code && groupDigits(props.code.code);
  return (
    <button ref={props.button} type="button" class="my-id-show coded" aria-label={digits ? `My ID ${digits}. Show the QR code large` : 'My ID'} disabled={!digits} onClick={props.onPress}>
      <span class="my-id-small-code">{props.code && <img src={props.code.qrDataUrl} alt="" />}</span>
      <span class="my-id-line-number"><span>My ID</span><span class="my-id-number">{digits}</span></span>
    </button>
  );
}

/** Both large, with Copy. `company`: the open company, which another device opens with this code. */
export function LargeCode(props: { code: Pick<CodeQr, 'code' | 'qrDataUrl'>; company?: string; note?: string; onBack: () => void }) {
  const [copied, setCopied] = useState(false);
  const digits = groupDigits(props.code.code);
  useEffect(() => {
    if (!copied) return undefined;
    const timer = setTimeout(() => setCopied(false), COPIED_MS);
    return () => clearTimeout(timer);
  }, [copied]);
  const copy = () => { navigator.clipboard.writeText(digits).then(() => setCopied(true), (cause: unknown) => toastError(cause, 'Could not copy')); };
  return (
    <>
      <BackRow onBack={props.onBack} />
      <div class="my-id-body">
        <p data-first tabIndex={-1} class="my-id-lead">Scan or type this on your other device{props.company ? ` to open ${props.company} there` : ''}.</p>
        <button type="button" class="my-id-code" aria-label="Show My ID small" onClick={props.onBack}><img src={props.code.qrDataUrl} alt="QR code of My ID" /></button>
        <div class="my-id-large">
          <span>My ID</span>
          <span class="my-id-number">{digits}</span>
          <button type="button" class="icon-button small" aria-label="Copy My ID" title="Copy My ID" onClick={copy}><Icon name={copied ? 'check' : 'copy'} size={16} /></button>
          <span class="sr-only" role="status">{copied ? 'Copied' : ''}</span>
        </div>
        {props.note && <p class="my-id-lead my-id-small" role="status">{props.note}</p>}
      </div>
    </>
  );
}

/** A device asks to join while the code stands: the way to answer it. */
export function AsksToJoin(props: { asking: RemoteState['incoming']; onOpen: () => void }) {
  const [first, ...more] = props.asking;
  if (!first) return null;
  return (
    <button type="button" role="menuitem" class="menu-item my-id-asks" onClick={props.onOpen}>
      <Icon name={first.deviceKind === 'phone' ? 'device-mobile' : 'monitor'} size={18} />
      <span class="menu-label">{more.length ? `${more.length + 1} devices ask to join` : `${first.name} asks to join`}</span>
      <Icon name="caret-right" size={14} />
    </button>
  );
}
