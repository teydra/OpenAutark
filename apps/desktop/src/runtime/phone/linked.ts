// The phones linked to this company: the person's phones with the Autark app (a phone record carrying the key it paired
// with – devices/rendezvous/phone.ts relayPhone; the devices list carries it to every PC of mine) with their phone use now,
// and the phones attached over ADB (KI-Runde 17.11.2026: an ADB phone counted as linked nowhere, so phone.* stayed
// refused outside computer mode while a phone hung on the cable). What hangs off this PC comes from the driver itself
// (services.phones.here, contracts/phones.ts), what hangs off another PC from that PC's caps (devices/tools.ts
// localCaps) – `pc` names it while it is not this one, and phone.* then runs there with `device: <that PC>`.
// phone.* works while an app phone is linked or adb is on this PC (PHONE_LINKED, every phone tool's worksWhen – the registry
// offers it then, tools/registry.ts; with adb, phone.* says itself when no phone is on the cable; a mode that names phone.*
// keeps it, for setting adb up; the offer follows no cable, so it changes only when a phone is paired or unpaired or adb is
// installed), "# Where I am" names them (context/environment.ts devicesLine) and devices.list lists them (devices/list-tool.ts).
// A call that names a phone runs on the PC that holds it (holdingPc, tools/placement.ts).
// Owns: that list, holdingPc and PHONE_LINKED. Never: reaches a phone, names a revoked one, or reads the caps of a PC that is offline
// (its last caps would keep a phone it no longer holds).

import type { RuntimeServices } from '../contracts.ts';
import type { Device } from '../../shared/model/devices.ts';
import type { ToolContext, WorksWhen } from '../tools/types.ts';
import '../contracts/phones.ts';
import { DevicesRepo } from '../devices/repo.ts';
import { relayPhone } from '../devices/rendezvous/phone.ts';

/** `use` (an app phone attached to this PC): 'on' / 'off' while it is connected, 'away' while no PC holds it; undefined
 *  while another PC holds it (`pc`) – that PC knows its use. An ADB phone has none. */
export interface LinkedPhone { id: string; name: string; via: 'app' | 'adb'; pc?: string; use?: 'on' | 'off' | 'away' }

const safe = <T>(read: () => T, fallback: T): T => { try { return read(); } catch { return fallback; } };

/** The linked PCs that are online; their caps name the phones they hold. */
const otherPcs = (services: Pick<RuntimeServices, 'devices'>) =>
  safe(() => services.devices.list(), []).filter((device) => device.kind === 'pc' && device.status !== 'revoked' && device.status !== 'offline' && !device.self);
const phonesHere = (services: Pick<RuntimeServices, 'phones'>) => safe(() => services.phones?.here?.(), undefined) ?? { app: [], adb: [] };

/** An iPhone this PC controls itself (iphone-native/): it is held here also while its Autark app is away, its usual case. */
const nativeHere = (services: Pick<RuntimeServices, 'iphoneNative'>, phone: string) => safe(() => services.iphoneNative?.enabled(phone), undefined) === true;

/** The PC that holds a phone now – an app phone by its device id, an ADB one by its serial; undefined while none does.
 *  `home` goes first: two PCs may each run an emulator of the same serial. */
export function holdingPc(services: Pick<RuntimeServices, 'devices' | 'phones' | 'iphoneNative'>, phone: string, home?: string): { id?: string; name: string; self: boolean } | undefined {
  const mine = phonesHere(services);
  const self = safe(() => services.devices.self(), undefined);
  const here = mine.app.includes(phone) || mine.adb.includes(phone) || nativeHere(services, phone) ? { id: self?.id, name: self?.name ?? 'this PC', self: true } : undefined;
  const others = otherPcs(services).filter((pc) => pc.caps?.appPhones?.includes(phone) || pc.caps?.adbPhones?.includes(phone));
  const there = others.find((pc) => pc.id === home) ?? (here ? undefined : others[0]);
  return there ? { id: there.id, name: there.name, self: false } : here;
}

/** ADB over the app has to be opened on the PC with the app link. Never send local numbers back to another PC. */
export function connectElsewhere(ctx: ToolContext, phone: Device): string | undefined {
  if (phone.status === 'revoked' || phonesHere(ctx.services).app.includes(phone.id)) return undefined;
  const pc = otherPcs(ctx.services).find((other) => other.status === 'online' && other.caps?.appPhones?.includes(phone.id));
  if (!pc) return undefined;
  const where = `${phone.name} · ${phone.id} · Autark app on ${pc.name}`;
  if (ctx.fromPc || !pc.n || !phone.n) return `${where} (devices.list shows the numbers on the calling PC)`;
  if (pc.commOnly) return `${where} (PC ${pc.n}, agents off)`;
  return `${where} · for Android with Full access: phone.connect {phone: ${phone.n}, device: ${pc.n}}`;
}

export function linkedPhones(services: Pick<RuntimeServices, 'db' | 'devices' | 'phones' | 'iphoneNative'>): LinkedPhone[] {
  const others = otherPcs(services);
  const mine = phonesHere(services);
  const app = safe(() => new DevicesRepo(services.db).list({ kinds: ['phone'] }).filter(relayPhone), []).map((phone): LinkedPhone => {
    if (nativeHere(services, phone.id)) return { id: phone.id, name: phone.name, via: 'app', use: 'on' };
    const pc = mine.app.includes(phone.id) ? undefined : others.find((device) => (device.caps?.appPhones ?? []).includes(phone.id));
    if (pc) return { id: phone.id, name: phone.name, via: 'app', pc: pc.name };
    return { id: phone.id, name: phone.name, via: 'app', use: safe(() => services.phones?.useOf(phone.id), undefined) ?? 'away' };
  });
  const elsewhere = others.flatMap((pc) => (pc.caps?.adbPhones ?? []).map((serial) => ({ serial, pc: pc.name })));
  const adb = [
    ...mine.adb.map((serial): LinkedPhone => ({ id: serial, name: serial, via: 'adb' })),
    ...elsewhere.filter((entry) => !mine.adb.includes(entry.serial)).map((entry): LinkedPhone => ({ id: entry.serial, name: entry.serial, via: 'adb', pc: entry.pc })),
  ];
  return [...app, ...adb];
}

/** What phone operations need: a linked app phone or adb here. The host-only phone.emulator checks for the SDK itself. */
export const PHONE_LINKED: WorksWhen & Required<Pick<WorksWhen, 'why'>> = Object.freeze({
  here: (services: RuntimeServices) => services.phones?.adbInstalled?.() === true || linkedPhones(services).some((phone) => phone.via === 'app'),
  why: (name: string) => `${name} needs a linked phone or adb on this PC, and neither is here: the person links theirs with the Autark app (knowledge.open devices/phone-app); adb is set up by an agent in computer mode (knowledge.open devices/adb).`,
  named: true as const,
});
