// What phone.status shows without a phone: every phone this PC can use, with its state, and the phones nearby that offer
// pairing (until 0.3.70 the tool phone.devices).
// Owns: that list and its lines. Never: reads a screen, or connects a phone.

import { text, type ToolContext, type ToolOutput } from '../tools/types.ts';
import { notConnected } from './connect.ts';
import type { PhoneDriver, PhoneWireless } from './driver.ts';
import { darkOf, type ScreenDark } from './dark.ts';

/** 8-1.2: the screenDark flags of this PC (dark.ts); none in a context without a data folder. */
function darkStore(ctx: ToolContext): ScreenDark | undefined {
  try { return darkOf(ctx.services.paths.data); } catch { return undefined; }
}

/** 4A13 (owner: "Phone use muss ich selbst einschalten"): the way to ask for it from here, beside the phone's state. */
export const USE_OFF_HINT = ' (phone.ask_use shows the person the notification "Let the AI use this phone"; the switch is theirs to tap)';

type Lister = Pick<PhoneDriver, 'available' | 'devices'> & Pick<PhoneWireless, 'discover'>;

/** A phone's number in the agent's device list. A linked PC that asks has a list of its own: it gets the serials only. */
function numberOf(serial: string, ctx: ToolContext): number | undefined {
  if (ctx.fromPc) return undefined;
  try { return ctx.services.devices.list().find((device) => device.kind === 'phone' && device.id === serial)?.n; } catch { return undefined; }
}

export async function phoneList(adb: Lister, ctx: ToolContext): Promise<ToolOutput> {
  if (!(await adb.available())) return text("No phone is connected: the Autark app on the person's phone is not connected to this PC right now, and adb is not installed here (knowledge.open devices/phone-app for the app; knowledge.open devices/adb: winget install Google.PlatformTools).");
  const list = await adb.devices();
  const nearby = notConnected(await adb.discover().catch(() => []), list);
  const dark = darkStore(ctx);
  const lines = list.map((d) => {
    const n = d.transport === 'autark-app' ? numberOf(d.serial, ctx) : undefined;
    return `- ${d.serial} · ${d.state} · ${d.transport === 'autark-app' ? 'Autark app' : 'ADB'}${d.model ? ` · ${d.model}` : ''}${n ? ` · number ${n}` : ''}${dark?.has(d.serial) ? ' · screenDark (no wake key, no screenshot: phone.ui_tree reads it)' : ''}${d.state === 'phone use off' ? USE_OFF_HINT : ''}`;
  });
  const near = nearby.map((n) => `- ${n.address} · ${n.service === 'pairing' ? 'pairing dialog open (phone.pair with the code shown there)' : 'paired phone ready to connect (phone.connect)'}`);
  if (!lines.length && !near.length) return text("No phone is connected. The person's phone joins with the Autark app (knowledge.open devices/phone-app); another one with wireless debugging (knowledge.open devices/adb, then phone.pair).");
  const body = [lines.length ? lines.join('\n') : 'No phone is connected.', near.length ? `Nearby:\n${near.join('\n')}` : ''].filter(Boolean).join('\n');
  return { ...text(body), structured: { devices: list.map((d) => (dark?.has(d.serial) ? { ...d, screenDark: true } : d)), nearby } };
}
