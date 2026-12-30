// The devices.connect tool for agents – "enter a code" (identity-sync §3.4, P5 30.11.2026: it stays for agents): the same
// request as the window's "Connect to an existing company" (remote.connect) with a Company ID or My ID. A Company ID makes this device
// a device of a person of that company, a My ID one of that person's devices – either way it holds the company's key and
// joins its sync. A Company ID join names whom it joins as: `name`, else the profile name here, as the window sends it.
// This device then shows four digits, and a person there, or an agent of theirs in Trust AI mode (devices.decide), types them
// and accepts; with the text of the QR code there is nothing to type. A device there with an older version asks for eight
// digits, or shows four of its own, and the person here types those (remote.checkCode): no agent does or sees that.
// In Trust AI mode this company's own agent asks as the window does (CEO 21.12.2026, 2.1.82).
// Anyone else's request (a linked PC's agent, a guest) stops at 'confirm' until the person here says yes in the
// window (remote.confirm). Its security need: setup, and in Secure mode the person's own step (connectText).
// A join code (AJ1-…, devices.invite on a device of the company, 2.1.87) works here too, through the same request; its
// secret part shows in no summary and never in the journal.
// Owns: devices.connect and DeviceLink (what the device tools read and decide of pairing). Never: accepts for the other side, or returns keys.

import type { RemoteService } from '../remote/service.ts';
import { isInvite } from '../../shared/company/index.ts';
import { modeOf } from '../security/policy.ts';
import { json, localAgentId, type ToolContext, type ToolDef } from '../tools/types.ts';
import { defineTool } from '../tools/builtin/util.ts';
import type { Meeting } from './rendezvous/service.ts';

/** Pairing for the device tools (devices/connect.ts passes them): devices.connect, .requests, .decide, .invite and .list. */
export interface DeviceLink {
  remote: Pick<RemoteService, 'ids' | 'connect' | 'state' | 'decide' | 'invite' | 'invites' | 'revokeInvite'>;
  meeting: Pick<Meeting, 'state'>;
}

/** A code as a summary may say it: a join code without its secret. */
const shownCode = (code: string) => (isInvite(code) ? `${code.trim().slice(0, 14)}…` : code);

/** devices.connect in Secure mode, in my own words: a device that joins a company holds its key and gets its data, so joining is the person's step. */
export function connectText(name: string): string {
  return `A device that joins a company holds the company's key and gets its chats, settings and secrets as its person may, so in Secure mode joining is ${name}'s own step: they enter the code under “Connect to an existing company” – on this device's start screen, or behind “+” in the profile menu. I tell ${name} which company and why.`;
}

/** The name the window proposes for my person (connect-rows.tsx profileName). */
function profileName(ctx: ToolContext): string {
  try { return ctx.services.settings.get().profile?.name?.trim() ?? ''; } catch { return ''; }
}

export function devicesConnect(link: DeviceLink): ToolDef {
  return defineTool<{ code: string; name?: string }>({
    name: 'devices.connect',
    description: "Asks to add this device to a company, by its 9-digit Company ID or a person's My ID. With a Company ID it becomes a device of a person of that company, with a My ID one of that person's devices; either way it holds the company's key and joins its sync. This device then shows four digits; a person there, or their agent in Trust AI mode with devices.decide, types them and accepts. With the text of the QR code there are no digits, only the Accept; a join code needs neither. Nobody is needed here, unless the other device runs an older Autark and shows a code of its own: the person here types that one.",
    inputSchema: {
      type: 'object',
      properties: {
        code: { type: 'string', minLength: 9, maxLength: 200, description: 'The text of the company\'s QR code (https://openautark.com/pair/#id2.…, best: nothing to type; an older version\'s has nine digits at its end), the 9-digit Company ID or My ID, or a join code (AJ1-…). Only for an older version on another subnet or a VPN: its IPv4 address after @ (e.g. \"123 456 789 @ 192.168.2.20\"). Where a person finds them: My ID in the profile menu, the Company ID in Settings › Team › Add a person; before 0.3.77 both in Settings › Devices.' },
        name: { type: 'string', maxLength: 80, description: 'A Company ID: whom this device joins as – one of that company\'s people, or a new person\'s name. Default: the profile name here.' },
      },
      required: ['code'],
      additionalProperties: false,
    },
    category: 'device',
    needs: { gate: 'setup', personal: connectText },
    hideArgs: ['code'], // a join code (AJ1-…) is a one-time secret: never in the journal
    describe: (args) => ({ summary: `Ask to join the company of code ${shownCode(args.code)}`, resource: shownCode(args.code), reversible: true, external: true }),
    async run(args, ctx) {
      // the window's request: this company's own agent in Trust AI mode; anyone else's waits for the person's yes
      const own = localAgentId(ctx) !== undefined && modeOf(ctx.services.security) === 'trust';
      const name = args.name?.trim() || profileName(ctx);
      const out = await link.remote.connect({ code: args.code, ...(name ? { name } : {}), ...(own ? {} : { agent: true }) });
      const company = out.company || 'that company';
      const as = out.kind === 'personal' ? `one of ${out.person || 'that person'}'s devices` : out.myName ? `a device of ${out.myName}` : 'a device of a person of that company';
      const accepts = `a person of ${company} in Settings › Devices, or their agent in Trust AI mode with devices.decide`;
      const next = out.status === 'confirm'
        ? `This device would join ${company} as ${as}. The person here says yes under “Connect to an existing company” on this device's start screen (or cancels); then ${out.qr ? 'a person there – or their agent in Trust AI mode, with devices.decide – accepts, with nothing to type' : 'this device shows a code, and a person there – or their agent in Trust AI mode, with devices.decide – accepts by typing it'}. On a device that is set up already the person enters the code themselves: “+” in the profile menu, “Connect to an existing company”.`
        : out.check && !out.code
          ? "The other device runs an older Autark and shows a 4-digit code. The person here reads it there and types it in this device's own window; then someone accepts there. I cannot see or type it. If nobody is at this device, I ask for the link of the QR code or a join code and call devices.connect with it: that takes this request's place."
        : out.status === 'waiting' && out.invite
          ? 'This device joins with the join code: nobody types or accepts anything. devices.requests shows how it stands.'
        : out.status === 'waiting' && (out.qr || out.right)
          ? `${out.right ? 'The digits were typed there and are right' : `This device asks to join ${company} as ${as}, with its QR code`}. Now only the Accept is missing: ${accepts}. devices.requests shows how it stands.`
        : out.status === 'waiting'
          ? `This device asks to join ${company} as ${as}. Whoever accepts there types the code ${out.code}: ${accepts}.${out.older ? ` An older Autark there asks for eight digits: ${out.older}.` : ''}${out.check ? ' If the other device shows a 4-digit code instead (an older Autark), the person here types it in this device\'s own window.' : ''} devices.requests shows how it stands.`
          : out.reason || `The request is ${out.status}.`;
      return json({
        status: out.status, ...(out.name ? { device: out.name } : {}), kind: out.kind, ...(out.company ? { company: out.company } : {}), ...(out.person ? { person: out.person } : {}),
        ...(out.myName ? { joinsAs: out.myName } : {}), ...(out.status === 'waiting' && out.code ? { code: out.code } : {}), next,
      });
    },
  });
}
