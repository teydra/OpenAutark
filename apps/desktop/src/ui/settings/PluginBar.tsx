// The dashboards of one device's bar as a list to switch on and off: a row for each that can stand there, in the bar's order,
// and Move up and Move down in its menu. The same choice as the bar's own menu (plugins/BarIcon.tsx), for whoever looks for it
// in Settings, and with `device` for another device's bar.
// Owns: these rows and their words. Never: decides what stands in a bar (shared/model/plugins.ts) or saves it (plugins/plugins.ts).

import type { PluginInfo } from '../../shared/api/methods-plugins.ts';
import type { IconName } from '../lib/icons.tsx';
import type { MenuSection } from '../lib/popover.tsx';
import { PluginIcon } from '../plugins/PluginIcon.tsx';
import { barOf, choicesOf, mayChange, moveDashboard, tickDashboard } from '../plugins/plugins.ts';
import { Row, Toggle, useInline } from './controls.tsx';

function BarRow(props: { plugin: PluginInfo; device?: string; before?: string; after?: string; offline?: boolean }) {
  const { plugin, device, offline } = props;
  const inline = useInline();
  const on = barOf(device).some(({ id }) => id === plugin.id);
  const step = (label: string, icon: IconName, to: string | undefined) => ({
    label, icon, disabled: to === undefined, onSelect: () => { if (to !== undefined) void inline.run(() => moveDashboard(plugin.id, to, device)); },
  });
  const menu = (): MenuSection[] => mayChange() && !offline ? [{ items: [step('Move up', 'arrow-up', props.before), step('Move down', 'arrow-down', props.after)] }] : [];
  return (
    <Row label={<><PluginIcon plugin={plugin} /><span>{plugin.title}</span></>} hint={mayChange() ? undefined : on ? 'In the bar' : 'Not in the bar'} menu={menu} inline={inline}>
      {mayChange() && <Toggle label={`${plugin.title} in the bar`} checked={on} disabled={offline} onChange={(next) => void inline.run(() => tickDashboard(plugin.id, next, device))} />}
    </Row>
  );
}

/** `device`: whose bar, by its row in devices.list; without it, this one's. `offline`: it shows, but nothing switches. */
export function PluginBar(props: { device?: string; offline?: boolean }) {
  const choices = choicesOf(props.device);
  return <>{choices.map((plugin, at) => <BarRow key={plugin.id} plugin={plugin} device={props.device} offline={props.offline} before={choices[at - 1]?.id} after={choices[at + 1]?.id} />)}</>;
}
