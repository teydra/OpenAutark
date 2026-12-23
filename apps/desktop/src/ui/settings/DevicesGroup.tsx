// Settings › Devices, the same on a computer and on my phone (its secure tunnel reaches remote.* / devices.*):
// "Agents on this phone" (the full Android app only): the phone's own switch for agents (PhoneAgentsGroup.tsx).
// "This phone" (a phone or browser only): install, notifications, forget; where the app has no such switch also shared files and
// "Run agents on this phone" (PhonePcRow.tsx).
// "Add a device": devices asking to join, then the Company ID (new people) and My ID (more devices of the same person), each
// with its QR on show (AddPanel.tsx's body – Team's "+" and a person's own entry show it in a small window). They are for
// others to enter; another company's code goes into the "+" beside the company name (ProfileMenu.tsx, CEO 18.12.2026).
// Last, "Join code" (InviteRows.tsx, 2.1.87): a one-time code for a cloud PC that joins without anyone accepting.
// "Devices": one row per device – this one first – with a "…" / right-click menu: Rename, Agents off (COMM_ONLY), Belongs to (BelongsTo.tsx), Wake, Remove;
// a PC's row names its security mode, the same on every device, and a member's PC's has Security… on a CEO's device (2.1.83).
// "Synced folders" (SyncedFolders.tsx), once the AI has set one up.
// "Cloud machine" (CloudMachineRows.tsx, 2.1.107) last: it is no device, so it has a group of its own.
// PCs update themselves and connections need no settings here; the AI changes `devices.*` in settings.json.
// On a phone or browser the last live list is kept (device-wake.ts) and shown while no PC answers, so it can wake one.
// Owns: these groups and rows. Never: shows keys or a link's secret as text.

import { useEffect, useRef, useState } from 'preact/hooks';
import type { Device } from '../../shared/model/devices.ts';
import type { RelayState } from '../../shared/model/relay.ts';
import type { RemoteState } from '../../shared/model/remote.ts';
import { openContextMenu } from '../lib/context-menu.tsx';
import { deviceList } from '../lib/devices.ts';
import { listTime } from '../lib/format.ts';
import { livesHere, phonePcMayGo, usePhonePc } from '../lib/phone-pc.ts';
import { isPersonSession, people } from '../lib/people.ts';
import { openExternal, platform } from '../lib/platform.ts';
import type { MenuSection } from '../lib/popover.tsx';
import { navigate } from '../lib/router.ts';
import { rpc } from '../lib/rpc.ts';
import { can } from '../lib/session.ts';
import { disablePush, enablePush, installAvailable, isStandalone, promptInstall, pushStatus } from '../pwa/install.ts';
import { forgetThisPhone, inNativeApp, isAndroidApp, isPhoneApp } from '../pwa/native.ts';
import { nativeCan, sendNative } from '../pwa/native-port.ts';
import { AddBody } from './AddPanel.tsx';
import { BelongsTo } from './BelongsTo.tsx';
import { CloudMachineRows } from './CloudMachineRows.tsx';
import { useConnectState } from './connect-rows.tsx';
import { AI_CONSENT_HINT, BELONGS_TO, COMM_ONLY, COMM_ONLY_OFF, deviceHint, forgetHint, IDS_HELP, insideGoes, insideHint, linkHint, OWN_CODES_HINT, phoneDot, PRIVACY_URL, pushHint } from './connect-text.ts';
import { Group, Row, Toggle, useAsync, useInline } from './controls.tsx';
import { SyncedFolders } from './SyncedFolders.tsx';
import { canWake, keepDevices, keptDevices, ownWay, shownDevices, unreachableView, wakePc, wakesFromHere } from './device-wake.ts';
import { InviteRows } from './InviteRows.tsx';
import { phoneSwitchHint, switchedOnPhone, usePhoneAgents } from '../lib/agents-phone.ts';
import { PhoneAgentsGroup, SharedFilesRow } from './PhoneAgentsGroup.tsx';
import { PhonePcRow } from './PhonePcRow.tsx';
import { hereTitle } from './place.ts';
import { modeTitle } from './security-model.ts';
import { shownPc } from './SecurityPage.tsx';

/** The device list: the window's one list (lib/devices.ts – live from the device, again whenever the connection opens, kept
 *  current by its events); on a phone or browser the kept one until then. */
function useDevices() {
  const open = rpc.status.value === 'open';
  const live = deviceList.use();
  const answered = !can('devices.list') ? [] : deviceList.loaded.value ? live : undefined;
  const [kept, setKept] = useState<Device[] | undefined>(undefined);
  const keeps = platform !== 'desktop';
  useEffect(() => { if (keeps) void keptDevices().then(setKept); }, []);
  useEffect(() => { if (keeps && open && answered && can('devices.list')) void keepDevices(answered); }, [answered]);
  const data = answered ?? kept;
  // while no device answers this page, nothing in the list is reachable from here
  return { data: keeps && data && !(open && answered) ? unreachableView(data) : data, error: data ? null : deviceList.error.value };
}

function DeviceRow(props: { device: Device; ceo: boolean; wakes: boolean }) {
  const { device } = props;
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
  const remove = () => inline.ask({
    // each company keeps its own word on a PC of the person's account (remote/profile-pc.ts), so the text says where else it holds
    title: `Remove ${device.name}?`, body: `${insideGoes(device, deviceList.items.value)}It leaves the company on every device at once; joining again needs a code and Accept. A PC of your account still gets new companies through your other companies on it – remove it there too.`, yes: 'Remove',
    run: () => rpc.call('devices.revoke', { id: device.id }),
  });
  // the runtime refuses while an agent has its home there – its words are the row's error
  const flipCommOnly = async () => {
    const on = !commOnly;
    if (await inline.run(() => rpc.call('devices.commOnly', { id: device.id, on }))) setCommOnly(on);
  };
  const wake = () => void inline.run(() => wakePc(device), `Waking ${device.name}`);
  const removable = !device.self && props.ceo && can('devices.revoke'); // only a CEO's device removes devices
  // 2.1.83: a CEO's device sets a member's PC's mode and switches on Settings › Security (shownPc picks it there)
  const securable = props.ceo && device.kind === 'pc' && device.member === true && !device.self && device.status !== 'revoked' && can('devices.setSecurity');
  const givable = platform === 'desktop' && props.ceo && can('devices.give') && device.status !== 'revoked' && device.kind !== 'browser'; // a browser is whose sign-in it holds
  const now = { ...device, commOnly };
  const onPhone = switchedOnPhone(now, deviceList.items.value); // 2.1.101: no second switch here that contradicts the phone's own
  const sections = (): MenuSection[] => [{ items: [
    ...(can('devices.rename') ? [{ label: 'Rename', onSelect: () => setRenaming(true) }] : []),
    ...(can('devices.commOnly') && device.status !== 'revoked' && !onPhone ? [{ label: commOnly ? COMM_ONLY_OFF : COMM_ONLY, onSelect: () => void flipCommOnly() }] : []),
    ...(givable ? [{ label: BELONGS_TO, onSelect: () => setGiving(true) }] : []),
    ...(securable ? [{ label: 'Security…', onSelect: () => { shownPc.value = device.id; navigate({ view: 'settings', section: 'security' }); } }] : []),
    ...(props.wakes && can('devices.wake') && canWake(device) ? [{ label: 'Wake', onSelect: wake }] : []),
    ...(removable ? [{ label: 'Remove', danger: true, onSelect: () => void remove() }] : []),
  ] }];
  const dot = device.kind === 'pc' ? device.status : phoneDot(device);
  const label = renaming
    ? <input ref={field} class="set-input" aria-label="Device name" maxLength={60} defaultValue={device.name}
      onBlur={(event) => finish(event.currentTarget.value)}
      onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); if (event.key === 'Escape') { event.currentTarget.value = device.name; event.currentTarget.blur(); } }} />
    : <><span class={`dot ${dot}`} aria-hidden="true" /> {device.n !== undefined && <span class="device-n" title={`Device ${device.n}`}>{device.n}</span>} {device.name}</>;
  const personName = (id: string) => people.value.find((person) => person.id === id)?.name;
  const hint = [deviceHint(device, personName, listTime), insideHint(device, deviceList.items.value), onPhone ? phoneSwitchHint(now) : commOnly ? COMM_ONLY : '', device.kind === 'pc' ? device.caps.version ?? '' : '', device.kind === 'pc' && device.security ? modeTitle(device.security.mode) : '', linkHint(device)]; // the mode: the same on every device (2.1.83)
  return (<>
    <Row class="device-row" label={label} hint={hint.filter(Boolean).join(' · ')} reserve menu={sections} inline={inline}>
      {sections()[0]!.items.length > 0 && (
        <button type="button" class="button ghost small device-more" aria-label={`More for ${device.name}`} aria-haspopup="menu" title="More"
          onClick={(event) => { const box = event.currentTarget.getBoundingClientRect(); openContextMenu(box.left, box.bottom, sections(), event.currentTarget); }}>…</button>
      )}
    </Row>
    {givable && <BelongsTo device={device} open={giving} onClose={() => setGiving(false)} />}
  </>);
}

/** This browser's install and notifications ("On" = its device holds the subscription), Forget inside a phone app. */
function BrowserRows(props: { ceo: boolean }) {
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
      {!agentsSwitch && <PhonePcRow ceo={props.ceo} allowed />}
      {nativeCan('aiConsent') && (
        <Row label="AI data use" hint={AI_CONSENT_HINT}>
          <button type="button" class="button ghost small" onClick={() => { sendNative({ t: 'ai.consent' }); }}>Change</button>
        </Row>
      )}
      {isPhoneApp() && (
        <Row label="Forget this phone" hint={forgetHint(phonePcMayGo(true), livesHere(usePhonePc()))}>
          <button type="button" class="button ghost small danger" onClick={forgetThisPhone}>Forget</button>
        </Row>
      )}
    </Group>
  );
}

/** The devices asking to join first, then the two codes with their QR, and what each code is for; a join code for a cloud PC last. */
function AddRows(props: { remote?: RemoteState; relay?: RelayState }) {
  const privacy = <>End-to-end encrypted. <a href={PRIVACY_URL} onClick={(event) => { event.preventDefault(); openExternal(PRIVACY_URL); }}>Privacy</a></>;
  const self = props.remote?.self;
  return (
    <Group title="Add a device" id="settings-add-device" hint={<>{OWN_CODES_HINT} {IDS_HELP} {privacy}</>}>
      <AddBody remote={props.remote} relay={props.relay} />
      {self?.findable && self.companyId && can('remote.invite') && <InviteRows ceo={self.ceo === true} />}
    </Group>
  );
}

export function DevicesGroup() {
  const devices = useDevices();
  const { remote, relay } = useConnectState();
  const ceo = remote.data?.self.ceo === true;
  const wakes = wakesFromHere(rpc.status.value === 'open', ownWay()); // a Wake pressed here has a way to go
  return (
    <>
      {platform !== 'desktop' && <PhoneAgentsGroup ceo={ceo} />}
      {platform !== 'desktop' && <BrowserRows ceo={ceo} />}
      {can('remote.state') && <AddRows remote={remote.data} relay={relay.data} />}
      {can('devices.list') && (
        <Group title="Devices" id="settings-devices" hint={devices.error ?? undefined}>
          {shownDevices(devices.data ?? []).map((device) => <DeviceRow key={device.id} device={device} ceo={ceo} wakes={wakes} />)}
        </Group>
      )}
      {can('folders.list') && <SyncedFolders />}
      {can('cloud.list') && <CloudMachineRows />}
    </>
  );
}
