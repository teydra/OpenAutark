// The open company's own code for this person's devices (remote.qr) in the profile menu: the small QR code with the number under
// it, and both large. It is another number in every company, so it is called "Device code" and never My ID. Once this device has the one My ID (door.ts myIdHere) that stands here instead, and
// this code only in a view of its own: an iPhone and an older app know no other number (menu.tsx 'old').
// A page can be served by another person's PC: their code never stands under this person's name. So a code is asked for only
// on a link that said who it is, counts only while that link stands (once it is cut the code is gone, also while the next
// answer waits or fails), and on a person's link none shows.
// Reading remote.state lets a device in for a while (codesShown), so it is read only while a code can be seen and scanned.
// SmallCode and LargeCode need nothing but their props, so a screen without an open company can draw them too.
// Owns: these two parts and the code they show. Never: which view stands (menu.tsx), accepting a request (Settings › Devices).

import { signal } from '@preact/signals';
import type { RefObject } from 'preact';
import { useEffect, useLayoutEffect, useState } from 'preact/hooks';
import type { RelayState } from '../../../shared/model/relay.ts';
import type { CodeQr, RemoteState } from '../../../shared/model/remote.ts';
import { Icon } from '../../lib/icons.tsx';
import { rpc } from '../../lib/rpc.ts';
import { can, negotiated, session, sessionConfirmed, sessionConnection } from '../../lib/session.ts';
import { toastError } from '../../lib/toasts.ts';
import { groupDigits } from '../../settings/connect-text.ts';
import { BackRow } from './bar.tsx';
import { myIdHere } from './door.ts';
import { DEVICE_CODE, oldLine } from './words.ts';

const COPIED_MS = 1600;
/** Reading remote.state lets devices in for 15 minutes; a code that stays in view longer asks again before that. */
const STILL_OPEN_MS = 10 * 60_000;
/** After a read that failed: soon again, or a scan of the code that stands there finds no device. */
const RETRY_MS = 30_000;

/** What one link said. It counts only while that link stands and is confirmed. */
interface Said<T> { link: number; value: T }

/** The code of the last answer, kept between two openings of the menu; null: none to show, or the first ask failed. */
const kept = signal<Said<CodeQr | null> | undefined>(undefined);
let turn = 0;

/** Whether this link shows its own person's code. A link of another person does not, whatever it would answer. */
export const mine = (): boolean => session.value?.kind !== 'person' && can('remote.qr');

async function load(): Promise<void> {
  const at = ++turn;
  const link = sessionConnection();
  const answer = await rpc.call('remote.qr').catch(() => undefined);
  if (at !== turn || link !== sessionConnection() || !sessionConfirmed() || !mine()) return;
  if (answer) kept.value = { link, value: answer.myId ?? null };
  else if (kept.peek()?.link !== link) kept.value = { link, value: null }; // no empty button; the next opening asks again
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

/**
 * The open company's own code for this person while the menu is `open`; undefined where there is none to show.
 * `stands`: the view the menu shows has the code in it, so it can be scanned. `old`: that view is the one for an older app.
 */
export function useCompanyCode(open: boolean, stands: boolean, old = false): CompanyCode | undefined {
  const [state, setState] = useState<Said<RemoteState>>();
  const [relay, setRelay] = useState<Said<RelayState>>();
  const last = kept.value;
  const now = negotiated.value;
  const link = sessionConnection();
  const sure = now !== null && now === session.value && mine() && (old || !myIdHere());
  const of = <T,>(said: Said<T> | undefined): T | undefined => (sure && said?.link === link ? said.value : undefined);
  const code = of(last);
  const asks = open && sure;
  const shown = asks && stands && !!code;
  useLayoutEffect(() => { // in the same step as the view: news before the first paint counts too
    if (!asks) return undefined;
    const at = sessionConnection();
    const still = () => at === sessionConnection() && sessionConfirmed();
    void load();
    const offs = [
      rpc.on('remote.updated', (next) => { if (still()) { setState({ link: at, value: next }); void load(); } }),
      rpc.on('relay.updated', (next) => { if (still()) setRelay({ link: at, value: next }); }),
    ];
    return () => { for (const off of offs) off(); };
  }, [asks, now]);
  useLayoutEffect(() => { // ends in the same step in which the code leaves the screen, so no read comes after it
    if (!shown) return undefined;
    const at = sessionConnection();
    let here = true;
    let next: ReturnType<typeof setTimeout> | undefined;
    const still = () => here && at === sessionConnection() && sessionConfirmed();
    const readIn = (ms: number) => { clearTimeout(next); next = setTimeout(read, ms); };
    const read = () => {
      clearTimeout(next);
      if (document.hidden) return; // nobody sees the code; it asks once the page is in view again
      readIn(STILL_OPEN_MS);
      if (can('remote.state')) rpc.call('remote.state').then((value) => { if (still()) setState({ link: at, value }); }, () => { if (still()) readIn(RETRY_MS); });
      if (can('remote.relay')) rpc.call('remote.relay').then((value) => { if (still()) setRelay({ link: at, value }); }, () => undefined);
    };
    read();
    document.addEventListener('visibilitychange', read);
    return () => { here = false; clearTimeout(next); document.removeEventListener('visibilitychange', read); };
  }, [shown, now]);
  if (!sure || code === null || (!code && !asks)) return undefined;
  const said = of(state);
  return { code, asking: said?.incoming ?? [], note: noteOf(said, of(relay)) };
}

/** The small code with the number under it, one button. Its place stands while the first answer is on its way. */
export function SmallCode(props: { code?: Pick<CodeQr, 'code' | 'qrDataUrl'>; button?: RefObject<HTMLButtonElement>; onPress: () => void }) {
  const digits = props.code && groupDigits(props.code.code);
  return (
    <button ref={props.button} type="button" class="my-id-show coded" aria-label={digits ? `${DEVICE_CODE} ${digits}. Show the QR code large` : DEVICE_CODE} disabled={!digits} onClick={props.onPress}>
      <span class="my-id-small-code">{props.code && <img src={props.code.qrDataUrl} alt="" />}</span>
      <span class="my-id-line-number"><span>{DEVICE_CODE}</span><span class="my-id-number">{digits}</span></span>
    </button>
  );
}

/** Both large, with Copy. `company`: the open company, which another device opens with this code. `old`: beside the one My ID. */
export function LargeCode(props: { code: Pick<CodeQr, 'code' | 'qrDataUrl'>; company?: string; old?: boolean; note?: string; onBack: () => void }) {
  const [copied, setCopied] = useState(false);
  const digits = groupDigits(props.code.code);
  useEffect(() => {
    if (!copied) return undefined;
    const timer = setTimeout(() => setCopied(false), COPIED_MS);
    return () => clearTimeout(timer);
  }, [copied]);
  const copy = async () => { // a page without a secure address has no clipboard at all: that says so too
    try { await navigator.clipboard.writeText(digits); setCopied(true); } catch (cause) { toastError(cause, 'Could not copy'); }
  };
  return (
    <>
      <BackRow onBack={props.onBack} />
      <div class="my-id-body">
        <p data-first tabIndex={-1} class="my-id-lead">{props.old ? oldLine(props.company) : `Scan or type this on your other device${props.company ? ` to open ${props.company} there` : ''}.`}</p>
        <button type="button" class="my-id-code" aria-label={props.old ? 'Back to My ID' : 'Show the code small'} onClick={props.onBack}><img src={props.code.qrDataUrl} alt={`QR code of ${DEVICE_CODE}`} /></button>
        <div class="my-id-large">
          <span>{DEVICE_CODE}</span>
          <span class="my-id-number">{digits}</span>
          <button type="button" class="icon-button small" aria-label={`Copy ${DEVICE_CODE}`} title={`Copy ${DEVICE_CODE}`} onClick={() => void copy()}><Icon name={copied ? 'check' : 'copy'} size={16} /></button>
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
