// Settings › Plugins, what was ordered over several devices: what waits here for this person's yes, what has it and is not done
// yet, and what this person ordered for others and still counts. A yes to an install shows the same as the store's own question
// (store-question.tsx); taking an order back leaves what it did.
// Owns: these groups, and the buttons of a row about another device. Never: the sentences (device-words.ts), the calls
// (plugins/devices.ts), or who may order what (runtime/plugins/orders).

import type { PluginAsk, PluginStanding, PluginWant } from '../../shared/api/methods-plugin-devices.ts';
import type { MenuSection } from '../lib/popover.tsx';
import { can } from '../lib/session.ts';
import { answerAsk, cancelOrder, deviceList, isHere, orderOn, otherDevice } from '../plugins/devices.ts';
import { PluginIcon } from '../plugins/PluginIcon.tsx';
import { ActionButton, Group, Row, useInline, type Inline } from './controls.tsx';
import { askedBy, byOwner, deviceName, GOES_HERE, GOES_THERE, ORDERS_HINT, stands, standsWide, WANTS } from './device-words.ts';
import { DeviceLines } from './InstallOn.tsx';
import { askAboutOrder, askForOthers } from './store-question.tsx';

export interface Act { label: string; run: () => void; danger?: boolean }

/** The same steps in the row's menu. */
export const menuOf = (acts: readonly Act[]) => (): MenuSection[] => {
  const items = (danger: boolean) => acts.filter((one) => (one.danger === true) === danger).map(({ label, run }) => ({ label, danger, onSelect: run }));
  return [items(false), items(true)].flatMap((part) => (part.length ? [{ items: part }] : []));
};

export const Acts = ({ acts, title, busy }: { acts: readonly Act[]; title: string; busy: boolean }) => (
  <>{acts.map(({ label, run, danger }) => (
    <button key={label} type="button" class={`button ghost small${danger ? ' danger' : ''}`} aria-label={`${label} ${title}`} disabled={busy} onClick={run}>{label}</button>
  ))}</>
);

/** `where`: how the question names the place. */
export const askToRemove = (inline: Inline, title: string, where: string, run: () => Promise<unknown>): void =>
  inline.ask({ title: `Remove ${title} ${where}?`, body: GOES_THERE, yes: 'Remove', run });

/** A failed install once more, as the store has it now: the question opens with that device chosen, or where the order was for. */
export const orderAgain = (inline: Inline, plugin: string, key?: string): Act => ({ label: 'Order again', run: () => void askForOthers(inline, plugin, key) });

function AskRow({ ask }: { ask: PluginAsk }) {
  const inline = useInline();
  const { mark, want } = ask;
  const name = byOwner(ask.name, ask.plugin);
  const look = (): void => {
    // a pause can install too, on a PC that missed the install before it
    if (ask.shown !== undefined) void askAboutOrder(inline, ask);
    else inline.ask({ title: `${WANTS[want]} ${name}?`, body: want === 'remove' ? GOES_HERE : askedBy(ask), yes: WANTS[want], calm: want !== 'remove', run: () => answerAsk(mark, true) });
  };
  return (
    <Row class={inline.asking ? 'plugin-wide' : ''} inline={inline} label={<><PluginIcon plugin={{ title: ask.name }} /><span>{WANTS[want]} {name}</span></>} hint={askedBy(ask)}>
      <Acts title={`to ${name}`} busy={inline.busy} acts={[{ label: 'No', run: () => void inline.run(() => answerAsk(mark, false)) }]} />
      <ActionButton label="Look at it" name={`Look at ${name}`} busy={inline.busy} onClick={look} />
    </Row>
  );
}

/** It has the yes: while it downloads, or as long as the store cannot be reached, it can still be stopped. */
function ComingRow({ ask }: { ask: PluginAsk }) {
  const inline = useInline();
  const name = byOwner(ask.name, ask.plugin);
  return (
    <Row inline={inline} label={<><PluginIcon plugin={{ title: ask.name }} /><span>{WANTS[ask.want]} {name}</span></>} hint={askedBy(ask)}>
      <Acts title={name} busy={inline.busy} acts={[{ label: 'Cancel', run: () => void inline.run(() => answerAsk(ask.mark, false)) }]} />
    </Row>
  );
}

/** What somebody ordered for the PC here, until this person says yes or no, and after a yes until it is done. */
export function PluginAsks() {
  const all = deviceList.value?.asks ?? [];
  if (!can('plugins.answer')) return null;
  const asks = all.filter(({ agreed }) => !agreed);
  const coming = all.filter(({ agreed }) => agreed);
  return (
    <>
      {asks.length > 0 && (
        <Group title="Waiting for your yes" id="settings-plugin-asks" hint="Nothing of this happens before you say yes.">
          {asks.map((ask) => <AskRow key={ask.mark} ask={ask} />)}
        </Group>
      )}
      {coming.length > 0 && (
        <Group title="You said yes" id="settings-plugin-coming" hint="It is not done yet, and you can still stop it.">
          {coming.map((ask) => <ComingRow key={ask.mark} ask={ask} />)}
        </Group>
      )}
    </>
  );
}

function OrderRow({ order }: { order: PluginStanding }) {
  const inline = useInline();
  const { key, plugin, name, want, on, gone } = order;
  const all = on === 'company' ? 'company' : 'mine';
  const device = on === 'device' ? deviceList.value?.devices.find((one) => one.key === order.device) : undefined;
  const there = device?.orders.find((one) => one.plugin === plugin);
  const says = device ? `${deviceName(device, isHere(device))}: ${stands(there ?? { plugin, want, stage: 'waits' }, device)}` : standsWide(order);
  const again = (next: Exclude<PluginWant, 'install'>) => () => void inline.run(() => orderOn(plugin, next, all));
  const wide = on !== 'device' && want !== 'remove' && !gone && can('plugins.order') && (on === 'mine' || deviceList.value?.company);
  const failed = want === 'install' && !gone && (deviceList.value?.devices ?? [])
    .some(({ key: at, orders }) => (on !== 'device' || at === order.device) && orders.some((one) => one.plugin === plugin && one.want === want && one.stage === 'failed'));
  const acts: Act[] = [
    ...(failed && can('plugins.install') ? [orderAgain(inline, plugin, order.device)] : []),
    ...(!wide ? [] : want === 'pause' ? [{ label: 'Resume everywhere', run: again('resume') }] : [{ label: 'Pause everywhere', run: again('pause') }]),
    ...(can('plugins.cancel') ? [{ label: 'Take back', run: () => void inline.run(() => cancelOrder(key)) }] : []),
    ...(!wide ? [] : [{ label: 'Remove everywhere', danger: true, run: () => askToRemove(inline, name, on === 'company' ? 'in the whole company' : 'from all your devices', () => orderOn(plugin, 'remove', all)) }]),
  ];
  return (
    <Row inline={inline} menu={menuOf(acts)} label={<><PluginIcon plugin={{ title: name }} /><span>{byOwner(name, plugin)}</span></>}
      hint={<><div>{says}</div>{on !== 'device' && <DeviceLines plugin={plugin} />}</>}>
      <Acts acts={acts} title={name} busy={inline.busy} />
    </Row>
  );
}

/** What this person ordered for other devices and what still counts. What the chosen device was told stands in its own list. */
export function PluginOrders() {
  const other = otherDevice.value?.key;
  const orders = (deviceList.value?.orders ?? []).filter(({ on, device }) => on !== 'device' || device !== other);
  if (!orders.length) return null;
  return (
    <Group title="Your orders for devices" id="settings-plugin-orders" hint={ORDERS_HINT}>
      {orders.map((order) => <OrderRow key={order.key} order={order} />)}
    </Group>
  );
}
