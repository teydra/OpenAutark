// Settings › Devices – the one pairing surface, the same on a computer and – B-084 (D6) – on my phone (its secure tunnel
// reaches remote.* / devices.*; every row is gated by can(), never by the platform), in four groups with few rows:
// "This phone" (a phone or a person's browser only): this browser's install (not inside a phone app), notifications
// (pwa.pushConfig / pwa.pushSubscribe – a person has their own variants; inside the Android app one line that the app
// shows them itself), inside the iPhone web app the honest line that iOS lets no app use other apps, and inside a phone
// app "Forget this phone" (native.ts forgetThisPhone – the app asks first).
// "Add a device" (identity-sync §3.4, P5 30.11.2026: one flow, two codes): the devices asking to join first, each with
// its 4-digit code, Accept (a small form: the device's name and, for a Company ID join, the new person) and Decline
// (connect-incoming.tsx); then the Company ID and My ID with Copy and each code's QR on demand, "New Company ID" on a
// CEO's device, and "Enter a code" – the same island as the first run's card – which shows this device's own request
// while it runs (connect-rows.tsx). The nearby list, connecting by address, the phone QR of one device and the browser
// pairing of before are gone: a device joins only with a code, through any device of the company.
// "Devices": one row per device – identity-sync P4: its number first (the one the legend, the AI and its tools say) and
// whose it is in the line under it (its user by the legend's name) – with a right-click / long-press menu – on a PC also behind a visible "…" button in the row, the same menu (Rename; Communication only – devices.commOnly, no
// tools, computer use or agent runs there, the runtime's refusal is the toast; Remove – devices.revoke, offered only on a
// CEO's device, removes it from the company everywhere); on touch a visible Remove in the row's fixed slot; a PC's line
// ends with the app version it runs (F25, device-version.ts: "0.3.6 – behind <PC> 0.3.8"), then – Fest round 22.11.2026
// (G) – the round trip to an online PC or a phone in use ("45 ms", connect-text.ts linkHint), in the same reserved line.
// Sicher-Runde 19.11.2026: this device first with its own Update (behind another PC, or on the desktop an update its
// updater found), then the strip of the others – about five rows high, scrolling, fading out at its foot until its end is
// in view; every PC row keeps one fixed action slot for Update or Wake (E1), a pressed one is busy in its box (E2), what
// the updater answered is the toast (E4); "Update all (n)" in the group head presses every offered Update, this one last.
// Under it the connection rows (devices-connection.tsx), on a computer and my phone alike.
// W (19.11.2026): on a phone or browser the last live list is kept (device-wake.ts) and shown while no device answers –
// every PC then reads offline and offers Wake, which goes through the connected device or the phone's own meeting-server
// link (wakePc); this device's Update also follows the update state it sends the phone (update.state).
// Owns: the groups, the phone and device rows, the strip. Never: shows keys or a link's secret as text.

import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { Device, UpdateAnswer } from '../../shared/model/devices.ts';
import type { Person } from '../../shared/model/people.ts';
import type { RelayState } from '../../shared/model/relay.ts';
import type { RemoteState } from '../../shared/model/remote.ts';
import { openContextMenu } from '../lib/context-menu.tsx';
import { confirm } from '../lib/dialog.tsx';
import type { MenuSection } from '../lib/popover.tsx';
import { listTime } from '../lib/format.ts';
import { isPersonSession, people } from '../lib/people.ts';
import { isMobile, platform } from '../lib/platform.ts';
import { errorText, rpc } from '../lib/rpc.ts';
import { can } from '../lib/session.ts';
import { pushToast } from '../lib/toasts.ts';
import { updateState } from '../lib/store.ts';
import { deviceList } from '../lib/devices.ts';
import { disablePush, enablePush, installAvailable, isStandalone, promptInstall, pushStatus } from '../pwa/install.ts';
import { act, ActionButton, Group, Row, Toggle, useAsync, useBusy } from './controls.tsx';
import { forgetThisPhone, inHostedApp, inNativeApp, isAndroidApp, isPhoneApp } from '../pwa/native.ts';
import { phoneUseHint } from '../pwa/bubble-pull.ts';
import { bubbleState } from '../pwa/bubble-handle.tsx';
import { sendNative } from '../pwa/native-port.ts';
import { IOS_PHONE_USE } from '../pwa/hosted.ts';
import { COMM_ONLY, COMM_ONLY_OFF, deviceHint, FORGET_HINT, linkHint, phoneDot, pushHint, unseenText } from './connect-text.ts';
import { unseenDevices } from '../../shared/model/device-stale.ts';
import { IdRows, JoinCode, useConnectState } from './connect-rows.tsx';
import { IncomingRow } from './connect-incoming.tsx';
import { ConnectionGroup } from './devices-connection.tsx';
import { rowAction, splitDevices, UPDATE_ALL_FROM, updateAllText, updateOffered, updateQueue, versionHint, type AnswerText } from './device-version.ts';
import { keepDevices, keptDevices, ownWay, unreachableView, wakePc, wakesFromHere } from './device-wake.ts';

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
  // while no device answers this page, nothing in the list is reachable from here (W)
  return { data: keeps && data && !(open && answered) ? unreachableView(data) : data, error: data ? null : deviceList.error.value };
}

// ------------------------------------------------------------------ the device list

type UpdateResult = { name: string; answer?: UpdateAnswer; error?: string };
const toast = (text: AnswerText) => pushToast({ title: text.title, ...(text.body ? { body: text.body } : {}), ...(text.tone ? { tone: text.tone } : {}) });

function DeviceRow(props: { device: Device; people: Person[]; devices: Device[]; ceo: boolean; action?: 'update' | 'wake'; updating: boolean; onUpdate(): void }) {
  const { device } = props;
  const [renaming, setRenaming] = useState(false);
  const [waking, setWaking] = useState(false);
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
  // P5: the runtime refuses while an agent has its home there – its words are the toast
  const flipCommOnly = async () => {
    const on = !commOnly;
    if (await act(() => rpc.call('devices.commOnly', { id: device.id, on }), `${device.name} not changed`)) setCommOnly(on);
  };
  const dot = device.kind === 'pc' ? device.status : phoneDot(device);
  const personName = (id: string) => props.people.find((person) => person.id === id)?.name;
  const removable = !device.self && props.ceo && can('devices.revoke'); // P5: only a CEO's device removes devices
  // the one fixed slot of a PC row (E1): Update (feedback 1b136d01, pressed remotely) or Wake – its box stays when neither is offered
  const action = props.action === 'update' && can('system.update') ? 'update' : props.action === 'wake' && can('devices.wake') ? 'wake' : undefined;
  const wake = async () => {
    setWaking(true);
    await act(async () => {
      await wakePc(device);
      pushToast({ title: `Waking ${device.name}`, body: 'Its app starts there in a moment and connects by itself.' });
    }, `Could not wake ${device.name}`);
    setWaking(false);
  };
  const label = renaming
    ? <input ref={field} class="set-input" aria-label="Device name" maxLength={60} defaultValue={device.name}
      onBlur={(event) => finish(event.currentTarget.value)}
      onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); if (event.key === 'Escape') { event.currentTarget.value = device.name; event.currentTarget.blur(); } }} />
    : <><span class={`dot ${dot}`} aria-hidden="true" /> {device.n !== undefined && <span class="device-n" title={`Device ${device.n}`}>{device.n}</span>} {device.name}</>;
  const hint = [deviceHint(device, personName, listTime), commOnly ? COMM_ONLY : '', versionHint(device, props.devices), linkHint(device)];
  // B-084: on touch Remove is a visible button – always there on a removable row, so nothing shifts; the rest stays in the long-press menu
  const sections = (): MenuSection[] => [{ items: [
    ...(can('devices.rename') ? [{ label: 'Rename', onSelect: () => setRenaming(true) }] : []),
    ...(can('devices.commOnly') && device.status !== 'revoked' ? [{ label: commOnly ? COMM_ONLY_OFF : COMM_ONLY, onSelect: () => void flipCommOnly() }] : []),
    ...(removable ? [{ label: 'Remove', danger: true, onSelect: () => void remove() }] : []),
  ] }];
  // task_ke7pzza3: on a PC the same menu – the same builder, so the same rights and the same Remove confirmation – is also behind a visible "…" button (it was the right click only)
  const more = !isMobile.value && sections()[0]!.items.length > 0
    ? <button type="button" class="button ghost small device-more" aria-label={`More for ${device.name}`} aria-haspopup="menu" title="Rename or remove"
      onClick={(event) => { const box = event.currentTarget.getBoundingClientRect(); openContextMenu(box.left, box.bottom, sections(), event.currentTarget.closest<HTMLElement>('dialog[open]'), event.currentTarget); }}>…</button>
    : undefined;
  return (
    <Row class="device-row" label={label} hint={hint.filter(Boolean).join(' · ')} reserve
      menu={sections}>
      {device.kind === 'pc' && (
        <span class="device-slot">
          {action === 'update' && <ActionButton label="Update" busy={props.updating} onClick={props.onUpdate} />}
          {action === 'wake' && <ActionButton label="Wake" busy={waking} onClick={() => void wake()} />}
        </span>
      )}
      {isMobile.value && removable ? <button type="button" class="button ghost small danger" onClick={() => void remove()}>Remove</button> : undefined}
      {more}
    </Row>
  );
}

// ------------------------------------------------------------------ on a phone

/** This browser's install and notifications ("On" = its device holds the subscription), Forget inside a phone app. */
function BrowserRows() {
  const [busy, run] = useBusy();
  const nativeApp = inNativeApp(); // notifications belong to the native app, not its WebView
  const androidApp = isAndroidApp();
  const bubble = androidApp ? bubbleState.value : undefined;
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
      {bubble?.phoneUse !== undefined && (
        <Row label="Phone use" hint={phoneUseHint(bubble)}>
          {!bubble.phoneUse && <button type="button" class="button ghost small" onClick={() => sendNative({ t: 'phoneUse.review' })}>Review</button>}
        </Row>
      )}
      {inHostedApp() && <Row label="Phone use" hint={IOS_PHONE_USE} />}
      {/\bAutarkSharedFiles\/1\b/.test(navigator.userAgent) && (
        <Row label="Shared files" hint="Allow or stop file access and see recent requests on this phone">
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

/** "Add a device": the devices asking to join first, then the Company ID and My ID, then "Enter a code" (or my own request). */
function AddRows(props: { remote?: RemoteState; relay?: RelayState }) {
  const incoming = props.remote?.incoming ?? [];
  if (!incoming.length && !can('remote.state') && !can('remote.connect')) return null;
  return (
    <Group title="Add a device" id="settings-add-device">
      {incoming.map((request) => <IncomingRow key={request.id} request={request} />)}
      {can('remote.state') && <IdRows self={props.remote?.self} relay={props.relay} />}
      {can('remote.connect') && <JoinCode outgoing={props.remote?.outgoing} />}
    </Group>
  );
}

// ------------------------------------------------------------------ the group

/** A row's action, without Wake when nothing could carry it from here. */
const wakeable = (action: 'update' | 'wake' | undefined, wakes: boolean) => (action === 'wake' && !wakes ? undefined : action);

/** The other devices: about five rows high, scrolling, fading out at its foot until its end is in view (a class: paint only). */
function DeviceStrip(props: { count: number; children: ComponentChildren }) {
  const box = useRef<HTMLDivElement>(null);
  const mark = () => { const el = box.current; if (el) el.classList.toggle('at-end', el.scrollTop + el.clientHeight >= el.scrollHeight - 2); };
  useEffect(mark, [props.count]);
  return <div ref={box} class="device-strip" tabIndex={0} aria-label="Other devices" onScroll={mark}>{props.children}</div>;
}

export function DevicesGroup() {
  const devices = useDevices();
  const { remote, relay } = useConnectState();
  const ceo = remote.data?.self.ceo === true;
  const { self, others } = splitDevices(devices.data ?? []);
  const list = self ? [self, ...others] : others;
  const [updating, setUpdating] = useState<ReadonlySet<string>>(new Set());
  // this device: behind another listed PC, or an update its updater found (the desktop's own; on a phone what its device sent, W)
  const found = updateState.value?.status === 'available' || updateState.value?.status === 'downloaded';
  const wakes = wakesFromHere(rpc.status.value === 'open', ownWay()); // a Wake pressed here has a way to go (W)
  const queue = can('system.update') ? updateQueue(list, (device) => (device.self && found) || updateOffered(device, list)) : [];
  const ask = async (device: Device): Promise<UpdateResult> => {
    setUpdating((now) => new Set([...now, device.id]));
    try {
      return { name: device.name, answer: await rpc.call('system.update', device.self ? {} : { device: device.id }) };
    } catch (error) {
      return { name: device.name, error: errorText(error) };
    } finally {
      setUpdating((now) => new Set([...now].filter((id) => id !== device.id)));
    }
  };
  const updateOne = async (device: Device) => toast(updateAllText([await ask(device)]));
  // "Update all": the others at once, then this device (its update closes this window, or the phone's way in)
  const updateAll = async () => {
    const results = await Promise.all(queue.filter((device) => !device.self).map(ask));
    for (const device of queue.filter((entry) => entry.self)) results.push(await ask(device));
    toast(updateAllText(results));
  };
  const row = (device: Device) => (
    <DeviceRow key={device.id} device={device} people={people.value} devices={list} ceo={ceo} action={wakeable(rowAction(device, list, device.self && found), wakes)}
      updating={updating.has(device.id)} onUpdate={() => void updateOne(device)} />
  );
  // 2.12.2026: phones and browsers (never PCs) with no contact for 30 days, removed together after one confirmation – nothing automatic
  const unseen = can('devices.revoke') ? unseenDevices(devices.data ?? [], Date.now()) : [];
  const removeUnseen = async () => {
    const text = unseenText(unseen, listTime);
    if (!(await confirm({ ...text, confirmLabel: 'Remove', danger: true }))) return;
    for (const device of unseen) if (!(await act(() => rpc.call('devices.revoke', { id: device.id }), `Could not remove ${device.name}`))) break;
  };
  const clean = unseen.length ? <ActionButton variant="ghost" label="Remove devices not seen for 30 days" onClick={() => void removeUnseen()} /> : undefined;
  const all = can('system.update') ? (
    <span class="device-all">
      {queue.length >= UPDATE_ALL_FROM && (
        <ActionButton variant="ghost" label={`Update all (${queue.length})`} busy={queue.some((device) => updating.has(device.id))} onClick={() => void updateAll()} />
      )}
    </span>
  ) : undefined;
  return (
    <>
      {platform !== 'desktop' && <BrowserRows />}
      <AddRows remote={remote.data} relay={relay.data} />
      {can('devices.list') && (
        <Group title="Devices" id="settings-devices" hint={devices.error ?? undefined} actions={<>{clean}{all}</>}>
          {self && row(self)}
          {others.length > 0 && <DeviceStrip count={others.length}>{others.map(row)}</DeviceStrip>}
        </Group>
      )}
      {/* my phone too: a secure 'settings' device writes the 'devices' section (handlers/system.ts) – remote.relay needs that transport */}
      {can('settings.update') && can('remote.relay') && <ConnectionGroup relay={relay.data} findable={remote.data?.self.findable} />}
    </>
  );
}
