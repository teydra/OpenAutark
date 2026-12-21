// The devices.connect tool for agents – "enter a code" (identity-sync §3.4, P5 30.11.2026: it stays for agents): the same
// request as Settings › Devices "Enter a code" (remote.connect) with a Company ID or My ID. A Company ID makes this device
// a device of a person of that company, a My ID one of that person's devices – either way it holds the company's key and
// joins its sync. Because an agent asked, the request stops at 'confirm' until the person here says yes in Settings ›
// Devices (remote.confirm); then both screens show the same 4-digit code and a person there accepts. This tool only asks.
// Its security need: setup, and in Secure mode the person's own step (connectText).
// A join code (AJ1-…, devices.invite on a device of the company) works here too, the person's yes first as always; its
// secret part shows in no summary.
// Owns: devices.connect and DeviceLink (what the device tools read of pairing). Never: says yes or accepts for anyone, or returns keys.

import type { RemoteService } from '../remote/service.ts';
import { isInvite } from '../../shared/company/index.ts';
import { json, type ToolDef } from '../tools/types.ts';
import { defineTool } from '../tools/builtin/util.ts';
import type { Meeting } from './rendezvous/service.ts';

/** Pairing for devices.connect, devices.invite and devices.list (devices/connect.ts passes them). No decide: no tool accepts a request. */
export interface DeviceLink {
  remote: Pick<RemoteService, 'ids' | 'connect' | 'invite' | 'invites' | 'revokeInvite'>;
  meeting: Pick<Meeting, 'state'>;
}

/** A code as a summary may say it: a join code without its secret. */
const shownCode = (code: string) => (isInvite(code) ? `${code.trim().slice(0, 14)}…` : code);

/** devices.connect in Secure mode, in my own words: a device that joins a company holds its key and gets its data, so joining is the person's step. */
export function connectText(name: string): string {
  return `A device that joins a company holds the company's key and gets its chats, settings and secrets as its person may, so in Secure mode joining is ${name}'s own step: they enter the code in Settings › Devices. I tell ${name} which company and why.`;
}

export function devicesConnect(link: DeviceLink): ToolDef {
  return defineTool<{ code: string }>({
    name: 'devices.connect',
    description: "Asks to add this device to a company, by its 9-digit Company ID or a person's My ID. With a Company ID it becomes a device of a person of that company, with a My ID one of that person's devices; either way it holds the company's key and joins its sync. The person here says yes in Settings › Devices first, then a person there accepts the same 4-digit code.",
    inputSchema: {
      type: 'object',
      properties: {
        code: { type: 'string', minLength: 9, maxLength: 200, description: 'The 9-digit Company ID or My ID; when the device is on another subnet or a VPN, add its IPv4 address after @ (e.g. \"123 456 789 @ 192.168.2.20\").' },
      },
      required: ['code'],
      additionalProperties: false,
    },
    category: 'device',
    needs: { gate: 'setup', personal: connectText },
    hideArgs: ['code'], // a join code (AJ1-…) is a one-time secret: never in the journal
    describe: (args) => ({ summary: `Ask to join the company of code ${shownCode(args.code)}`, resource: shownCode(args.code), reversible: true, external: true }),
    async run(args) {
      const out = await link.remote.connect({ code: args.code, agent: true });
      const as = out.kind === 'personal' ? `one of ${out.person || 'that person'}'s devices` : 'a device of a person of that company';
      return json({
        status: out.status, device: out.name, kind: out.kind, ...(out.company ? { company: out.company } : {}), ...(out.person ? { person: out.person } : {}),
        next: `This device would join ${out.company || 'that company'} as ${as}. The person here says yes in Settings › Devices (or cancels); then ${out.name} and this device show the same code and a person there accepts.`,
      });
    },
  });
}
