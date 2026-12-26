// The question Remove asks, the same in Settings › Devices and in the profile menu's account view (shell/AccountView.tsx): what
// happens, and what stays open. A device the person takes out comes back with one tap from another company of theirs that still
// has it, so for their own device the question names those companies and has one box, not ticked, that takes it out of them too
// (24.12.2026). It opens at once; the companies are asked meanwhile, and the yes waits for their answer, at most WAIT_MS:
// pressed before it, a lost phone would stay in a company nobody had named.
// Owns: this question, its box and its call. Never: decides who may remove (DevicesGroup.tsx canRemove), or what another company
// does with it (runtime/remote/remove-elsewhere.ts).

import { signal, type Signal } from '@preact/signals';
import type { Device, DeviceElsewhere } from '../../shared/model/devices.ts';
import { deviceList } from '../lib/devices.ts';
import { rpc } from '../lib/rpc.ts';
import { can } from '../lib/session.ts';
import { pushToast } from '../lib/toasts.ts';
import { Spinner } from '../lib/ui.tsx';
import { inNativeApp } from '../pwa/native.ts';
import { ALSO_REMOVE, comesBack, removeBody, stillIn } from './connect-text.ts';
import type { Ask } from './controls.tsx';

/** Where else it is: undefined while that is asked, 'unknown' when it failed; null: not the person's own device. */
type Where = DeviceElsewhere | 'unknown' | null | undefined;
interface Asked { device: Device; where: Signal<Where>; also: Signal<boolean> }
/** So long the yes waits for the companies' answer; one that comes later still shows. */
const WAIT_MS = 8_000;

const companiesOf = (where: Where) => (where && where !== 'unknown' ? where.companies : []);

const Body = ({ device, where, also }: Asked) => <>{removeBody(device, deviceList.items.value, inNativeApp())} {where.value === undefined && <><Spinner inline label="" /> </>}{comesBack(device, where.value, also.value)}</>;

function AlsoRemove({ where, also }: Asked) {
  const companies = companiesOf(where.value);
  if (!companies.length) return null;
  return (
    <label class="check-row remove-also">
      <input type="checkbox" checked={also.value} onChange={(event) => { also.value = event.currentTarget.checked; }} />
      <span>{ALSO_REMOVE}<small>{companies.map(({ name }) => name).join(', ')}</small></span>
    </label>
  );
}

export function removeQuestion(device: Device): Ask {
  const asked: Asked = { device, where: signal<Where>(null), also: signal(false) };
  if (!device.self && can('devices.elsewhere')) {
    asked.where.value = undefined;
    void rpc.call('devices.elsewhere', { id: device.id }).then((where) => { asked.where.value = where; }, () => { asked.where.value = 'unknown'; });
    setTimeout(() => { if (asked.where.value === undefined) asked.where.value = 'unknown'; }, WAIT_MS);
  }
  return {
    title: `Remove ${device.name}?`, body: <Body {...asked} />, more: <AlsoRemove {...asked} />, wait: () => asked.where.value === undefined, yes: 'Remove',
    run: async () => {
      const companies = asked.also.value ? companiesOf(asked.where.value).map(({ folder }) => folder) : [];
      const { failed } = await rpc.call('devices.revoke', { id: device.id, ...(companies.length ? { companies } : {}) });
      deviceList.reload(); // a colleague's phone hears no device events
      if (failed?.length) pushToast({ ...stillIn(device.name, failed), tone: 'error' }, 0); // its row is gone from the list
    },
  };
}
