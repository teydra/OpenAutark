// Native iPhone control joins the existing phone driver at the same seam as ADB and the phone app.
// Owns: routing by the existing device id and runtime composition. Never: a second agent tool vocabulary.
import type { RuntimeServices } from '../contracts.ts';
import type { PhoneDriver, PhoneOpenTarget, PhoneStepOptions } from '../phone/driver.ts';
import type { MaintenancePhone } from '../phone/drivers.ts';
import { NO_ADB_ON_IPHONE } from '../phone/iphone-entries.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { NativeHelper } from './install.ts';
import { IphoneCli } from './cli.ts';
import { IphoneNativeService } from './service.ts';

declare module '../contracts.ts' { interface RuntimeServices { iphoneNative?: IphoneNativeService } }

export function withNativeIphone<T extends PhoneDriver & Pick<MaintenancePhone, 'adbLink'>>(base: T, service: IphoneNativeService): T {
  const native = service.driver;
  const route = async (serial?: string) => {
    if (serial) return { serial, driver: service.enabled(serial) ? native : base };
    if (!service.ids().length) return { serial, driver: base };
    const rows = await base.devices();
    // An iPhone set up here is itself whichever way is open: with its cable out the step is refused, not handed to its app (see byApp).
    const mine = new Set([...await native.devices(), ...rows.filter((p) => service.enabled(p.serial))].filter((p) => p.state === 'device').map((p) => p.serial));
    if (!mine.size) return { serial, driver: base }; // as if none were set up: the base knows its own phones better
    // A phone whose phone use is off counts too: the step may have been meant for it, and it must not land on the iPhone.
    const others = rows.some((p) => !service.enabled(p.serial) && (p.state === 'device' || p.state === 'phone use off'));
    if (others || mine.size > 1) throw new WorkforceError('conflict', 'Name the phone device: more than one phone is connected. No command was sent.');
    return { serial: [...mine][0], driver: native };
  };
  const stepOf = (id: string | undefined, step?: PhoneStepOptions) => id && service.enabled(id) ? { ...step, signal: service.signal(id, step?.signal) } : step;
  const wrapped = Object.assign({}, base, {
    async available() { return service.ids().length > 0 || base.available(); },
    async devices() { const ids = new Set(service.ids()); return [...(await base.devices()).filter((d) => !ids.has(d.serial)), ...await native.devices()]; },
  });
  // Asked before an agent opens anything (second-screen.ts). The base refuses an iPhone whose Autark app is not in front, which is the usual case.
  if (base.adbLink) wrapped.adbLink = async (serial, open) => {
    const to = await route(serial);
    return to.driver === native ? { why: NO_ADB_ON_IPHONE } : base.adbLink!(serial, open);
  };
  // Two ways can reach one iPhone. Its app counts in pixels, this one in points, so a step with a place never changes its way:
  // a point read here would touch somewhere else there. What its app alone knows (its list of entries, and opening one) has no place and goes there.
  const byApp = (name: string, args: unknown[]) => name === 'entries' || (name === 'open' && Boolean((args[0] as PhoneOpenTarget | undefined)?.iphone));
  // Only methods of PhoneDriver. Others (Android maintenance, second screens) keep their own explicit gates.
  for (const [name, stepIndex] of Object.entries({ state: 0, screenshot: 0, uiTree: 0, tap: 2, swipe: 3, type: 1, key: 1, open: 1, say: 2, appFor: 1, entries: 0, gesture: 2, record: 0, moon: 1 })) {
    (wrapped as unknown as Record<string, unknown>)[name] = async (serial: string | undefined, ...args: unknown[]) => {
      let selected = await route(serial);
      if (selected.driver === native && byApp(name, args)) selected = { ...selected, driver: base };
      const fn = (selected.driver as unknown as Record<string, unknown>)[name];
      if (typeof fn !== 'function') {
        if (name === 'appFor') return undefined;
        throw new WorkforceError('unavailable', `Native iPhone control does not support ${name}. No command was sent.`);
      }
      args[stepIndex] = stepOf(selected.serial, args[stepIndex] as PhoneStepOptions | undefined);
      // A long keyboard step also stops when the person's device switch changes, not merely at the next tool call.
      const monitor = selected.driver === native && selected.serial ? setInterval(() => {
        if (!service.enabled(selected.serial!)) service.cancel(selected.serial!);
      }, 200) : undefined;
      try { return await fn.call(selected.driver, selected.serial, ...args); }
      finally { if (monitor) clearInterval(monitor); }
    };
  }
  return wrapped;
}

export function nativeIphone<T extends PhoneDriver & Pick<MaintenancePhone, 'adbLink'>>(s: RuntimeServices, phones: T): T {
  const helper = new NativeHelper(s.paths.data, s.paths.resources);
  const service = new IphoneNativeService(s.paths.data, () => s.devices.list(), helper, new IphoneCli(helper));
  s.iphoneNative = service;
  return withNativeIphone(phones, service);
}
