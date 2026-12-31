// The phone tools that give this PC's adb a phone and take it away: phone.pair with the 6-digit code from the phone's pairing dialog,
// phone.connect – with `address` over wireless debugging, with `phone` over the phone's own Autark app (app-shell.ts), from anywhere –
// and phone.disconnect, which phone.connect's `off` does too. The answer names the serial, so an agent's own `adb -s` works as well.
// A step that needs ADB opens the app's by itself (drivers.ts adbLink); phone.connect is for what no phone tool does.
// Owns: their schemas and words. Never: repeats a pairing code in a summary or an output, or looks for a phone by its model.

import { failure, text, type ToolContext, type ToolDef } from '../tools/types.ts';
import { defineTool } from '../tools/builtin/util.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { giveSerial } from '../files/shell-phone.ts';
import { pairThenConnect } from './connect.ts';
import type { PhoneDriver, PhoneWireless } from './driver.ts';
import type { MaintenancePhone } from './drivers.ts';
import { phone } from './step.ts';
import { connectElsewhere } from './linked.ts';

const ADDRESS = { type: 'string', minLength: 3, maxLength: 260, description: 'host:port shown on the phone.' };
const NO_SHELL = 'ADB over its Autark app is not on for this phone. The person switches on Full access in the settings of the Autark app on the phone (Settings, Meetings), once; after that it works from anywhere. Without it wireless debugging gives ADB on the same network (knowledge.open devices/adb).';
const short = (value: unknown) => String(value ?? '').slice(0, 80);
const where = (ctx: ToolContext) => ctx.deviceId ?? 'this PC';
/** A phone's number in the device list, also written as text; no ADB serial is that short. */
const numbered = (value: number | string): number | undefined => (/^\d{1,4}$/.test(String(value).trim()) ? Number(value) : undefined);

/** A phone of the device list by its number or id. */
function listedPhone(ctx: ToolContext, named: number | string) {
  const found = ctx.services.devices.list().find((device) => device.kind === 'phone' && (device.n === numbered(named) || device.id === named));
  if (!found) throw new WorkforceError('not_found', `${named} is no phone in my device list: phone.status lists the phones.`);
  return found;
}

export function connectTools(adb: PhoneDriver & PhoneWireless & MaintenancePhone): ToolDef[] {
  const pair = defineTool<{ address: string; code: string; connect?: string }>({
    name: 'phone.pair',
    description: 'Pairs an Android phone over wireless debugging with its pairing code, then connects to it.',
    inputSchema: {
      type: 'object',
      properties: { address: { ...ADDRESS, description: "host:port from the phone's pairing dialog." }, code: { type: 'string', minLength: 6, maxLength: 20 }, connect: { ...ADDRESS, description: 'host:port under Wireless debugging; default the one found nearby.' } },
      required: ['address', 'code'],
      additionalProperties: false,
    },
    category: 'device', remote: true,
    needs: { gate: 'phone' },
    hideArgs: ['code'], // a one-time secret: never in the journal
    // A pairing leaves a lasting trust on the phone that only the phone can undo.
    describe: (args, ctx) => phone(`Pair the Android phone at ${short(args.address)} with ${where(ctx)}`, ctx, false),
    async run(args, ctx) {
      ctx.status('pairing the phone');
      const result = await pairThenConnect(adb, args);
      if (result.connected) return text(`Paired with ${result.paired} and connected to ${result.connected}. phone.status shows the phone as "device" once it is ready.`);
      return text(`Paired with ${result.paired}, not connected yet: ${result.connectError ?? 'no connect port known'} Then call phone.connect.`);
    },
  });

  /** Ends the ADB link of a phone, and says whether it is really gone. */
  async function endLink(serial: string) {
    const result = await adb.disconnect(serial);
    // adb's answer is not the truth for every serial (an mDNS-connected phone): the list is.
    const listed = (await adb.devices().catch(() => undefined))?.some((device) => device.serial.replace(/\.$/, '') === result.serial.replace(/\.$/, ''));
    if (listed) return text(`${result.serial} is still connected (adb did not disconnect it). The person can turn wireless debugging off on the phone.`);
    return text(result.was ? (result.own ? `ADB to the phone ${result.serial} is closed.` : `Disconnected ${result.serial}. The person can turn wireless debugging off on the phone.`) : `${result.serial} was not connected.`);
  }

  const connect = defineTool<{ address?: string; phone?: number | string; off?: number | string }>({
    name: 'phone.connect',
    description: 'Gives this PC\'s adb a phone: with phone over its Autark app, from anywhere, with address over wireless debugging (it changes after the phone restarts). The answer names the serial for my own adb -s commands; off ends the link.',
    inputSchema: {
      type: 'object',
      properties: {
        address: ADDRESS,
        phone: { anyOf: [{ type: 'integer', minimum: 1 }, { type: 'string', minLength: 1, maxLength: 120 }], description: 'In place of address: the phone by its number, when Full access is on in its Autark app.' },
        off: { anyOf: [{ type: 'integer', minimum: 1 }, { type: 'string', minLength: 1, maxLength: 120 }], description: 'Alone: the phone to disconnect, by its number or serial.' },
      },
      additionalProperties: false,
    },
    category: 'device', remote: true,
    needs: { gate: 'phone' },
    describe(args, ctx) {
      if ([args.address, args.phone, args.off].filter((value) => value !== undefined).length !== 1) throw new WorkforceError('bad_request', 'phone.connect takes one of phone or address, to connect, or off, the phone to disconnect.');
      if (args.phone !== undefined) return phone(`Open ADB to the Android phone ${short(args.phone)} over its Autark app from ${where(ctx)}`, ctx, true);
      if (args.off !== undefined) return phone(`Disconnect the Android phone ${short(args.off)} from ${where(ctx)}`, ctx, true);
      return phone(`Connect to the Android phone at ${short(args.address)} from ${where(ctx)}`, ctx, false); // any host:port
    },
    // an older PC ends a link by its serial; it reads no number
    wire: (args) => (args.off === undefined || numbered(args.off) !== undefined
      ? { name: 'phone.connect', args: { ...args }, ...(args.phone !== undefined ? { since: '0.3.76-beta.7' } : args.off === undefined ? {} : { since: '0.3.70' }) }
      : { name: 'phone.disconnect', args: { serial: args.off } }),
    async run(args, ctx) {
      if (args.off !== undefined) {
        const n = numbered(args.off);
        if (n === undefined) return endLink(String(args.off));
        const listed = listedPhone(ctx, n);
        const serial = await adb.adbOf?.(listed.id);
        return serial ? endLink(serial) : failure(`${n} ${listed.name} has no ADB link here that is surely this phone. The link of its Autark app stays; a phone on ADB goes by its serial from phone.status.`);
      }
      ctx.status('connecting to the phone');
      if (args.phone !== undefined) {
        const listed = listedPhone(ctx, args.phone);
        const elsewhere = connectElsewhere(ctx, listed);
        if (elsewhere) return failure(elsewhere);
        const { serial, program, why } = await adb.openShell?.(listed.id) ?? {};
        if (!serial) return failure(why ?? NO_SHELL);
        if (ctx.agent) giveSerial(serial, ctx.agent.id);
        return text(`ADB to ${listed.name} is open for my shell on ${where(ctx)}: ${program ?? 'adb'} -s ${serial} shell … (also push, pull, install, logcat; always with this serial). It closes after 10 idle minutes; then I call this again.`);
      }
      const result = await adb.connect(args.address!);
      const state = (await adb.devices().catch(() => [])).find((device) => device.serial === result.address)?.state;
      const hint = state === 'unauthorized' ? ' The phone waits for the person to unlock it and allow this PC.' : state && state !== 'device' ? ' Reconnect or pair again.' : '';
      return text(`${result.already ? 'Already connected to' : 'Connected to'} ${result.address}${state ? ` (state: ${state})` : ''}.${hint}`);
    },
  });

  const disconnect = defineTool<{ serial: string }>({
    name: 'phone.disconnect',
    description: 'Disconnects a phone on wireless debugging.',
    inputSchema: { type: 'object', properties: { serial: { type: 'string', minLength: 3, maxLength: 120, description: 'From phone.status.' } }, required: ['serial'], additionalProperties: false },
    category: 'device', remote: true, hidden: 'phone.connect',
    needs: { gate: 'phone' },
    describe: (args, ctx) => phone(`Disconnect the Android phone ${short(args.serial)} from ${where(ctx)}`, ctx, true),
    run: (args) => endLink(args.serial),
  });
  return [pair, connect, disconnect];
}
