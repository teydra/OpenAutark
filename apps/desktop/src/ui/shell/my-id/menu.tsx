// Which view of My ID stands in the profile menu, and the parts ProfileMenu.tsx puts into and under its bar, into its rows and its account
// view. The views lie on each other: Back, Escape and the phone's Back take one away, the gear goes straight to its own. My ID
// stands small in the menu's first view alone: the account view with the devices and every other view go without it.
// A new device's request opens in place of the large My ID at once, and once when the menu is opened; left without an answer it
// stays as a line in the menu. When too many ask and a phone can scan the code, it stays, with that line above it. An own request
// comes back whenever the menu opens, until it ends; leaving its view inside the menu ends it, also while the press is still on
// its way, closing the menu does not. While the open company still has its own code for this person (company-code.tsx), that one stands
// beside the name and large, and a device that asks is answered in Settings › Devices. Beside the one My ID it has the view 'old': its row
// stands under the large number, and under the bar while this device has no number, so an iPhone never waits for one.
// Owns: the order of the views, where the focus goes between them, how long the QR code is asked for. Never: a call or a word.

import type { ComponentChildren, RefObject } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { MyDevice, MyId, MyIdAsking } from '../../../shared/model/my-id.ts';
import type { MenuSection } from '../../lib/popover.tsx';
import { AskRow, AskView } from './ask.tsx';
import type { Asked } from './ask.tsx';
import { friends, show as showPeople } from '../friends/state.ts';
import { newsLine, PEOPLE, PEOPLE_LINE } from '../friends/words.ts';
import { BackRow, freshKey, MyIdButton, MyIdCode, Notice, OldRow, WaitsLine } from './bar.tsx';
import type { Speaker } from './bar.tsx';
import { AsksToJoin, LargeCode, mine, SmallCode, useCompanyCode } from './company-code.tsx';
import { freshNews, MyDevices, RemoveView } from './devices.tsx';
import { friendsHere, qrOn } from './door.ts';
import { ChoiceView, ConnectView } from './join.tsx';
import { Added, QrView } from './qr.tsx';
import { OwnView } from './own.tsx';
import { LoadNotices, waitingLines } from './LoadNotices.tsx';
import { deskRound, endQr, hasLeft, leaveRequest, loadMyId, myId, myIdQr, qrFailed, requestWaits, requestWanted, showQr, useMyId } from './state.ts';
import { askTitle, codeHelps, DEVICE_CODE, deviceName, NO_OLD_CODE, quietLine } from './words.ts';

type View = 'account' | 'qr' | 'old' | 'ask' | 'added' | 'connect' | 'other' | 'again' | 'remove';
const LABEL: Record<View, string> = { account: 'Your account', qr: 'My ID', old: DEVICE_CODE, ask: 'My ID', added: 'My ID', connect: 'My ID', other: 'My ID', again: 'My ID', remove: 'Remove a device' };

/** The request the person has already seen: it does not open by itself a second time. */
let seen = '';
const requestOf = (asking: MyIdAsking): string => `${asking.until}:${asking.count}:${asking.entry?.group ?? ''}`;
const isNew = (state: MyId | null): boolean => !!state?.asking && !state.elsewhere && requestOf(state.asking) !== seen;

/** Whether the window or the app is in view. */
function useInView(): boolean {
  const [inView, setInView] = useState(() => !document.hidden);
  useLayoutEffect(() => {
    const update = () => setInView(!document.hidden);
    update();
    document.addEventListener('visibilitychange', update);
    return () => document.removeEventListener('visibilitychange', update);
  }, []);
  return inView;
}

export interface MyIdMenuProps {
  open: boolean;
  /** Opens the profile menu, and closes it. */
  show: () => void;
  close: () => void;
  settings: () => void;
  /** Settings › Devices, where a device that asks for the open company is let in. */
  devices: () => void;
  /** The open company's name, where this page knows it. */
  company?: string;
  /** No company is open (HomeMenu.tsx), so there is no code of one either. */
  home?: boolean;
  /** A company of this device: its name, and its window to the front. */
  nameOf: (company: string | null) => string | undefined;
  openCompany: (company: string | null) => void;
  gear: RefObject<HTMLElement>;
}

export function useMyIdMenu(props: MyIdMenuProps) {
  const state = useMyId();
  const [views, setViews] = useState<View[]>([]);
  const stands = props.open ? views.at(-1) : undefined;
  const company = useCompanyCode(props.open, !stands || stands === 'qr' || stands === 'old', stands === 'old'); // beside the one My ID only in 'old'
  const [asked, setAsked] = useState<Asked & { group?: string }>({ count: 1, kind: 'pc' }); // the last request, while its answer still stands
  const [added, setAdded] = useState('');
  const [removing, setRemoving] = useState<MyDevice>();
  const small = useRef<HTMLButtonElement>(null);
  const older = useRef<HTMLButtonElement>(null);
  const last = useRef<View>(); // the view before this one: the focus goes back to where it was opened
  const body = useRef<HTMLDivElement>(null);
  const before = useRef<MyId | null>(state);
  const number = state?.is === 'in' ? state.number : undefined;
  const top = (stands === 'qr' && !number && !company?.code) || (stands === 'old' && !state) ? undefined : stands; // nothing to show large without a number
  const asking = state?.asking;
  const joining = state?.joining;
  // A new group gets a fresh field and buttons. When the last request ends keep its view for an answer already coming.
  const group = asking ? asking.entry?.group : asked.group;
  const round = deskRound.value;
  const latest = useRef(views);
  latest.current = views;
  const previous = useRef(round);
  useLayoutEffect(() => {
    if (previous.current === round) return;
    previous.current = round;
    seen = '';
    before.current = null;
    setRemoving(undefined);
    setAdded('');
    setAsked({ count: 1, kind: 'pc' });
    // The account and the QR view can show fresh data. Never restore an unanswered form, even over the same number.
    setViews((stack) => stack.filter((view) => view === 'account' || view === 'qr'));
  }, [round]);

  /** The one way from a view to another: a name typed in the account view is saved, a request this device made ends. */
  const to = (next: View[]) => {
    if (latest.current !== views || round !== deskRound.peek()) return; // a reply after Back or a new connection
    if (top === 'account') (document.activeElement as HTMLElement | null)?.blur?.();
    if (top === 'connect' && !next.includes('connect')) leaveRequest();
    setViews(next);
  };
  const add = (view: View) => to([...views, view]);
  const back = () => {
    const left = views.at(-1);
    to(views.slice(0, -1));
    if (left === 'account') props.gear.current?.querySelector('button')?.focus({ preventScroll: true });
  };
  /** The gear. */
  const toggle = () => { if (top === 'account') back(); else to(['account']); };
  /** What stands there as the menu opens. */
  const begin = () => {
    const now = myId.peek();
    setViews(!now || now.elsewhere ? [] : now.joining ? ['connect'] : isNew(now) && !now.quiet ? ['ask'] : []);
  };
  const end = () => {
    if (top === 'account') (document.activeElement as HTMLElement | null)?.blur?.();
    setViews([]);
  };

  // Opened from outside: a tap on the notice that a new device asks. It counts as followed only once the menu opens: when this
  // menu goes away while the state is asked for (the phone's frame draws a new one per screen), the next one takes it over.
  const wanted = requestWaits();
  const show = useRef(props.show);
  show.current = props.show;
  useEffect(() => {
    if (!wanted) return undefined;
    let here = true;
    void loadMyId().then(() => {
      if (!here || round !== deskRound.peek()) return;
      requestWanted.value = false;
      const now = myId.peek();
      show.current();
      setViews(now?.asking && !now.elsewhere ? ['ask'] : []);
    });
    return () => { here = false; };
  }, [wanted]);

  // The code is asked for while it stands on the screen: small in the bar, large in its own view. Every other view, a closed
  // menu and a hidden window end it; what comes back is a fresh one. Without a code in this build nothing is asked. At once with
  // the view, not after the next paint: news between the two would ask for a code that no longer stands there.
  const seenNow = useInView();
  const size = props.open && seenNow && number && qrOn.value ? (!top ? 'small' : top === 'qr' ? 'large' : null) : null;
  useLayoutEffect(() => { showQr(size); }, [size, round]);
  useLayoutEffect(() => endQr, [props.open]);

  // Only the picture for this number: while a new one loads the old one may still be here. Where no picture stands, the way to it
  // is offered unless the last try failed (`canShow`).
  const code = myIdQr.value;
  const qr = size && code && code.number === number ? code.qrDataUrl : undefined;
  const canShow = !!number && qrOn.value && !qrFailed.value;
  const keepQr = !!asking?.full && codeHelps(asking.kind, asking.digits) && canShow;
  const request = asking ? requestOf(asking) : '';
  useEffect(() => {
    if (!asking) return;
    setAsked({ count: asking.count, kind: asking.kind, group: asking.entry?.group, digits: asking.digits, tap: asking.tap });
    if (top === 'qr' && isNew(state) && !keepQr) add('ask');
    if (top === 'ask') seen = request;
  }, [request, top, keepQr]);

  // An own request that began while the rows stood there (the phone app's scanner) shows; one that ended well leads to the devices.
  useEffect(() => {
    const was = before.current;
    before.current = state;
    if (!state || !props.open) return;
    if (joining && !was?.joining && !top && !state.elsewhere && !hasLeft()) setViews(['connect']);
    if (top === 'connect' && was?.joining && !joining && state.is === 'in' && (was.joining.proved || was.is !== 'in' || was.number !== state.number)) setViews(['account']);
  }, [state]);

  // The focus follows the view: into its field or to its sentence, else to where it was lost from. Never onto Back, which
  // would stand there lit up as if it were meant.
  const step = joining && `${joining.stop ?? ''}:${joining.digits ?? ''}:${joining.proved ?? ''}`;
  useEffect(() => {
    const came = last.current;
    last.current = top;
    if (!props.open || (!state && top !== 'qr' && came !== 'qr')) return;
    const first = body.current?.querySelector<HTMLElement>('[data-first]');
    if (first) { first.focus({ preventScroll: true }); return; }
    const at = document.activeElement;
    if (at?.closest('.popover')) return;
    if (at && at !== document.body) return;
    ((came === 'qr' && small.current) || (came === 'old' && older.current) || props.gear.current?.querySelector('button'))?.focus({ preventScroll: true });
  }, [top, props.open, step, top === 'ask' ? group : undefined]);

  const speaker: Speaker | undefined = state?.elsewhere && {
    name: props.nameOf(state.elsewhere.company),
    show: () => { props.close(); props.openCompany(state.elsewhere!.company); },
  };
  const joins = (!state || top === 'old') && company?.asking.length ? <AsksToJoin asking={company.asking} onOpen={() => { props.close(); props.devices(); }} /> : undefined;
  // Silent requests wait behind the QR code; without one they stand here, or nobody would find them.
  const row = joins ?? (asking && !(state?.quiet && (top ? canShow : qr)) ? <AskRow asking={asking} speaker={speaker} onOpen={() => add('ask')} /> : undefined);
  const news = state?.is === 'in' ? freshNews(state) : undefined;

  const view = (): ComponentChildren => {
    if (!state) return top === 'qr' && company?.code && <>{joins}<LargeCode code={company.code} company={props.company} note={company.note} onBack={back} /></>;
    switch (top) {
      case 'qr': return number && <>{asking && (keepQr || !isNew(state)) && <AskRow asking={asking} speaker={speaker} onOpen={() => add('ask')} />}<QrView number={number} qr={qr} coming={canShow} full={asking?.full ? asking.kind : undefined} onBack={back} onOld={mine() ? () => add('old') : undefined} onSettings={() => { props.close(); props.settings(); }} /></>;
      case 'old': return company?.code
        ? <>{joins}<LargeCode old code={company.code} company={props.company} note={company.note} onBack={back} /></>
        : <><BackRow onBack={back} /><p data-first tabIndex={-1} class="my-id-lead" role="status">{company ? '' : NO_OLD_CODE}</p></>;
      case 'ask': {
        const { tap, kind } = asking ?? asked;
        const onAdded = (device: string) => { setAdded(device); to(['added']); };
        if (tap) return <OwnView key={tap.id} id={tap.id} kind={kind} waits={!!asking} onLeave={back} onAdded={onAdded} />;
        return <AskView key={group} asking={asking} asked={asking ?? asked} onLeave={back} onQr={canShow ? () => to(['qr']) : undefined} onAdded={onAdded} />;
      }
      case 'added': return <><BackRow onBack={back} /><p data-first tabIndex={-1} class="my-id-added" role="status"><Added name={added} device={state.devices.findLast((device) => !device.here && !device.left && deviceName(device) === added)} /></p></>;
      case 'connect': return <ConnectView state={state} onBack={back} />;
      case 'other':
      case 'again': return <ChoiceView state={state} again={top === 'again'} onBack={back} onFirst={() => to([])} onConnect={() => add('connect')} />;
      case 'remove': return removing && <RemoveView device={removing} onBack={back} onRemoved={back} />;
      default: return undefined;
    }
  };
  const shown = view();
  const sections: MenuSection[] = [];
  if (state?.is === 'in' && waitingLines(state).length) {
    sections.push({ items: [], above: <LoadNotices state={state} show={speaker?.show} remove={(device) => { setRemoving(device); add('remove'); }} /> });
  }
  if (friendsHere()) sections.push({ items: [{ label: PEOPLE, icon: 'users', description: PEOPLE_LINE, hint: newsLine(friends.value), onSelect: () => { props.close(); showPeople(); } }] });
  if (news || state?.quiet) {
    sections.push({ items: [], above: <>
      {news && <button type="button" role="menuitem" class="menu-item my-id-line" onClick={() => add('account')}>{news}</button>}
      {state?.quiet && number && (qr
        ? <button type="button" role="menuitem" class="menu-item my-id-line" onClick={() => add('qr')}>{quietLine(true)}</button>
        : <p class="my-id-line">{quietLine(false)}</p>)}
    </> });
  }

  return {
    /** The view that stands in the place of the rows; the account view is ProfileMenu's own. */
    top, begin, end, back, toggle,
    body: shown ? <div ref={body} class="my-id-view" onKeyDownCapture={freshKey}>{shown}</div> : undefined,
    label: top && (top === 'ask' ? askTitle(asking ?? asked) : !state && top === 'qr' ? DEVICE_CODE : LABEL[top]),
    /** Instead of the name while a request is answered. */
    title: top === 'ask' ? askTitle(asking ?? asked) : undefined,
    line: <WaitsLine state={state} />,
    /** In the bar: the person's own My ID, or the open company's code while this device has none. */
    code: top ? undefined : state
      ? <MyIdCode state={state} button={small} onPress={() => to(['qr'])} />
      : company && <SmallCode code={company.code} button={small} onPress={() => to(['qr'])} />,
    /** Under the bar: the number, where My ID has no code to show. */
    small: top || !state ? undefined : <MyIdButton state={state} button={small} onPress={() => to(['qr'])} />,
    notice: !top || top === 'account' ? <>
      <Notice state={state} speaker={speaker} onFirst={() => to([])} onConnect={() => add('connect')} onSetUpAgain={() => add('again')} onOther={() => add('other')} />
      {!top && state && !number && !props.home && mine() && <OldRow button={older} onPress={() => add('old')} />}
    </> : undefined,
    request: row,
    sections,
    devices: state?.is === 'in' ? <MyDevices state={state} speaker={speaker} onAdd={() => add('qr')} onOther={() => add('other')} onRemove={(device) => { setRemoving(device); add('remove'); }} /> : undefined,
  };
}
