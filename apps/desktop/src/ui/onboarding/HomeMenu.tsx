// The menu of a user without a company: the profile menu's own content, standing open in the middle of the window. On top the
// bar with picture, name and gear, under it My ID; below them a device that asks to join, the companies that lie on the user's other
// devices, and the ways to a first company. It cannot be closed: there is nothing behind it.
// One folder becomes one company. So while a request to join one runs, "New company" says so in its place, and it is not
// offered before this device has said whether one runs.
// Owns: this menu. Never: what its views do (shell/my-id/menu.tsx, AccountView.tsx) or how a company is made (first-run.ts).

import { useEffect, useRef, useState } from 'preact/hooks';
import { deviceList } from '../lib/devices.ts';
import { ANSWER_MS } from '../lib/in-time.ts';
import { can } from '../lib/session.ts';
import { go } from '../lib/router.ts';
import { rpc } from '../lib/rpc.ts';
import { settings } from '../lib/store.ts';
import { toastError } from '../lib/toasts.ts';
import { Button, Icon, MenuRows } from '../lib/ui.tsx';
import type { MenuSection } from '../lib/ui.tsx';
import { loadNews } from '../settings/company-load.ts';
import { besideTiles, offerRows, offersFailed, offersHere, offerSteps, useOffers } from '../settings/company-offers.ts';
import { joinFailed, joinStarts, useConnectState } from '../settings/connect-rows.tsx';
import { companyList } from '../settings/settings-lists.ts';
import { AccountView } from '../shell/AccountView.tsx';
import { CompanyTiles } from '../shell/CompanyTiles.tsx';
import { OwnFace } from '../shell/LocalProfile.tsx';
import { useMyIdMenu } from '../shell/my-id/menu.tsx';
import { AddMenu } from '../shell/AddMenu.tsx';
import { BarLine, companyItems, openCompany, otherUsers, settingsSection, UserBar } from '../shell/ProfileMenu.tsx';
import { myId } from '../shell/my-id/state.ts';
import { arrivingLine } from '../shell/my-id/words.ts';
import { goStep } from './first-run.ts';
import { LeftNotice } from './HomeCards.tsx';
import { connectLine, HOLDS_LINE, joinHolds, resumeSetup } from './home-model.ts';

// A window has one home. A stale My ID answer after Back must not send it straight into setup again.
let resumed = false;
const nothing = (): void => undefined; // the menu stays open

export function HomeMenu(props: { onConnect: () => void }) {
  const gear = useRef<HTMLSpanElement>(null);
  const first = useRef<HTMLButtonElement>(null);
  const [pressed, setPressed] = useState(false); // "New company", while a request is open
  const [busy, setBusy] = useState(false);
  const [plus, setPlus] = useState<HTMLElement | null>(null); // what the plus opens hangs on it
  const { remote } = useConnectState(ANSWER_MS);
  const outgoing = remote.data?.outgoing;
  const starts = joinStarts.value || !!remote.data?.starting; // a window that was loaded again did not begin it itself
  const holds = joinHolds(outgoing, starts);
  const known = remote.data !== undefined || !can('remote.state');
  const all = companyList.items.value;
  const me = all.find((entry) => entry.current)?.profile?.id;
  const my = useMyIdMenu({
    open: true, home: true, gear, show: nothing, close: nothing, settings: () => go.settings(), devices: nothing, openCompany: (id) => openCompany({ id }),
    nameOf: (id) => all.find((entry) => entry.id === id)?.label,
  });
  const account = my.top === 'account';
  companyList.use(true);
  deviceList.use(account && can('devices.list'));
  const offered = offersHere();
  useOffers(offered);
  const added = [...offerSteps.value.values()].filter(({ at }) => at === 'in').length;
  useEffect(() => { if (added) companyList.reload(); }, [added]);
  useEffect(() => { my.begin(); }, []);
  // The button takes the focus once it can be pressed, unless the person is somewhere else by then.
  useEffect(() => { if (known) requestAnimationFrame(() => { if (!document.activeElement || document.activeElement === document.body) first.current?.focus({ preventScroll: true }); }); }, [known]);
  useEffect(() => { if (!holds) setPressed(false); }, [holds]);

  const start = () => {
    if (holds) { setPressed(true); return; }
    setBusy(true);
    goStep('ai').catch((error) => toastError(error, 'Could not continue')).finally(() => setBusy(false));
  };
  const resume = resumeSetup(myId.value, known, holds);
  useEffect(() => {
    if (!resume || resumed) return;
    resumed = true;
    start();
  }, [resume]);
  const cancel = () => {
    setBusy(true);
    rpc.call('remote.cancel').catch((error) => toastError(error, 'Could not cancel')).finally(() => setBusy(false));
  };

  const others = all.filter((entry) => !entry.current && !!me && entry.profile?.id === me);
  const mine = companyItems(offered ? besideTiles(others) : others, all.find((entry) => entry.current)?.profile?.name);
  // "No company yet" only once both lists have said so; until then, and when the look failed, the tiles say how it stands.
  const noneOffered = !offered || (offerRows.value?.length === 0 && !offersFailed.value && !loadNews.value.older?.length);
  const tiles = noneOffered ? undefined : <CompanyTiles rows={offerRows.value} close={nothing} />;
  const arriving = arrivingLine(myId.value);
  const none = noneOffered && !mine.length && companyList.loaded.value;
  const sections: MenuSection[] = [
    ...(my.request ? [{ above: my.request, items: [] }] : []),
    { items: mine, ...(tiles ? { below: tiles } : none ? { above: <p class="home-none" role="status">{arriving || 'No company yet'}</p> } : {}) },
    ...my.sections,
    {
      above: <>
        {joinFailed.value && !holds && <div class="home-stop" role="alert"><span>Could not connect to the company. {joinFailed.value}</span><Button class="small" variant="secondary" onClick={() => { joinFailed.value = null; }}>OK</Button></div>}
        {!known && remote.error
          ? <div class="home-stop" role="alert"><span>Autark could not check whether this device is joining a company.</span><Button class="small" variant="secondary" busy={remote.loading} onClick={() => void remote.reload()}>Try again</Button></div>
          : holds && (pressed || holds === 'joins')
            ? <div class="home-stop" role="alert"><span>{HOLDS_LINE[holds]}</span>{holds === 'open' && <Button class="small" variant="secondary" busy={busy} onClick={cancel}>Cancel</Button>}</div>
            : <button ref={first} type="button" role="menuitem" class="button primary home-new" disabled={busy || !known} onClick={start}><Icon name="plus" size={18} />New company</button>}
      </>,
      items: [
        ...(can('remote.connect') ? [{ label: 'Connect to an existing company', icon: 'plugs' as const, description: connectLine(outgoing, starts), onSelect: props.onConnect }] : []),
      ],
    },
    ...otherUsers(all),
    settingsSection(),
  ];
  const view = account ? <AccountView onBack={my.back} request={my.request} devices={my.devices} /> : my.body;
  return (
    <section class="profile-menu home-menu" aria-label={my.label ?? 'Your menu'} onKeyDown={(event) => { if (event.key === 'Escape' && my.top) { event.stopPropagation(); my.back(); } }}>
      <UserBar face={<OwnFace size={40} />} name={settings.value?.profile.name || 'Profile'} account={account} gear={gear} onProfile={my.toggle} onGear={my.toggle} title={my.title} line={my.line} code={my.code} />
      {my.small}
      {my.notice}
      {my.top !== 'connect' && <LeftNotice />}
      <BarLine onAdd={my.top ? undefined : (event) => setPlus(event.currentTarget as HTMLElement)} />
      <AddMenu home anchor={plus} open={!!plus} onClose={() => setPlus(null)} placement="bottom-end" />
      {view || <MenuRows sections={sections} label="Profile" />}
    </section>
  );
}
