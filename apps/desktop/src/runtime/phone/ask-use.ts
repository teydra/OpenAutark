// 4A13: phone use asked for from the PC. Owner (batch-4 #159/#162): "Phone use muss ich selbst einschalten" – the agent
// sends the ask to the phone instead of waiting for the person to find the switch.
// Owns: the tool phone.ask_use and its answer. Never: turns phone use on itself (Android's Accessibility switch stays the
// person's tap), or asks a phone whose agents are off.

import { failure, text, type ToolDef } from '../tools/types.ts';
import { defineTool } from '../tools/builtin/util.ts';
import type { PhoneDriver, PhoneStepOptions } from './driver.ts';
import { personStep, phone } from './step.ts';

export type AskUsePhone = Pick<PhoneDriver, 'devices' | 'state'>;

export const ASKED_USE = 'The phone now shows the person the notification "Let the AI use this phone"; one tap opens the disclosure and Android\'s Accessibility switch for Autark (an app from outside the Play Store first needs Settings › Apps › Autark › ⋮ › Allow restricted settings). Phone use stays the person\'s to switch on: I tell them in one line and go on once phone.status shows the phone as device.';

/** The answer for one phone: its state as phone.status lists it, then the ask itself when phone use is off. */
export async function askUse(adb: AskUsePhone, serial: string | undefined, opts: PhoneStepOptions): Promise<{ ok: boolean; line: string }> {
  const listed = await adb.devices().catch(() => []);
  const apps = listed.filter((device) => device.transport === 'autark-app');
  const target = serial ? listed.find((device) => device.serial === serial) : apps.length === 1 ? apps[0] : undefined;
  if (!target) return { ok: false, line: serial ? `${serial} is not connected here: phone.status lists the phones.` : apps.length ? 'Several phones have the Autark app: pass the one as device (phone.status lists them).' : "No phone with the Autark app is connected to this PC: the person opens the Autark app on the phone once, it reconnects by itself (knowledge.open devices/phone-app)." };
  if (target.transport !== 'autark-app') return { ok: true, line: `${target.serial} is an ADB phone: it needs no phone use switch.` };
  if (target.state === 'agents off') return { ok: false, line: `${target.serial} has agents off: its switch "Agents may work on this device" is the person's (Settings › Devices). I do not ask the phone.` };
  if (target.state === 'device') return { ok: true, line: `Phone use is on already on ${target.serial}.` };
  // the phone answers any step with phone use off by posting its EnablePrompt notification (Android UseLink.handle)
  try {
    await adb.state(target.serial, opts);
    return { ok: true, line: `Phone use is on already on ${target.serial}.` };
  } catch (error) {
    const said = error instanceof Error ? error.message : String(error);
    if (/^Phone use is off|notification "Let the AI use this phone"/.test(said)) return { ok: true, line: `${target.serial}: ${ASKED_USE}` };
    return { ok: false, line: `${target.serial} did not take the ask: ${said.slice(0, 300)}` };
  }
}

export function askUseTool(adb: AskUsePhone): ToolDef {
  return defineTool<{ serial?: string }>({
    name: 'phone.ask_use',
    description: 'Asks the person on the phone to switch phone use on, when phone.status shows "phone use off": the phone shows them a notification, one tap opens the switch. I never switch it on myself.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    category: 'device', remote: true, onPhone: true,
    needs: { gate: 'phone' },
    describe: (_args, ctx) => phone('Ask the person to switch phone use on', ctx, true),
    async run(args, ctx) {
      const { ok, line } = await askUse(adb, args.serial, personStep(ctx));
      return ok ? text(line) : failure(line);
    },
  });
}
