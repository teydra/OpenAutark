// Settings › Devices, the same on a computer and on my phone (its secure tunnel reaches remote.* / devices.*; only a local desktop
// can link a profile on this PC):
// "This phone" (a phone or browser only): install, notifications, shared files, forget.
// "Add a device": devices asking to join, then the Company ID (new people) and My ID (more devices of the same person), each
// with its QR on show (AddPanel.tsx's body – Team's "+" and a person's own entry show it in a small window).
// "Devices": one row per device – this one first – with a "…" / right-click menu: Rename, Communication only, Wake, Remove.
// PCs update themselves and connections need no settings here; the AI changes `devices.*` in settings.json.
// On a phone or browser the last live list is kept (device-wake.ts) and shown while no PC answers, so it can wake one.
// Owns: these groups and rows. Never: shows keys or a link's secret as text.

import { useEffect, useRef, useState } from 'preact/hooks';
import type { Device } from '../../shared/model/devices.ts';
import type { RelayState } from '../../shared/model/relay.ts';
import type { RemoteState } from '../../shared/model/remote.ts';
import { openContextMenu } from '../lib/context-menu.tsx';
import { deviceList } from '../lib/devices.ts';
import { confirm } from '../lib/dialog.tsx';
import { listTime } from '../lib/format.ts';
import { isPersonSession, people } from '../lib/people.ts';
import { isMobile, openExternal, platform } from '../lib/platform.ts';
import type { MenuSection } from '../lib/popover.tsx';
import { rpc } from '../lib/rpc.ts';
import { can } from '../lib/session.ts';
import { pushToast } from '../lib/toasts.ts';
import { disablePush, enablePush, installAvailable, isStandalone, promptInstall, pushStatus } from '../pwa/install.ts';
import { IOS_PHONE_USE } from '../pwa/hosted.ts';
import { forgetThisPhone, inHostedApp, inNativeApp, isAndroidApp, isPhoneApp } from '../pwa/native.ts';
import { ProfileForm } from '../shell/LocalProfile.tsx';
import { companyList } from './settings-lists.ts';
import { AddBody } from './AddPanel.tsx';
import { useConnectState } from './connect-rows.tsx';
import { COMM_ONLY, COMM_ONLY_OFF, deviceHint, FORGET_HINT, IDS_HELP, linkHint, phoneDot, PRIVACY_URL, pushHint } from './connect-text.ts';
import { act, Group, Row, Toggle, useAsync, useBusy } from './controls.tsx';
import { canWake, keepDevices, keptDevices, ownWay, shownDevices, unreachableView, wakePc, wakesFromHere } from './device-wake.ts';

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
  const [commOnly, setCommOnly] = useState(device.commOnly === true);
  useEffect(() => { if (device.commOnly !== undefined) setCommOnly(device.commOnly); }, [device.commOnly]);
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => { if (renaming) field.current?.select(); }, [renaming]);
  const finish = (name: string) => {
    setRenaming(false);
    if (name.trim() && name.trim() !== device.name) void act(() => rpc.call('devices.rename', { id: device.id, name: name.trim() }), 'Could not rename');
  };
  const remove = async () => {
    const body = 'It leaves the company on every device at once; joining again needs a code and Accept.';
    if (await confirm({ title: `Remove ${device.name}?`, body, confirmLabel: 'Remove', danger: true })) await act(() => rpc.call('devices.revoke', { id: device.id }), 'Could not remove');
  };
  // the runtime refuses while an agent has its home there – its words are the toast
  const flipCommOnly = async () => {
    const on = !commOnly;
    if (await act(() => rpc.call('devices.commOnly', { id: device.id, on }), `${device.name} not changed`)) setCommOnly(on);
  };
  const wake = () => void act(async () => {
    await wakePc(device);
    pushToast({ title: `Waking ${device.name}` });
  }, `Could not wake ${device.name}`);
  const removable = !device.self && props.ceo && can('devices.revoke'); // only a CEO's device removes devices
  const sections = (): MenuSection[] => [{ items: [
    ...(can('devices.rename') ? [{ label: 'Rename', onSelect: () => setRenaming(true) }] : []),
    ...(can('devices.commOnly') && device.status !== 'revoked' ? [{ label: commOnly ? COMM_ONLY_OFF : COMM_ONLY, onSelect: () => void flipCommOnly() }] : []),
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
  const hint = [deviceHint(device, personName, listTime), commOnly ? COMM_ONLY : '', device.kind === 'pc' ? device.caps.version ?? '' : '', linkHint(device)];
  return (
    <Row class="device-row" label={label} hint={hint.filter(Boolean).join(' · ')} reserve menu={sections}>
      {sections()[0]!.items.length > 0 && (
        <button type="button" class="button ghost small device-more" aria-label={`More for ${device.name}`} aria-haspopup="menu" title="More"
          onClick={(event) => { const box = event.currentTarget.getBoundingClientRect(); openContextMenu(box.left, box.bottom, sections(), event.currentTarget); }}>…</button>
      )}
    </Row>
  );
}

/** This browser's install and notifications ("On" = its device holds the subscription), Forget inside a phone app. */
function BrowserRows() {
  const [busy, run] = useBusy();
  const nativeApp = inNativeApp(); // notifications belong to the native app, not its WebView
  const androidApp = isAndroidApp();
  const status = useAsync(() => (nativeApp ? Promise.resolve(undefined) : pushStatus()), []);
  const change = (on: boolean) => void run(async () => {
    const result = await (on ? enablePush() : disablePush());
    pushToast({ title: result.message, tone: result.ok ? 'info' : 'error' });
    status.set(await pushStatus().catch(() => 'off' as const));
  });
  const current = status.data;
  const iosTab = !nativeApp && (inHostedApp() || /iPhone|iPad|iPod/.test(navigator.userAgent)) && !isStandalone();
  const hint = pushHint(current, { person: isPersonSession(), chat: can('messages.send'), iosTab, androidApp, nativeApp });
  return (
    <Group title={isMobile.value || isPhoneApp() ? 'This phone' : 'This browser'} id="settings-this-phone">
      {!isStandalone() && !isPhoneApp() && (
        <Row label="Install app" hint={installAvailable.value ? undefined : 'Use “Add to Home Screen” in the browser menu'}>
          {installAvailable.value && <button type="button" class="button ghost small" onClick={() => void promptInstall()}>Install</button>}
        </Row>
      )}
      <Row label="Notifications" hint={status.error ?? hint}>
        {current === 'on' && <Toggle label="Notifications" checked disabled={busy} onChange={() => change(false)} />}
        {(current === 'off' || current === 'blocked') && <button type="button" class="button ghost small" disabled={busy} onClick={() => change(true)}>Turn on</button>}
      </Row>
      {inHostedApp() && <Row label="Phone use" hint={IOS_PHONE_USE} />}
      {/\bAutarkSharedFiles\/1\b/.test(navigator.userAgent) && (
        <Row label="Shared files">
          <button type="button" class="button ghost small" onClick={() => { location.href = 'autark-app:shared-files'; }}>Manage</button>
        </Row>
      )}
      {isPhoneApp() && (
        <Row label="Forget this phone" hint={FORGET_HINT}>
          <button type="button" class="button ghost small danger" onClick={forgetThisPhone}>Forget</button>
        </Row>
      )}
    </Group>
  );
}

/** The devices asking to join first, then the two codes with their QR, and what each code is for. */
function AddRows(props: { remote?: RemoteState; relay?: RelayState }) {
  const privacy = <>End-to-end encrypted. <a href={PRIVACY_URL} onClick={(event) => { event.preventDefault(); openExternal(PRIVACY_URL); }}>Privacy</a></>;
  return (
    <Group title="Add a device" id="settings-add-device" hint={<>{IDS_HELP} {privacy}</>}>
      <AddBody remote={props.remote} relay={props.relay} />
    </Group>
  );
}

function ConnectCompany() {
  const entries = companyList.use();
  const [revision, reset] = useState(0);
  if (!entries.length) return null;
  return <Group title="Connect to a company" hint="Choose a profile on this PC, then enter the Company ID or your My ID in the new window.">
    <ProfileForm key={revision} mode="join" entries={entries} close={() => reset(revision + 1)} />
  </Group>;
}

export function DevicesGroup() {
  const devices = useDevices();
  const { remote, relay } = useConnectState();
  const ceo = remote.data?.self.ceo === true;
  const wakes = wakesFromHere(rpc.status.value === 'open', ownWay()); // a Wake pressed here has a way to go
  return (
    <>
      {platform !== 'desktop' && <BrowserRows />}
      {platform === 'desktop' && can('companies.list') && can('profiles.createCompany') && <ConnectCompany />}
      {can('remote.state') && <AddRows remote={remote.data} relay={relay.data} />}
      {can('devices.list') && (
        <Group title="Devices" id="settings-devices" hint={devices.error ?? undefined}>
          {shownDevices(devices.data ?? []).map((device) => <DeviceRow key={device.id} device={device} ceo={ceo} wakes={wakes} />)}
        </Group>
      )}
    </>
  );
}
