// The menu of a phone without a company, the phone's twin of HomeMenu.tsx: picture, name and gear, My ID, the companies on the
// person's other devices, the ways to a first company – and behind the gear the few settings such a phone has. It asks the app
// (phone-home.ts) and My ID (shell/my-id/door.ts) and nobody else: there is no PC here that could answer.
// Owns: this menu and its settings page. Never: rpc, a list of a company, what the views of My ID do (shell/my-id/menu.tsx).

import type { MutableRef } from 'preact/hooks';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import { setPhoneUsage, usePhoneUsage } from '../lib/phone-usage.ts';
import { toastError } from '../lib/toasts.ts';
import { Icon, MenuRows } from '../lib/ui.tsx';
import type { MenuSection } from '../lib/ui.tsx';
import { onNative, sendNative } from '../pwa/native-port.ts';
import { loadNews } from '../settings/company-load.ts';
import { offerRows, offersFailed, offersHere, useOffers } from '../settings/company-offers.ts';
import { Row, Toggle } from '../settings/controls.tsx';
import { CompanyTiles } from '../shell/CompanyTiles.tsx';
import { Badge, Photo } from '../shell/LocalProfile.tsx';
import { useMyIdMenu } from '../shell/my-id/menu.tsx';
import { myId } from '../shell/my-id/state.ts';
import { BarLine, UserBar } from '../shell/ProfileMenu.tsx';
import { LeftNotice } from './HomeCards.tsx';
import { NAME_MAX, typedName } from './home-model.ts';
import { askCompany, askLook, callHome, type HomeLook } from './phone-home.ts';

const nothing = (): void => undefined; // the menu stays open

/** `step`: what the phone's Back does here; false when the menu itself stands there. */
export function PhoneHomeMenu(props: { look: HomeLook; choose: () => void; create: () => void; step: MutableRef<(() => boolean) | undefined> }) {
  const { look } = props;
  const gear = useRef<HTMLSpanElement>(null);
  const [busy, setBusy] = useState(false);
  const my = useMyIdMenu({ open: true, gear, show: nothing, close: nothing, settings: nothing, devices: nothing, openCompany: nothing, nameOf: () => undefined });
  const offered = offersHere();
  useOffers(offered);
  useEffect(() => { my.begin(); }, []);
  // The app has the name and the picture. In a My ID joined a moment ago they come later than the way in, with one of its next news.
  const news = myId.value;
  useEffect(() => { void askLook('look').catch(() => undefined); }, [news]);
  props.step.current = () => { if (!my.top) return false; my.back(); return true; };
  useEffect(() => () => { props.step.current = undefined; }, []);

  const ask = (what: Promise<unknown>, failed: string) => {
    setBusy(true);
    what.catch((error) => toastError(error, failed)).finally(() => setBusy(false));
  };
  // "No company yet" only once the look has said so; until then, and when it failed, the tiles say how it stands.
  const none = !offered || (offerRows.value?.length === 0 && !offersFailed.value && !loadNews.value.older?.length);
  const sections: MenuSection[] = [
    ...(my.request ? [{ above: my.request, items: [] }] : []),
    none ? { above: <p class="home-none">No company yet</p>, items: [] } : { items: [], below: <CompanyTiles rows={offerRows.value} close={nothing} /> },
    ...my.sections,
    {
      above: look.creation
        ? <button type="button" role="menuitem" class="button primary home-new" disabled={busy} onClick={props.create}><Icon name="plus" size={18} />{look.creation}</button>
        : <p class="home-none">This phone can’t host another company here. Connect one below or create it on a PC.</p>,
      items: [{ label: 'Connect to an existing company', icon: 'plugs' as const, description: 'Enter its Company ID', onSelect: () => ask(askCompany(), 'Could not continue') }],
    },
    ...(look.adding ? [{ items: [{ label: 'Done', onSelect: () => ask(callHome('done'), 'Could not go back') }] }] : []),
    { items: [{ label: 'Feedback', icon: 'megaphone' as const, onSelect: () => ask(callHome('feedback'), 'Could not open feedback') }] },
  ];
  const view = my.top === 'account' ? <Settings look={look} request={my.request} devices={my.devices} onBack={my.back} /> : my.body;
  return (
    <section class="profile-menu home-menu" aria-label={my.label ?? 'Your menu'} onKeyDown={(event) => { if (event.key === 'Escape' && my.top) { event.stopPropagation(); my.back(); } }}>
      <UserBar face={<Badge name={look.name ?? ''} photo={look.picture} size={40} />} name={look.name ?? 'Profile'} account={false} gear={gear} onProfile={my.toggle} onGear={my.toggle} title={my.title} line={my.line} />
      {my.small}
      {my.notice}
      {my.top !== 'connect' && <LeftNotice />}
      <BarLine onAdd={my.top ? undefined : props.choose} />
      {view || <MenuRows sections={sections} label="Profile" />}
    </section>
  );
}

function Settings(props: { look: HomeLook; request: ComponentChildren; devices: ComponentChildren; onBack: () => void }) {
  const { look } = props;
  const [typed, setTyped] = useState<string>(); // undefined: as the app has it, also when that comes later
  const [busy, setBusy] = useState(false);
  const [beta, setBeta] = useState<boolean>();
  const usage = usePhoneUsage();
  // The app from the store takes its updates from there: nothing to choose.
  useEffect(() => {
    if (!look.own) return undefined;
    const off = onNative('beta', (msg) => { setBeta(msg.on === true); });
    sendNative({ t: 'beta' });
    return off;
  }, [look.own]);

  const save = (name: string | undefined, picture: string | undefined) => {
    if (!name || (name === look.name && picture === look.picture)) { setTyped(undefined); return; }
    setBusy(true);
    askLook('rename', { name, picture: picture ?? null }).catch((error) => toastError(error, 'Could not save')).finally(() => { setTyped(undefined); setBusy(false); });
  };
  return (
    <div class="home-settings">
      <button type="button" class="menu-item" onClick={props.onBack}><Icon name="arrow-left" size={18} /><span class="menu-label">Back</span></button>
      <label class="first-run-field">
        <span>Name</span>
        <input class="input" autoComplete="name" maxLength={NAME_MAX} value={typed ?? look.name ?? ''} disabled={busy}
          onInput={(event) => setTyped(event.currentTarget.value)} onBlur={(event) => save(typedName(event.currentTarget.value), look.picture)}
          onKeyDown={(event) => { if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); event.currentTarget.blur(); } }} />
      </label>
      {look.name && <Photo name={look.name} photo={look.picture} disabled={busy} change={(value) => save(look.name, value)} />}
      {props.request}
      {props.devices}
      {usage && <Row label={usage.title} hint={usage.text}><Toggle label={usage.title} checked={usage.on} onChange={setPhoneUsage} /></Row>}
      {beta !== undefined && <Row label="Beta versions" hint="New versions first."><Toggle label="Beta versions" checked={beta} onChange={(on) => { sendNative({ t: 'beta', on }); }} /></Row>}
      <p class="first-run-note">Autark {look.app}</p>
    </div>
  );
}
