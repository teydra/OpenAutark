// Settings › Plugins for another device: one chooses it in the menu beside the search, a line says so, and then its own bar and
// its own plugins stand where this device's stood. A phone or a browser holds no plugin, so it has a bar alone; on the PC of
// somebody else a CEO sees what came there for the company, and no bar. What is set here goes there by itself, also when that
// device is off now.
// Owns: the choice of the device, and these two groups. Never: what stands in a bar (plugins/device-bar.ts), the calls
// (plugins/devices.ts), or the sentences (device-words.ts).

import type { PluginDevice, PluginThere } from '../../shared/api/methods-plugin-devices.ts';
import type { IconName } from '../lib/icons.tsx';
import type { MenuSection } from '../lib/popover.tsx';
import { can } from '../lib/session.ts';
import { barThere, moved, ticked, titleThere, type BarSaid, type DeviceBar } from '../plugins/device-bar.ts';
import { cancelOrder, changeBarOf, deviceList, hereDevice, isHere, orderOn, otherDevice, setDevice, several } from '../plugins/devices.ts';
import { PluginIcon } from '../plugins/PluginIcon.tsx';
import { ActionButton, Group, Row, Toggle, useInline } from './controls.tsx';
import { barWaits, deviceName, noBar, noPlugins, NOT_THERE, OWN_FOLDER, pluginsHint, runsThere, STAYS_WIDE, THEIR_BAR, WHICH_HINT, yourOrder } from './device-words.ts';
import { Acts, askToRemove, menuOf, orderAgain, type Act } from './PluginOrders.tsx';
import { askForOthers } from './store-question.tsx';

/** The other devices the page can be about, for the menu beside the search; with one device there is nothing to choose. */
export function deviceChoices(): MenuSection[] {
  const here = hereDevice.value;
  if (!several.value || !here) return [];
  const others = (deviceList.value?.devices ?? []).filter(({ key }) => key !== here.key);
  const chosen = otherDevice.value?.key ?? here.key;
  return [{ title: 'Show the plugins of', items: [here, ...others].map((device) => ({
    label: deviceName(device, isHere(device)), checked: device.key === chosen, onSelect: () => setDevice(device.key === here.key ? undefined : device.key),
  })) }];
}

/** Says that the page is about another device, and leads back. */
export const OtherDeviceLine = ({ device }: { device: PluginDevice }) => (
  <Group id="settings-plugin-device">
    <Row label={`You see “${deviceName(device, false)}”`} hint={WHICH_HINT}>
      <ActionButton label="Back to this device" onClick={() => setDevice(undefined)} />
    </Row>
  </Group>
);

function BarRow({ device, bar, at }: { device: PluginDevice; bar: DeviceBar; at: number }) {
  const inline = useInline();
  const { id, title, on } = bar.rows[at]!;
  const may = can('plugins.bar');
  const change = (make: (now: DeviceBar) => BarSaid | undefined): void => void inline.run(() => changeBarOf(device.key, make));
  const step = (label: string, icon: IconName, to: string | undefined) => ({ label, icon, disabled: to === undefined, onSelect: () => { if (to !== undefined) change((now) => moved(now, id, to)); } });
  const menu = (): MenuSection[] => (may ? [{ items: [step('Move up', 'arrow-up', bar.rows[at - 1]?.id), step('Move down', 'arrow-down', bar.rows[at + 1]?.id)] }] : []);
  return (
    <Row label={<><PluginIcon plugin={{ title }} /><span>{title}</span></>} hint={may ? undefined : on ? 'In the bar' : 'Not in the bar'} menu={menu} inline={inline}>
      {may && <Toggle label={`${title} in the bar`} checked={on} onChange={(next) => change((now) => ticked(now, id, next))} />}
    </Row>
  );
}

/** The name of a plugin that is not there yet: as the order has it, or as another device shows it. */
function nameOf(id: string): string {
  const list = deviceList.value;
  const there = list?.devices.flatMap(({ plugins }) => plugins).find(({ store, title }) => store === id && title !== undefined);
  return list?.orders.find(({ plugin }) => plugin === id)?.name ?? (there ? titleThere(there) : id);
}

/** `id`: its name in the store, if it came from there; only such a plugin can be told something from another device. */
function ThereRow({ device, id, there }: { device: PluginDevice; id: string | undefined; there?: PluginThere }) {
  const inline = useInline();
  const title = there ? titleThere(there) : nameOf(id!);
  const order = id === undefined ? undefined : device.orders.find(({ plugin }) => plugin === id);
  const open = deviceList.value?.orders.find((one) => one.plugin === id && one.on === 'device' && one.device === device.key);
  const tell = (want: 'pause' | 'resume' | 'remove') => () => orderOn(id!, want, [device.key]);
  const run = (call: () => Promise<unknown>) => () => void inline.run(call);
  const failed = order?.stage === 'failed';
  const busy = open !== undefined && !failed && order?.stage !== 'ended'; // one order at a time
  const coming = order?.want === 'install' && order.stage !== 'done' && order.stage !== 'ended';
  const newer = there?.newer === true && device.install !== 'no' && !busy && !coming;
  const told = !can('plugins.order') || busy ? []
    : there ? [
      there.is === 'paused' ? { label: 'Resume', run: run(tell('resume')) } : { label: 'Pause', run: run(tell('pause')) },
      { label: 'Remove', danger: true, run: () => askToRemove(inline, title, `from “${device.name}”`, tell('remove')) },
    ] : open ? [] : [{ label: NOT_THERE, run: () => inline.ask({ title: `Leave “${device.name}” out?`, body: `${title} is not installed there. ${STAYS_WIDE}`, yes: NOT_THERE, calm: true, run: tell('remove') }) }];
  const acts: Act[] = id === undefined ? [] : [
    ...(failed && order.want === 'install' && can('plugins.install') ? [orderAgain(inline, id, device.key)] : []),
    ...(newer && can('plugins.install') ? [{ label: 'New version', run: () => void askForOthers(inline, id, device.key) }] : []),
    ...(open && can('plugins.cancel') ? [{ label: 'Take back', run: run(() => cancelOrder(open.key)) }] : []),
    ...told,
  ];
  return (
    <Row menu={menuOf(acts)} inline={inline} label={<><PluginIcon plugin={{ title }} /><span>{title}</span></>}
      hint={<>
        {there && <div>{runsThere(there)}</div>}
        {newer && <div>The store has a new version of it</div>}
        {id === undefined && <div>{OWN_FOLDER}</div>}
        {order && order.stage !== 'done' && <div>{yourOrder(order, device)}</div>}
      </>}>
      <Acts acts={acts} title={title} busy={inline.busy} />
    </Row>
  );
}

/** What the page's search field holds, and how to empty it. */
interface Find { words: string; clear: () => void }

/**
 * What stands on a PC, and what was ordered for it and is not there (`coming`, also when that failed); of both, those whose title,
 * folder or name in the store holds the words. `known`: how many there are at all.
 */
export function foundThere(device: PluginDevice, words: string) {
  const all = device.plugins.filter(({ is }) => is !== 'absent');
  const onTheWay = device.orders.filter(({ plugin, want, stage }) => want === 'install' && stage !== 'done' && !all.some(({ store }) => store === plugin));
  const holds = (...names: (string | undefined)[]) => names.some((name) => name?.toLowerCase().includes(words.toLowerCase()));
  return {
    known: all.length + onTheWay.length,
    there: all.map((plugin) => ({ plugin, title: titleThere(plugin) })).filter(({ plugin, title }) => holds(title, plugin.folder, plugin.store)),
    coming: onTheWay.map((order) => ({ order, plugin: order.plugin, title: nameOf(order.plugin) })).filter(({ plugin, title }) => holds(title, plugin)),
  };
}

/** What stands there, and what is on its way; of both, what holds the searched words. */
function DevicePlugins({ device, find }: { device: PluginDevice; find: Find }) {
  if (device.kind !== 'pc') return <Row label="No plugins of its own" hint={noPlugins(device)} />;
  const { known, there, coming } = foundThere(device, find.words);
  return (
    <>
      {!known && <Row label={device.knows ? 'No plugins there' : 'Not known yet'} hint={noPlugins(device)} />}
      {there.map(({ plugin }) => <ThereRow key={plugin.folder} device={device} id={plugin.store} there={plugin} />)}
      {coming.map(({ plugin }) => <ThereRow key={plugin} device={device} id={plugin} />)}
      {known > 0 && !there.length && !coming.length && (
        <Row label={`No plugin there matches “${find.words}”`} hint={device.knows ? undefined : noPlugins(device)}>
          <ActionButton label="Show all" onClick={find.clear} />
        </Row>
      )}
    </>
  );
}

/** The chosen device in place of this one. In a search its choice stands further down (PluginsPage.tsx), so the title names it. */
export function OtherDevice({ device, find }: { device: PluginDevice; find: Find }) {
  const bar = barThere(device, deviceList.value?.devices ?? []);
  return (
    <>
      {device.user === undefined && !find.words && (
        <Group title="Dashboards in its bar" id="settings-device-bar" hint={`${THEIR_BAR}${bar?.waits ? ` ${barWaits(device)}` : ''}`}>
          {bar?.rows.length ? bar.rows.map(({ id }, at) => <BarRow key={`${device.key} ${id}`} device={device} bar={bar} at={at} />) : <Row label="Its dashboards" hint={noBar(device, bar !== undefined)} />}
        </Group>
      )}
      <Group key={device.key} title={find.words ? `Plugins on “${device.name}”` : 'Its plugins'} id="settings-device-plugins" hint={device.kind === 'pc' ? pluginsHint(device) : undefined} hintLast={!!find.words}>
        <DevicePlugins device={device} find={find} />
      </Group>
    </>
  );
}
