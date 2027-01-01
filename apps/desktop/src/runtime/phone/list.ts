// What phone.status shows without a phone: every phone this PC can use, with its state, the linked ones that are offline (since
// when, and what brings them back), and the phones nearby that offer pairing (until 0.3.70 the tool phone.devices).
// Owns: that list and its lines. Never: reads a screen, or connects a phone.

import { text, type ToolContext, type ToolOutput } from '../tools/types.ts';
import { seenText } from '../devices/reach.ts';
import { notConnected } from './connect.ts';
import type { PhoneDriver, PhoneWireless } from './driver.ts';
import { darkOf, type ScreenDark } from './dark.ts';
import { IPHONE_HINT, isIphone } from './iphone-entries.ts';
import { connectElsewhere, holdingPc } from './linked.ts';
import type { AdbReach } from './uiautomator.ts';

/** 8-1.2: the screenDark flags of this PC (dark.ts); none in a context without a data folder. */
function darkStore(ctx: ToolContext): ScreenDark | undefined {
  try { return darkOf(ctx.services.paths.data); } catch { return undefined; }
}

/** 4A13 (owner: "Phone use muss ich selbst einschalten"): the way to ask for it from here, beside the phone's state. */
export const USE_OFF_HINT = ' (phone.ask_use shows the person the notification "Let the AI use this phone"; the switch is theirs to tap)';

/** What an offline phone waits for: its app opens the link by itself (Android LinkReturn, UseService). */
export const COMES_BACK = 'It comes back by itself once it is switched on, was unlocked once after a restart and has internet; if it stays away, the person opens the Autark app on it once (knowledge.open devices/phone-app).';

/** Whether adb reaches the phone, for the tools that need it. A link through the app opens by itself when one of them runs. */
const REACH: Record<AdbReach, string> = { up: ' · adb link up', repairing: ' · adb link being repaired (ready again in a few seconds)', off: ' · adb link not up' };

type Lister = Pick<PhoneDriver, 'available' | 'devices' | 'adbTrouble'> & Pick<PhoneWireless, 'discover'>;

/** A phone's number in the agent's device list. A linked PC that asks has a list of its own: it gets the serials only. */
function numberOf(serial: string, ctx: ToolContext): number | undefined {
  if (ctx.fromPc) return undefined;
  try { return ctx.services.devices.list().find((device) => device.kind === 'phone' && device.id === serial)?.n; } catch { return undefined; }
}

/** Linked phones not in the local list: where to reach them, or when they went offline. */
function linkedLines(ctx: ToolContext, listed: readonly string[]): string[] {
  const away: string[] = [];
  const offline: string[] = [];
  try {
    for (const device of ctx.services.devices.list()) {
      if (device.kind !== 'phone' || listed.includes(device.id)) continue;
      const elsewhere = connectElsewhere(ctx, device);
      if (elsewhere) away.push(`- ${elsewhere}`);
      else if (device.status === 'offline' && !holdingPc(ctx.services, device.id)) {
        offline.push(`- ${device.name} · ${device.id} · offline, ${seenText(device.lastSeenAt, Date.now())}${device.n && !ctx.fromPc ? ` · number ${device.n}` : ''}`);
      }
    }
  } catch { return []; }
  if (offline.length) away.push(`Linked, but offline:\n${offline.join('\n')}\n${COMES_BACK}`);
  return away;
}

export async function phoneList(adb: Lister, ctx: ToolContext): Promise<ToolOutput> {
  if (!(await adb.available())) {
    const linked = linkedLines(ctx, []);
    return text(linked.length ? linked.join('\n')
      : "No phone is connected. The person's phone joins with the Autark app (knowledge.open devices/phone-app); another one needs adb, which is not installed here (knowledge.open devices/adb).");
  }
  const list = await adb.devices();
  // Looking for others asks adb, which waits for its repair; the answer that it is being repaired must not.
  const nearby = list.some((d) => d.adb === 'repairing') ? [] : notConnected(await adb.discover().catch(() => []), list);
  const dark = darkStore(ctx);
  const lines = list.map((d) => {
    const n = d.transport === 'autark-app' || d.transport === 'iphone-native' ? numberOf(d.serial, ctx) : undefined;
    if (d.state === 'phone use off' && isIphone(d.model)) return `- ${d.serial} · Autark app · ${d.model}${n ? ` · number ${n}` : ''}${IPHONE_HINT}`;
    return `- ${d.serial} · ${d.state} · ${d.transport === 'iphone-native' ? 'iPhone developer connection' : d.transport === 'autark-app' ? 'Autark app' : 'ADB'}${d.adb ? REACH[d.adb] : ''}${d.model ? ` · ${d.model}` : ''}${n ? ` · number ${n}` : ''}${dark?.has(d.serial) ? ' · screenDark (nothing may light it: phone.ui_tree reads it)' : ''}${d.state === 'phone use off' ? USE_OFF_HINT : ''}`;
  });
  const trouble = adb.adbTrouble?.();
  const near = nearby.map((n) => `- ${n.address} · ${n.service === 'pairing' ? 'pairing dialog open (phone.pair with the code shown there)' : 'paired phone ready to connect (phone.connect)'}`);
  const linked = linkedLines(ctx, list.map((d) => d.serial));
  if (!lines.length && !near.length && !linked.length && !trouble) return text("No phone is connected. The person's phone joins with the Autark app (knowledge.open devices/phone-app); another one with wireless debugging (knowledge.open devices/adb, then phone.pair).");
  const body = [...lines, ...linked, !lines.length && !linked.length ? 'No phone is connected.' : '', near.length ? `Nearby:\n${near.join('\n')}` : '', trouble ?? ''].filter(Boolean).join('\n');
  return { ...text(body), structured: { devices: list.map((d) => (dark?.has(d.serial) ? { ...d, screenDark: true } : d)), nearby } };
}
