// Where a plugin of the store goes: this device, chosen ones, all of this person's, or the whole company (a CEO). It stands in
// the question before the yes (store-question.tsx) as soon as there is more than one device, and names each one with what the
// yes comes to there. After the yes DeviceLines says how far each device is.
// Owns: this choice, what it reaches, and the two lists. Never: the words (device-words.ts), the calls (store-question.tsx,
// plugins/devices.ts), or who may choose what (runtime/plugins/orders).

import type { Signal } from '@preact/signals';
import type { PluginDevice, PluginTargets } from '../../shared/api/methods-plugin-devices.ts';
import type { StoreLook } from '../../shared/api/methods-plugin-store.ts';
import { deviceList, hereDevice, isHere, several } from '../plugins/devices.ts';
import { comesTo, deviceName, notFor, stands } from './device-words.ts';
import { thePc } from './place.ts';

/** `keys` keeps the ticks while something else is chosen. */
export interface Choice { on: 'here' | 'chosen' | 'mine' | 'company'; keys: string[] }

/** More devices than this fold into one line. */
const MANY = 6;

/**
 * Where a question begins: at the device the page is set to, else at this one. What was ordered for all devices or the company
 * goes there again with a new version. `others`: it is here already, so other devices are meant. `key`: this one is.
 */
export function beginOf(look: StoreLook, others: boolean, key?: string): Choice {
  if (key !== undefined) {
    const other = deviceList.value?.devices.find((device) => device.key === key);
    // Never substitute this device or an earlier, wider order for one that cannot show it.
    return { on: 'chosen', keys: other && !notFor(other, look) ? [key] : [] };
  }
  const { id } = look;
  const list = deviceList.value;
  const wide = list?.orders.find(({ plugin, want, on, gone }) => plugin === id && want === 'install' && on !== 'device' && !gone)?.on;
  const here = hereDevice.value?.key;
  const keys = others || here === undefined ? [] : [here];
  if (wide === 'mine' || (wide === 'company' && list?.company)) return { on: wide, keys };
  return { on: others ? 'chosen' : 'here', keys };
}

/** As plugins.install takes it; undefined: this device alone. */
export const targetsOf = ({ on, keys }: Choice): PluginTargets | undefined => (on === 'here' ? undefined : on === 'chosen' ? keys : on);

/** The devices a choice names. */
export function reached({ on, keys }: Choice): PluginDevice[] {
  const devices = deviceList.value?.devices ?? [];
  switch (on) {
    case 'here': return devices.filter(isHere);
    case 'chosen': return devices.filter(({ key }) => keys.includes(key));
    case 'mine': return devices.filter(({ user }) => user === undefined);
    case 'company': return devices;
  }
}

/** The PCs its folder lands on, and how a sentence calls them; `here`: this one too. A phone or a browser means the PC it looks through. */
export function landsOn(choice: Choice): { pc: string; here: boolean; others: boolean } {
  const devices = reached(choice);
  const self = deviceList.value?.devices.find((device) => device.self);
  const pcs = new Set(devices.filter(({ kind }) => kind === 'pc'));
  if (self && devices.some(({ kind, id }) => kind !== 'pc' && id !== undefined)) pcs.add(self);
  const [first] = pcs;
  return { pc: pcs.size > 1 ? 'each of these PCs' : first && !first.self ? `“${first.name}”` : thePc, here: !first || (self !== undefined && pcs.has(self)), others: [...pcs].some(({ user }) => user !== undefined) };
}

/** `begun`: it is installed here already, so "This device" is no choice. */
export function InstallOn({ look, choice, begun, changed }: { look: StoreLook; choice: Signal<Choice>; begun: boolean; changed: () => void }) {
  const list = deviceList.value;
  if (!list || !several.value) return null;
  const { on, keys } = choice.value;
  const set = (next: Partial<Choice>): void => { choice.value = { ...choice.value, ...next }; changed(); };
  const ways: [Choice['on'], string][] = [
    ...(begun ? [] : [['here', 'This device'] as [Choice['on'], string]]), ['chosen', 'Chosen devices'], ['mine', 'All my devices'],
    ...(list.company ? [['company', 'The whole company'] as [Choice['on'], string]] : []),
  ];
  const shown = on === 'here' ? [] : on === 'chosen' ? list.devices : reached(choice.value);
  return (
    <div class="install-on" role="radiogroup" aria-label={`${look.update ? 'Update' : 'Install'} on`}>
      <div class="store-line">{look.update ? 'Update' : 'Install'} on</div>
      {ways.map(([way, label]) => (
        <label key={way} class="check-row install-way">
          <input type="radio" name={`install-on-${look.id}`} aria-label={label} checked={way === on} onChange={() => set({ on: way })} />
          <span>{label}</span>
        </label>
      ))}
      {shown.length > 0 && (
        <ul class="install-devices">
          {shown.map((device) => {
            const name = deviceName(device, isHere(device));
            const said = <span>{name}<span class="install-says"> · {comesTo(device, look)}</span></span>;
            if (on !== 'chosen') return <li key={device.key}>{said}</li>;
            return (
              <li key={device.key}>
                <label class="check-row">
                  <input type="checkbox" aria-label={name} disabled={notFor(device, look) !== undefined} checked={keys.includes(device.key)}
                    onChange={(event) => set({ keys: event.currentTarget.checked ? [...keys, device.key] : keys.filter((key) => key !== device.key) })} />
                  {said}
                </label>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/** How far each device is with what this person ordered for one plugin; nothing where nothing was ordered. */
export function DeviceLines({ plugin }: { plugin: string }) {
  const lines = (deviceList.value?.devices ?? []).flatMap((device) => {
    const order = device.orders.find((one) => one.plugin === plugin);
    return order ? [{ key: device.key, open: order.stage !== 'done', text: `${deviceName(device, isHere(device))}: ${stands(order, device)}` }] : [];
  });
  if (!lines.length) return null;
  const all = <ul class="install-devices">{lines.map(({ key, text }) => <li key={key}>{text}</li>)}</ul>;
  if (lines.length <= MANY) return all;
  const open = lines.filter((line) => line.open).length;
  return <details><summary>{lines.length} devices{open ? `, ${open} not done yet` : ', all done'}</summary>{all}</details>;
}
