// Settings › Devices, the same on a computer and on my phone (its secure tunnel reaches remote.* / devices.*):
// "Agents on this phone" (the full Android app only): the phone's own switch for agents (PhoneAgentsGroup.tsx).
// "This phone" (a phone or browser only): install, notifications, delete from this phone; where the app has no such switch also shared files and
// "Use this phone as a PC" (PhonePcRow.tsx); first, in the website's Lite app only, "Whole version" (FullVersionRow, 24.12.2026).
// "Devices" (2.1.163): each person with their picture, the one using this page first, and below them their devices
// (device-people.ts), this one first and marked; a PC inside a phone's app stands under its phone. The company's other users with their
// devices stand in one closed list below the person's own (OtherUsers, 23.12.2026): every user removes any device there, a CEO's too. A row says whether the device
// is connected now, else when it was last seen, and below that what it is. Its "…" / right-click menu: Rename, Agents off
// (COMM_ONLY), Belongs to (BelongsTo.tsx), Start, Remove; a PC that can be started from here has Start in its row too
// (device-start.ts, 23.12.2026); a PC's row names its security mode, the same on every device, and a
// member's PC's has Security… on a CEO's device (2.1.83).
// One that is on hold (Device.held) has only Keep and Remove, in its row: it came in after another device was removed. The same
// for one whose removal is in doubt (28.12.2026, runtime/company/asks.ts), also when it is out already or is the PC that answers.
// "Add a device" (above the devices while one asks to join): those asking, then "Join code" (InviteRows.tsx, 2.1.87), a one-time
// code for a cloud PC that joins without anyone accepting. No other code stands here (28.12.2026): My ID is in the profile menu,
// the Company ID under Team, +, and another company's code goes into the "+" of the profile menu (ProfileMenu.tsx). Its hint says
// where both stand, also when there is no row: instructions of an older version send people here for them.
// "Synced folders" (SyncedFolders.tsx), once the AI has set one up.
// "Cloud machine" (CloudMachineRows.tsx, 2.1.107): it is no device, so it has a group of its own.
// PCs update themselves and connections need no settings here; the AI changes `devices.*` in settings.json.
// On a phone or browser the last live list is kept (device-wake.ts) and shown while no PC answers, so it can start one.
// Owns: these groups and rows. Never: shows keys or a link's secret as text.

import { useEffect, useRef, useState } from 'preact/hooks';
import type { Device } from '../../shared/model/devices.ts';
import type { RemoteState } from '../../shared/model/remote.ts';
import { AgentAvatar, Avatar } from '../lib/avatar.tsx';
import { openContextMenu } from '../lib/context-menu.tsx';
import { deviceList } from '../lib/devices.ts';
import { dayMonth, seenTime } from '../lib/format.ts';
import { Icon, type IconName } from '../lib/icons.tsx';
import { livesHere, phonePcMayGo, usePhonePc } from '../lib/phone-pc.ts';
import { isPersonSession, people } from '../lib/people.ts';
import { openExternal, platform } from '../lib/platform.ts';
import type { MenuSection } from '../lib/popover.tsx';
import { navigate } from '../lib/router.ts';
import { rpc } from '../lib/rpc.ts';
import { can, session } from '../lib/session.ts';
import { disablePush, enablePush, installAvailable, isStandalone, promptInstall, pushStatus } from '../pwa/install.ts';
import { forgetThisPhone, inNativeApp, isAndroidApp, isPhoneApp } from '../pwa/native.ts';
import { nativeCan, sendNative } from '../pwa/native-port.ts';
import { phoneStatus } from '../pwa/phone-companies.ts';
import { BelongsTo } from './BelongsTo.tsx';
import { ClipboardHere } from './clipboard-here.tsx';
import { CloudMachineRows } from './CloudMachineRows.tsx';
import { IncomingRow } from './connect-incoming.tsx';
import { useConnectState } from './connect-rows.tsx';
import { addOwnHint, ADD_PERSON_HINT, AI_CONSENT_HINT, BELONGS_TO, COMM_ONLY, COMM_ONLY_OFF, deviceFacts, deviceState, forgetHint, FULL_VERSION_HINT, heldHint, hereMark, INSIDE_THIS, insideHint, keepBody, linkHint, NOBODYS_DEVICES, OTHER_USERS, PRIVACY_URL, pushHint } from './connect-text.ts';
import { phoneOffers } from './company-offers.ts';
import { Group, Row, Toggle, useAsync, useInline } from './controls.tsx';
import { SyncedFolders } from './SyncedFolders.tsx';
import { myIdHere } from '../shell/my-id/door.ts';
import { apart, countDevices, devicePeople, type DeviceNode, type DevicePerson } from './device-people.ts';
import { START, STARTING, startPc, startView, useWaiting } from './device-start.ts';
import { keepDevices, keptDevices, unreachableView } from './device-wake.ts';
import { InviteRows } from './InviteRows.tsx';
import { IphoneNativeRow } from './IphoneNativeRow.tsx';
import { phoneSwitchHint, switchedOnPhone, usePhoneAgents } from '../lib/agents-phone.ts';
import { PhoneAgentsGroup, SharedFilesRow } from './PhoneAgentsGroup.tsx';
import { PhonePcRow } from './PhonePcRow.tsx';
import { hereTitle } from './place.ts';
import { removeQuestion } from './remove-question.tsx';
import { modeTitle } from './security-model.ts';
import { shownPc } from './SecurityPage.tsx';

/** How often this page reads the list again: a phone's contact with the PC that answers comes with no event. */
const FRESH_MS = 60_000;

/** The device list: the window's one list (lib/devices.ts – live from the device, again whenever the connection opens, kept
 *  current by its events); on a phone or browser the kept one until then. */
export function useDevices() {
  const open = rpc.status.value === 'open';
  const live = deviceList.use();
  const answered = !can('devices.list') ? [] : deviceList.loaded.value ? live : undefined;
  const [kept, setKept] = useState<Device[] | undefined>(undefined);
  const keeps = platform !== 'desktop';
  useEffect(() => { if (keeps) void keptDevices().then(setKept); }, []);
  useEffect(() => { if (keeps && open && answered && can('devices.list')) void keepDevices(answered); }, [answered]);
  useEffect(() => {
    if (!open) return undefined;
    const timer = setInterval(() => { if (document.visibilityState === 'visible') deviceList.reload(); }, FRESH_MS);
    return () => clearInterval(timer);
  }, [open]);
  const data = answered ?? kept;
  // while no device answers this page, nothing in the list is reachable from here
  return { data: keeps && data && !(open && answered) ? unreachableView(data) : data, error: data ? null : deviceList.error.value };
}

export const deviceIcon = (device: Device): IconName => (device.kind === 'phone' ? 'device-mobile' : device.kind === 'browser' ? 'globe' : device.caps.onPhone ? 'terminal-window' : 'monitor');

/** Remove, the same here and in the profile menu's account view (shell/AccountView.tsx): who may; its question is remove-question.tsx. */
export const canRemove = (device: Device): boolean => (device.status !== 'revoked' || device.held?.pair !== undefined) && can('devices.revoke'); // every user, any device, also the PC that answers this page (company/remove-self.ts)

/** Keep, for a device on hold: it lets it in, so it asks first; nothing is lost by it. Where another device goes for it, that one is named first. */
const keepQuestion = (device: Device) => ({
  title: device.held?.pair?.out ? `Remove ${device.held.pair.out} and keep ${device.name}?` : `Keep ${device.name}?`, body: keepBody(device), yes: 'Keep', calm: !device.held?.pair?.out,
  run: async () => { await rpc.call('devices.keep', { id: device.id }); deviceList.reload(); },
});

/** One device, and below a phone the PC inside its app (`under`: it is that PC). */
function DeviceRow(props: { node: DeviceNode; ceo: boolean; under?: boolean }) {
  const { device, here, twin } = props.node;
  const [renaming, setRenaming] = useState(false);
  const [giving, setGiving] = useState(false);
  const [commOnly, setCommOnly] = useState(device.commOnly === true);
  useEffect(() => { if (device.commOnly !== undefined) setCommOnly(device.commOnly); }, [device.commOnly]);
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => { if (renaming) field.current?.select(); }, [renaming]);
  const inline = useInline();
  const finish = (name: string) => {
    setRenaming(false);
    if (name.trim() && name.trim() !== device.name) void inline.run(() => rpc.call('devices.rename', { id: device.id, name: name.trim() }));
  };
  const remove = () => inline.ask(removeQuestion(device));
  const held = device.status === 'revoked' && !device.held?.pair ? undefined : device.held; // on hold: nothing but Keep and Remove, both in the row
  const keepable = held?.keep === true && can('devices.keep');
  const keep = () => inline.ask(keepQuestion(device));
  // the runtime refuses while an agent has its home there – its words are the row's error
  const flipCommOnly = async () => {
    const on = !commOnly;
    if (await inline.run(() => rpc.call('devices.commOnly', { id: device.id, on }))) setCommOnly(on);
  };
  const start = startView(device); // Autark closed on a PC of mine: started from here
  const removable = (!here || device.self) && canRemove(device) && !(device.self && held?.pair); // it is out itself: its status line deletes it; the phone in hand has "Forget this phone"; the PC in its own window goes too (5.1.20)
  // 2.1.83: a CEO's device sets a member's PC's mode and switches on Settings › Security (shownPc picks it there)
  const securable = props.ceo && device.kind === 'pc' && device.member === true && !device.self && device.status !== 'revoked' && can('devices.setSecurity');
  const givable = platform === 'desktop' && props.ceo && can('devices.give') && device.status !== 'revoked' && device.kind !== 'browser'; // a browser is whose sign-in it holds
  const now = { ...device, commOnly };
  const onPhone = switchedOnPhone(now, deviceList.items.value); // 2.1.101: no second switch here that contradicts the phone's own
  const sections = (): MenuSection[] => [{ items: held ? [
    ...(keepable ? [{ label: 'Keep', onSelect: () => void keep() }] : []),
    ...(removable ? [{ label: 'Remove', danger: true, onSelect: () => void remove() }] : []),
  ] : [
    ...(can('devices.rename') ? [{ label: 'Rename', onSelect: () => setRenaming(true) }] : []),
    ...(can('devices.commOnly') && device.status !== 'revoked' && !onPhone ? [{ label: commOnly ? COMM_ONLY_OFF : COMM_ONLY, onSelect: () => void flipCommOnly() }] : []),
    ...(givable ? [{ label: BELONGS_TO, onSelect: () => setGiving(true) }] : []),
    ...(securable ? [{ label: 'Security…', onSelect: () => { shownPc.value = device.id; navigate({ view: 'settings', section: 'security' }); } }] : []),
    ...(start.button && !start.busy ? [{ label: START, onSelect: () => void startPc(device) }] : []),
    ...(removable ? [{ label: 'Remove', danger: true, onSelect: () => void remove() }] : []),
  ] }];
  const label = renaming
    ? <input ref={field} class="set-input" aria-label="Device name" maxLength={60} defaultValue={device.name}
      onBlur={(event) => finish(event.currentTarget.value)}
      onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); if (event.key === 'Escape') { event.currentTarget.value = device.name; event.currentTarget.blur(); } }} />
    : <><Icon name={deviceIcon(device)} size={20} class="device-icon" /> {device.n !== undefined && <span class="device-n" title={`Device ${device.n}`}>{device.n}</span>} <span class="device-name">{device.name}</span></>;
  const state = deviceState(device, seenTime, { here, open: rpc.status.value === 'open', waiting: start.waiting === true });
  // "Agents off" counts now, so it stands with the state; the rest is quiet
  const off = !commOnly ? '' : !onPhone ? COMM_ONLY : device.kind === 'phone' ? phoneSwitchHint(now) : '';
  const facts = [
    ...(props.under ? [INSIDE_THIS] : [...deviceFacts(device, { here, ...((twin || held) && device.pairedAt ? { added: dayMonth(device.pairedAt) } : {}) }), insideHint(device, deviceList.items.value)]),
    device.kind === 'pc' ? device.caps.version ?? '' : '',
    device.kind === 'pc' && device.security ? modeTitle(device.security.mode) : '', // the same on every device (2.1.83)
    onPhone && !off ? phoneSwitchHint(now) : '', linkHint(device), heldHint(device),
  ].filter(Boolean).join(' · ');
  const hint = (
    <>
      <span class="device-state">{here && <span class="device-here">{hereMark(device.kind)}</span>}<span class={`dot ${state.dot}`} aria-hidden="true" /><span>{[state.text, off].filter(Boolean).join(' · ')}</span></span>
      <span class="device-facts">{facts}</span>
    </>
  );
  return (<>
    <Row class={`device-row${props.under ? ' under' : ''}`} label={label} hint={hint} menu={sections}
      inline={start.error && !inline.asking && !inline.error ? { ...inline, error: start.error } : inline}>
      {keepable && <button type="button" class="button secondary small" aria-label={`Keep ${device.name}`} onClick={() => void keep()}>Keep</button>}
      {held && removable && <button type="button" class="button ghost small" aria-label={`Remove ${device.name}`} onClick={() => void remove()}>Remove</button>}
      {start.button && !held && (
        <button type="button" class="button secondary small device-start" aria-label={`${start.busy ? STARTING : START} ${device.name}`} disabled={start.busy} onClick={() => void startPc(device)}>{start.busy ? STARTING : START}</button>
      )}
      {!held && sections()[0]!.items.length > 0 && (
        <button type="button" class="button ghost small device-more" aria-label={`More for ${device.name}`} aria-haspopup="menu" title="More"
          onClick={(event) => { const box = event.currentTarget.getBoundingClientRect(); openContextMenu(box.left, box.bottom, sections(), event.currentTarget); }}>…</button>
      )}
    </Row>
    {!props.under && !held && device.status !== 'revoked' && device.kind === 'phone' && /ios|iphone/i.test(device.caps.os ?? device.name) && platform === 'desktop' && can('iphoneNative.state') && <IphoneNativeRow device={device.id} />}
    {givable && <BelongsTo device={device} open={giving} onClose={() => setGiving(false)} />}
    {props.node.inside.map((node) => <DeviceRow key={node.device.id} node={node} ceo={props.ceo} under />)}
  </>);
}

/** A person and their devices. Devices nobody is known for get words above them only beside a person's (`named`). */
function PersonDevices(props: { person: DevicePerson; named: boolean; ceo: boolean }) {
  const { person } = props;
  const name = person.name ?? NOBODYS_DEVICES;
  return (
    <section class="device-person" aria-label={name}>
      {(person.name || props.named) && (
        <header class="device-person-head">
          {person.name && (person.personId ? <AgentAvatar agentId={person.personId} size={28} /> : <Avatar name={person.name} size={28} />)}
          <h4>{name}</h4>
          {person.you && <span class="device-you">You</span>}
        </header>
      )}
      {person.devices.map((node) => <DeviceRow key={node.device.id} node={node} ceo={props.ceo} />)}
    </section>
  );
}

/** The company's other users, each with their devices, in one list that is closed whenever the page opens. */
function OtherUsers(props: { persons: DevicePerson[]; ceo: boolean }) {
  const [open, setOpen] = useState(false);
  const devices = countDevices(props.persons);
  return (
    <section class="device-others">
      <h4 class="fold-head">
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
          <Icon name={open ? 'caret-down' : 'caret-right'} size={14} /><span>{props.persons.some((person) => person.name) ? OTHER_USERS : NOBODYS_DEVICES}</span>
          <span class="fold-count">{devices === 1 ? '1 device' : `${devices} devices`}</span>
        </button>
      </h4>
      {open && props.persons.map((person) => <PersonDevices key={person.key} person={person} named={props.persons.length > 1} ceo={props.ceo} />)}
    </section>
  );
}

/** The website's Lite app becomes the whole version by itself; the app alone says whether it can (never the one from Google Play). */
function FullVersionRow() {
  const inline = useInline();
  if (phoneStatus.value === null || !nativeCan('fullVersion')) return null;
  const get = () => void inline.run(() => {
    if (!sendNative({ t: 'fullVersion' })) throw new Error('The app did not answer. Close Autark and open it again.');
    return Promise.resolve();
  });
  return (
    <Row label="Whole version" hint={FULL_VERSION_HINT} inline={inline}>
      <button type="button" class="button small" disabled={inline.busy} onClick={get}>Get</button>
    </Row>
  );
}

/** This browser's install and notifications ("On" = its device holds the subscription), Forget inside a phone app. */
function BrowserRows() {
  const inline = useInline();
  const agentsSwitch = usePhoneAgents(); // with it, what agents may use on this phone stands there
  const nativeApp = inNativeApp(); // notifications belong to the native app, not its WebView
  const androidApp = isAndroidApp();
  const status = useAsync(() => (nativeApp ? Promise.resolve(undefined) : pushStatus()), []);
  const change = (on: boolean) => void inline.run(async () => {
    const result = await (on ? enablePush() : disablePush());
    status.set(await pushStatus().catch(() => 'off' as const));
    if (!result.ok) throw new Error(result.message);
  });
  const current = status.data;
  const iosTab = !nativeApp && /iPhone|iPad|iPod/.test(navigator.userAgent) && !isStandalone();
  const hint = pushHint(current, { person: isPersonSession(), chat: can('messages.send'), iosTab, androidApp, nativeApp });
  return (
    <Group title={hereTitle()} id="settings-this-phone">
      <FullVersionRow />
      {!isStandalone() && !isPhoneApp() && (
        <Row label="Install app" hint={installAvailable.value ? undefined : 'Use “Add to Home Screen” in the browser menu'}>
          {installAvailable.value && <button type="button" class="button ghost small" onClick={() => void promptInstall()}>Install</button>}
        </Row>
      )}
      <Row label="Notifications" hint={status.error ?? hint} inline={inline}>
        {current === 'on' && <Toggle label="Notifications" checked disabled={inline.busy} onChange={() => change(false)} />}
        {(current === 'off' || current === 'blocked') && <button type="button" class="button ghost small" disabled={inline.busy} onClick={() => change(true)}>Turn on</button>}
      </Row>
      {!agentsSwitch && <SharedFilesRow />}
      {!agentsSwitch && <PhonePcRow allowed />}
      {nativeCan('aiConsent') && (
        <Row label="AI data use" hint={AI_CONSENT_HINT}>
          <button type="button" class="button ghost small" onClick={() => { sendNative({ t: 'ai.consent' }); }}>Change</button>
        </Row>
      )}
      {isPhoneApp() && (
        <Row label="Delete from this phone" hint={forgetHint(phonePcMayGo(true), phoneOffers(), livesHere(usePhonePc()))}>
          <button type="button" class="button ghost small danger" onClick={forgetThisPhone}>Delete…</button>
        </Row>
      )}
    </Group>
  );
}

/** The devices asking to join, then a join code for a cloud PC; above them where My ID and the Company ID stand. */
function AddRows(props: { remote?: RemoteState }) {
  const self = props.remote?.self;
  const incoming = props.remote?.incoming ?? [];
  const invites = Boolean(self?.findable && self.companyId) && can('remote.invite');
  const own = session.value?.kind !== 'person' && can('remote.qr') && self?.myId; // the profile menu here shows it
  const where = [own && addOwnHint(myIdHere()), self?.companyId && ADD_PERSON_HINT].filter(Boolean).map((line) => `${line}.`).join(' '); // more words follow each
  if (!incoming.length && !invites && !where) return null;
  return (
    <Group title="Add a device" id="settings-add-device" hint={<>{where} <a href={PRIVACY_URL} onClick={(event) => { event.preventDefault(); openExternal(PRIVACY_URL); }}>Privacy</a></>}>
      {incoming.map((request) => <IncomingRow key={request.id + ':' + (request.left ?? 3)} request={request} />)}
      {invites && <InviteRows ceo={self?.ceo === true} />}
    </Group>
  );
}

export function DevicesGroup() {
  const devices = useDevices();
  useWaiting(devices.data ?? []);
  const { remote } = useConnectState();
  const ceo = remote.data?.self.ceo === true;
  const persons = devicePeople(devices.data ?? [], { desktop: platform === 'desktop', session: session.value, people: people.value });
  const { yours, others } = apart(persons);
  // the devices come before the join code; one that asks to join right now waits for an answer, so it goes first
  const asking = (remote.data?.incoming ?? []).length > 0;
  const add = can('remote.state') && <AddRows key="add" remote={remote.data} />;
  return (
    <>
      {platform !== 'desktop' && <PhoneAgentsGroup />}
      {isAndroidApp() && <ClipboardHere />}
      {platform !== 'desktop' && <BrowserRows />}
      {asking && add}
      {can('devices.list') && (
        <Group title="Devices" id="settings-devices" hint={devices.error ?? undefined}>
          {yours.map((person) => <PersonDevices key={person.key} person={person} named={persons.length > 1} ceo={ceo} />)}
          {others.length > 0 && <OtherUsers persons={others} ceo={ceo} />}
        </Group>
      )}
      {!asking && add}
      {can('folders.list') && <SyncedFolders />}
      {can('cloud.list') && <CloudMachineRows />}
    </>
  );
}
