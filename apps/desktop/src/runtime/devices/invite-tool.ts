// The devices.invite tool (2.1.87, 21.12.2026): a join code for a device with nobody at it – a cloud PC (Claude Code
// cloud, Codex Cloud) or a server – made on this device and answered by it alone (remote/invites.ts). The code works
// once, for 30 minutes; the device that uses it joins without anyone accepting. Role 'worker' (the default, a CEO's
// device only): a person of its own named after the code, a member – the CEO's agents run their work there, and it gets
// no secrets and no CEO chats. Role 'own': one more device of my person (a CEO's gets the secrets too). `revoke` takes
// one code or all back. The code is in this answer once; it is in no list, describe or log.
// Its security need: setup, and in Secure mode the person's own step (inviteText) – like devices.connect, a join code is
// an Accept given ahead, so the permission model stays as it is.
// Owns: devices.invite. Never: shows a code again, or makes one on a device that does not accept requests.

import { json, type ToolDef } from '../tools/types.ts';
import { defineTool } from '../tools/builtin/util.ts';
import type { DeviceLink } from './connect-tool.ts';

/** How a cloud PC installs the runtime and joins with the code (install-runtime.sh, scripts/runtime-tarball.mjs). */
export const INSTALL_URL = 'https://github.com/teydra/OpenAutark/releases/latest/download/install-runtime.sh';
export const joinCommand = (code: string) => `curl -fsSL ${INSTALL_URL} -o install-runtime.sh && AUTARK_JOIN=${code} AUTARK_START=1 sh install-runtime.sh`;

/** devices.invite in Secure mode, in my own words: a join code lets a device in without anyone accepting it. */
export function inviteText(name: string): string {
  return `A join code lets a device into the company without anyone accepting it, so in Secure mode making one is ${name}'s own step: Settings › Devices › Join code. I tell ${name} which device it is for and why.`;
}

interface InviteArgs { name?: string; role?: 'worker' | 'own'; revoke?: string }

const ROLE: Record<'worker' | 'own', string> = {
  worker: 'It joins as a person of its own (a member), named after the code: CEO agents run their work there, and it gets no secrets and no CEO chats.',
  own: "It joins as one more device of this device's person, with what that person's devices get.",
};

export function devicesInvite(link: DeviceLink): ToolDef {
  return defineTool<InviteArgs>({
    name: 'devices.invite',
    description: 'Makes a join code for a PC with nobody at it, such as a cloud VM: the PC that starts the runtime with it joins this company without anyone accepting. The code works once, for 30 minutes, and only this device answers it. revoke takes a code back by its id, or all.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', maxLength: 60, description: 'What the PC is called here, e.g. "Cloud PC 2"; with role worker also its person\'s name. Default "Cloud PC".' },
        role: { type: 'string', enum: ['worker', 'own'], description: "worker (default): a person of its own, a member, without secrets. own: one more device of this device's person." },
        revoke: { type: 'string', maxLength: 40, description: 'The id of a join code (ai_…) to take back, or "all". Makes no code.' },
      },
      additionalProperties: false,
    },
    category: 'device',
    needs: { gate: 'setup', personal: inviteText },
    describe: (args) => args.revoke !== undefined
      ? { summary: args.revoke === 'all' ? 'Revoke all open join codes' : `Revoke join code ${args.revoke}`, resource: args.revoke, reversible: true, external: false }
      : { summary: `Make a join code for ${args.name?.trim() || 'a cloud PC'} (${args.role ?? 'worker'})`, reversible: true, external: false },
    async run(args) {
      if (args.revoke !== undefined) {
        const revoked = link.remote.revokeInvite(args.revoke);
        return json({ revoked, invites: link.remote.invites() });
      }
      const { code, invite } = await link.remote.invite({ ...(args.name !== undefined ? { name: args.name } : {}), ...(args.role ? { role: args.role } : {}) });
      return json({
        code, id: invite.id, name: invite.name, role: invite.role, expiresAt: new Date(invite.expiresAt).toISOString(),
        command: joinCommand(code),
        next: `On the cloud PC (Linux x64, Node.js 22.16 or newer) run command; with the runtime there already: autark-runtime --join <code> (or AUTARK_JOIN). ${ROLE[invite.role]} This device must stay on and reach the meeting server until then. The code shows only now; revoke ${invite.id} takes it back.`,
      });
    },
  });
}
