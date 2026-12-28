// The menu of a user without a company: the profile menu's own content, standing open in the middle of the window. On top the
// bar with picture, name, My ID and gear; below it a device that asks to join, the companies that lie on the user's other
// devices, and the ways to a first company. It cannot be closed: there is nothing behind it.
// One folder becomes one company. So while a request to join one is open, "New company" says so in its place.
// Owns: this menu. Never: what its views do (shell/my-id/menu.tsx, AccountView.tsx) or how a company is made (first-run.ts).

import { useEffect, useRef, useState } from 'preact/hooks';
import { deviceList } from '../lib/devices.ts';
import { can } from '../lib/session.ts';
import { go } from '../lib/router.ts';
import { rpc } from '../lib/rpc.ts';
import { settings } from '../lib/store.ts';
import { toastError } from '../lib/toasts.ts';
import { Button, Icon, MenuRows } from '../lib/ui.tsx';
import type { MenuSection } from '../lib/ui.tsx';
import { loadNews } from '../settings/company-load.ts';
import { offerRows, offersFailed, offersHere, offerSteps, useOffers } from '../settings/company-offers.ts';
import { useConnectState } from '../settings/connect-rows.tsx';
import { companyList } from '../settings/settings-lists.ts';
import { AccountView } from '../shell/AccountView.tsx';
import { CompanyTiles } from '../shell/CompanyTiles.tsx';
import { OwnFace } from '../shell/LocalProfile.tsx';
import { useMyIdMenu } from '../shell/my-id/menu.tsx';
import { BarLine, companyItems, importCompany, openCompany, settingsSection, UserBar } from '../shell/ProfileMenu.tsx';
import { goStep } from './first-run.ts';
import { companyWaits, connectLine } from './home-model.ts';

const nothing = (): void => undefined; // the menu stays open

export function HomeMenu(props: { onConnect: () => void }) {
  const gear = useRef<HTMLSpanElement>(null);
  const first = useRef<HTMLButtonElement>(null);
  const [pressed, setPressed] = useState(false); // "New company", while a request is open
  const [busy, setBusy] = useState(false);
  const { remote } = useConnectState();
  const outgoing = remote.data?.outgoing;
  const waits = companyWaits(outgoing);
  const all = companyList.items.value;
  const me = all.find((entry) => entry.current)?.profile?.id;
  const my = useMyIdMenu({
    open: true, gear, show: nothing, close: nothing, settings: () => go.settings(), devices: nothing, openCompany: (id) => openCompany({ id }),
    nameOf: (id) => all.find((entry) => entry.id === id)?.label,
  });
  const account = my.top === 'account';
  companyList.use(true);
  deviceList.use(account && can('devices.list'));
  const offered = offersHere();
  useOffers(offered);
  const added = [...offerSteps.value.values()].filter(({ at }) => at === 'in').length;
  useEffect(() => { if (added) companyList.reload(); }, [added]);
  useEffect(() => { my.begin(); requestAnimationFrame(() => first.current?.focus({ preventScroll: true })); }, []);
  useEffect(() => { if (!waits) setPressed(false); }, [waits]);

  const start = () => {
    if (waits) { setPressed(true); return; }
    setBusy(true);
    goStep('ai').catch((error) => toastError(error, 'Could not continue')).finally(() => setBusy(false));
  };
  const cancel = () => {
    setBusy(true);
    rpc.call('remote.cancel').catch((error) => toastError(error, 'Could not cancel')).finally(() => setBusy(false));
  };

  const mine = companyItems(all.filter((entry) => !entry.current && !!me && entry.profile?.id === me));
  // "No company yet" only once both lists have said so; until then, and when the look failed, the tiles say how it stands.
  const noneOffered = !offered || (offerRows.value?.length === 0 && !offersFailed.value && !loadNews.value.older?.length);
  const tiles = noneOffered ? undefined : <CompanyTiles rows={offerRows.value} close={nothing} />;
  const none = noneOffered && !mine.length && companyList.loaded.value;
  const sections: MenuSection[] = [
    ...(my.request ? [{ above: my.request, items: [] }] : []),
    { items: mine, ...(tiles ? { below: tiles } : none ? { above: <p class="home-none">No company yet</p> } : {}) },
    ...my.sections,
    {
      above: pressed && waits
        ? <div class="home-stop" role="alert"><span>You asked to join a company. Cancel that first.</span><Button class="small" variant="secondary" busy={busy} onClick={cancel}>Cancel</Button></div>
        : <button ref={first} type="button" role="menuitem" class="button primary home-new" disabled={busy} onClick={start}><Icon name="plus" size={18} />New company</button>,
      items: [
        ...(can('remote.connect') ? [{ label: 'Connect to an existing company', icon: 'plugs' as const, description: connectLine(outgoing), onSelect: props.onConnect }] : []),
        { label: 'Import a company', icon: 'download-simple' as const, description: 'An Autark export, as a new company', onSelect: () => { void importCompany(); } },
      ],
    },
    settingsSection(),
  ];
  const view = account ? <AccountView onBack={my.back} request={my.request} devices={my.devices} /> : my.body;
  return (
    <section class="profile-menu home-menu" aria-label={my.label ?? 'Your menu'} onKeyDown={(event) => { if (event.key === 'Escape' && my.top) { event.stopPropagation(); my.back(); } }}>
      <UserBar face={<OwnFace size={40} />} name={settings.value?.profile.name || 'Profile'} account={account} gear={gear} onProfile={() => my.toggle('account')} onGear={() => my.toggle('account')} title={my.title} line={my.line} qr={my.qr} />
      {my.notice}
      <BarLine />
      {view || <MenuRows sections={sections} label="Profile" />}
    </section>
  );
}
