// The dashboards of one device's bar as a list to switch on and off: a row for each that can stand there, in the bar's order,
// and Move up and Move down in its menu. The bar's own menu (plugins/BarIcon.tsx) has the same choice without what was installed
// for other devices only; here that is a row switched off. With `device` it is another device's bar. With none to switch, one row says why.
// Owns: these rows and their words. Never: decides what stands in a bar (shared/model/plugins.ts) or saves it (plugins/plugins.ts).

import type { ComponentChildren } from 'preact';
import type { PluginDevices, PluginInfo } from '../../shared/api/methods-plugins.ts';
import type { IconName } from '../lib/icons.tsx';
import type { MenuSection } from '../lib/popover.tsx';
import { Spinner } from '../lib/ui.tsx';
import { PluginIcon } from '../plugins/PluginIcon.tsx';
import { allFor, barOf, listError, mayChange, moveDashboard, plugins, tickDashboard } from '../plugins/plugins.ts';
import { Row, Toggle, useInline } from './controls.tsx';

function BarRow(props: { plugin: PluginInfo; device?: string; kind?: PluginDevices; before?: string; after?: string }) {
  const { plugin, device, kind } = props;
  const inline = useInline();
  const on = barOf(device, kind).some(({ id }) => id === plugin.id);
  const step = (label: string, icon: IconName, to: string | undefined) => ({
    label, icon, disabled: to === undefined, onSelect: () => { if (to !== undefined) void inline.run(() => moveDashboard(plugin.id, to, device, kind)); },
  });
  const menu = (): MenuSection[] => mayChange() ? [{ items: [step('Move up', 'arrow-up', props.before), step('Move down', 'arrow-down', props.after)] }] : [];
  return (
    <Row label={<><PluginIcon plugin={plugin} /><span>{plugin.title}</span></>} hint={mayChange() ? undefined : on ? 'In the bar' : 'Not in the bar'} menu={menu} inline={inline}>
      {mayChange() && <Toggle label={`${plugin.title} in the bar`} checked={on} onChange={(next) => void inline.run(() => tickDashboard(plugin.id, next, device))} />}
    </Row>
  );
}

/** Why there is nothing to switch. */
function none(list: readonly PluginInfo[] | undefined): ComponentChildren {
  if (!list) return listError.value ? 'Your plugins could not be read' : <Spinner inline />;
  if (list.some((plugin) => plugin.paused && plugin.dashboard !== undefined)) return mayChange() ? 'Paused. Resume one in the list below, or get a new one.' : 'Paused';
  if (list.some((plugin) => plugin.store?.out && plugin.dashboard !== undefined)) return 'Switched off, because the store took it out. Its row below says more.';
  return mayChange() ? 'You have none yet. Each one you add stands in the bar by itself, with its own icon.' : 'There is none yet';
}

/** `device`: whose bar, by its row in devices.list, and what it counts as; without it, this one's. */
export function PluginBar(props: { device?: string; kind?: PluginDevices }) {
  const { device, kind } = props;
  const all = allFor(device, kind);
  if (!all.length) return <Row label="Your dashboards" hint={none(plugins.value)} />;
  return <>{all.map((plugin, at) => <BarRow key={plugin.id} plugin={plugin} device={device} kind={kind} before={all[at - 1]?.id} after={all[at + 1]?.id} />)}</>;
}
