// Which view of My ID stands in the profile menu, and the parts ProfileMenu.tsx puts into its bar, its rows and its account view.
// The views lie on each other: Back, Escape and the phone's Back take one away, the gear and the QR code go straight to theirs.
// A new device's request opens in place of the QR code at once, and once when the menu is opened; left without an answer it
// stays as a line in the menu. When too many ask at once, only the code helps: it stays, with that line above it. An own request
// comes back whenever the menu opens, until it ends; leaving its view inside the menu ends it, also while the press is still on
// its way, closing the menu does not. While the open company still has its own code for this person (company-code.tsx), that one stands
// under the name, small and large, and a device that asks is answered in Settings › Devices.
// Owns: the order of the views, where the focus goes between them, how long the QR code is asked for. Never: a call or a word.

import type { ComponentChildren, RefObject } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { MyDevice, MyId, MyIdAsking } from '../../../shared/model/my-id.ts';
import { Icon } from '../../lib/icons.tsx';
import type { MenuSection } from '../../lib/popover.tsx';
import { AskRow, AskView } from './ask.tsx';
import type { Asked } from './ask.tsx';
import { BackRow, Notice, NumberLine, QrButton } from './bar.tsx';
import type { Speaker } from './bar.tsx';
import { AsksToJoin, LargeCode, SmallCode, useCompanyCode } from './company-code.tsx';
import { freshNews, MyDevices, RemoveView } from './devices.tsx';
import { ChoiceView, ConnectView } from './join.tsx';
import { QrView } from './qr.tsx';
import { loadNews } from '../../settings/company-load.ts';
import { LoadNotices } from './LoadNotices.tsx';
import { hasLeft, leaveRequest, loadMyId, myId, requestWaits, requestWanted, showQr, useMyId } from './state.ts';
import { askTitle, QUIET } from './words.ts';

type View = 'account' | 'qr' | 'ask' | 'added' | 'connect' | 'other' | 'again' | 'remove';
const LABEL: Record<View, string> = { account: 'Your account', qr: 'My ID', ask: 'My ID', added: 'My ID', connect: 'My ID', other: 'My ID', again: 'My ID', remove: 'Remove a device' };

/** The request the person has already seen: it does not open by itself a second time. */
let seen = '';
const requestOf = (asking: MyIdAsking): string => `${asking.until}:${asking.count}`;
const isNew = (state: MyId | null): boolean => !!state?.asking && !state.elsewhere && requestOf(state.asking) !== seen;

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
  /** A company of this device: its name, and its window to the front. */
  nameOf: (company: string | null) => string | undefined;
  openCompany: (company: string | null) => void;
  gear: RefObject<HTMLElement>;
}

export function useMyIdMenu(props: MyIdMenuProps) {
  const state = useMyId();
  const [views, setViews] = useState<View[]>([]);
  const stands = props.open ? views.at(-1) : undefined;
  const company = useCompanyCode(props.open, !stands || stands === 'qr'); // none once this device has the one My ID
  const [asked, setAsked] = useState<Asked>({ count: 1, kind: 'pc' }); // the last request, while its answer still stands
  const [added, setAdded] = useState('');
  const [removing, setRemoving] = useState<MyDevice>();
  const qr = useRef<HTMLButtonElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const before = useRef<MyId | null>(state);
  const number = state?.is === 'in' ? state.number : undefined;
  const top = stands === 'qr' && !number && !company?.code ? undefined : stands; // no code without a number
  const asking = state?.asking;
  const joining = state?.joining;

  /** The one way from a view to another: a name typed in the account view is saved, a request this device made ends. */
  const to = (next: View[]) => {
    if (top === 'account') (document.activeElement as HTMLElement | null)?.blur?.();
    if (top === 'connect' && !next.includes('connect')) leaveRequest();
    setViews(next);
  };
  const add = (view: View) => to([...views, view]);
  const back = () => {
    const left = views.at(-1);
    to(views.slice(0, -1));
    if (left === 'account') props.gear.current?.querySelector('button')?.focus({ preventScroll: true });
    if (left === 'qr') qr.current?.focus({ preventScroll: true });
  };
  const toggle = (view: 'account' | 'qr') => {
    if (top === view) back();
    else to(view === 'qr' && top === 'account' ? ['account', 'qr'] : [view]);
  };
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
      if (!here) return;
      requestWanted.value = false;
      const now = myId.peek();
      show.current();
      setViews(now?.asking && !now.elsewhere ? ['ask'] : []);
    });
    return () => { here = false; };
  }, [wanted]);

  // The code is asked for while the menu shows it, and runs out with the menu.
  const size = props.open && number ? (top === 'qr' ? 'large' : 'small') : null;
  useEffect(() => { showQr(size); }, [size]);
  useEffect(() => () => showQr(null), []);

  const request = asking ? requestOf(asking) : '';
  useEffect(() => {
    if (!asking) return;
    setAsked({ count: asking.count, kind: asking.kind });
    if (top === 'qr' && isNew(state) && !asking.full) add('ask'); // too many ask: the code is what helps, so it stays
    if (top === 'ask') seen = request;
  }, [request, top]);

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
  const last = useRef(top);
  useEffect(() => {
    const left = last.current;
    last.current = top;
    if (!props.open || (!state && top !== 'qr' && left !== 'qr')) return;
    const first = body.current?.querySelector<HTMLElement>('[data-first]');
    if (first) { first.focus({ preventScroll: true }); return; }
    const at = document.activeElement;
    if (at?.closest('.popover')) return;
    if (at && at !== document.body) return;
    (((top === 'qr' || left === 'qr') && qr.current) || props.gear.current?.querySelector('button'))?.focus({ preventScroll: true });
  }, [top, props.open, step]);

  const speaker: Speaker | undefined = state?.elsewhere && {
    name: props.nameOf(state.elsewhere.company),
    show: () => { props.close(); props.openCompany(state.elsewhere!.company); },
  };
  const joins = !state && company?.asking.length ? <AsksToJoin asking={company.asking} onOpen={() => { props.close(); props.devices(); }} /> : undefined;
  const row = joins ?? (asking && !state?.quiet ? <AskRow asking={asking} speaker={speaker} onOpen={() => add('ask')} /> : undefined);
  const news = state?.is === 'in' ? freshNews(state) : undefined;

  const view = (): ComponentChildren => {
    if (!state) return top === 'qr' && company?.code && <>{joins}<LargeCode code={company.code} company={props.company} note={company.note} onBack={back} /></>;
    switch (top) {
      case 'qr': return number && <>{asking && (asking.full || !isNew(state)) && <AskRow asking={asking} speaker={speaker} onOpen={() => add('ask')} />}<QrView number={number} onBack={back} onSettings={() => { props.close(); props.settings(); }} /></>;
      case 'ask': return <AskView asking={asking} asked={asking ?? asked} onLeave={back} onQr={() => to(['qr'])} onAdded={(device) => { setAdded(device); to(['added']); }} />;
      case 'added': return <><BackRow onBack={back} /><p data-first tabIndex={-1} class="my-id-added" role="status"><Icon name="check-circle" size={20} /><span>{added} was added.</span></p></>;
      case 'connect': return <ConnectView state={state} onBack={back} />;
      case 'other':
      case 'again': return <ChoiceView state={state} again={top === 'again'} onBack={back} onFirst={() => to([])} onConnect={() => add('connect')} />;
      case 'remove': return removing && <RemoveView device={removing} onBack={back} onRemoved={back} />;
      default: return undefined;
    }
  };
  const shown = view();
  const sections: MenuSection[] = [];
  if (state?.is === 'in' && (loadNews.value.loads.length || loadNews.value.waiting.length)) {
    sections.push({ items: [], above: <LoadNotices state={state} show={speaker?.show} remove={(device) => { setRemoving(device); add('remove'); }} /> });
  }
  if (news || state?.quiet) {
    sections.push({ items: [], above: <>
      {news && <button type="button" role="menuitem" class="menu-item my-id-line" onClick={() => add('account')}>{news}</button>}
      {state?.quiet && number && <button type="button" role="menuitem" class="menu-item my-id-line" onClick={() => add('qr')}>{QUIET}</button>}
    </> });
  }

  return {
    /** The view that stands in the place of the rows; the account view is ProfileMenu's own. */
    top, begin, end, back, toggle,
    body: shown ? <div ref={body} class="my-id-view">{shown}</div> : undefined,
    label: top && (top === 'ask' ? askTitle(asking ?? asked) : LABEL[top]),
    /** Instead of the name while a request is answered. */
    title: top === 'ask' ? askTitle(asking ?? asked) : undefined,
    line: top === 'qr' ? undefined : <NumberLine state={state} />,
    qr: top === 'ask' ? undefined : <QrButton state={state} button={qr} pressed={top === 'qr'} onPress={() => toggle('qr')} />,
    /** Under the bar: the open company's code, small. */
    small: top || state ? undefined : company && <SmallCode code={company.code} button={qr} onPress={() => toggle('qr')} />,
    notice: !top || top === 'account' ? <Notice state={state} speaker={speaker} onFirst={() => to([])} onConnect={() => add('connect')} onSetUpAgain={() => add('again')} /> : undefined,
    request: row,
    sections,
    devices: state?.is === 'in' ? <MyDevices state={state} speaker={speaker} onAdd={() => add('qr')} onOther={() => add('other')} onRemove={(device) => { setRemoving(device); add('remove'); }} /> : undefined,
  };
}
