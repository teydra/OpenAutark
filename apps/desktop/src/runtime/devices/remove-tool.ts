// The devices.remove tool (23.12.2026): an agent takes a device out of the company, as every person of it can in Settings ›
// Devices – a PC, phone or browser, whoever it belongs to. It names the device by its number (`n` in devices.list); `device`
// is taken, it says on which PC a tool runs. In Secure mode the person is asked first, like for every setup step (gate 'setup').
// Only this company's own agents (localAgentOnly): never a linked PC's agent or another company's.
// Owns: devices.remove. Never: removes the PC it runs on, or a device without a number here.

import type { Device } from '../../shared/model/devices.ts';
import { failure, json, localAgentId, type ToolDef } from '../tools/types.ts';
import { defineTool } from '../tools/builtin/util.ts';
import { ofCompany, removeDevice, type RemovalWays } from './remove.ts';

const UNVERIFIED = 'devices.remove requires a verified agent of this company.';
/** A device as my words name it. */
const named = (device: Device): string => `${device.name} (${device.n}${device.userName ? `, ${device.userName}'s` : ''})`;

export function devicesRemove(ways: RemovalWays): ToolDef {
  const find = (n: number): Device | undefined => ways.list().find((device) => ofCompany(device) && device.n === n && device.status !== 'revoked');
  return defineTool<{ n: number }>({
    name: 'devices.remove',
    description: "Removes a device from this company: a PC, phone or browser of any person here, by its number in devices.list. It leaves every device's list and its links end. When other people are in the company, it comes back only after Accept on a device of the company; in a company its person has alone, one tap from another company of theirs brings it back. With a phone goes the Linux inside its Autark app. The people of a company trust each other, so each of them may have any device removed; I remove the one the person named, and ask when two could be meant.",
    inputSchema: {
      type: 'object',
      properties: { n: { type: 'integer', minimum: 1, description: "The device's number (n in devices.list)." } },
      required: ['n'],
      additionalProperties: false,
    },
    category: 'device',
    needs: { gate: 'setup' },
    localAgentOnly: true,
    describe: (args) => {
      const device = find(args.n);
      return { summary: `Remove ${device ? named(device) : `device ${args.n}`} from the company`, resource: String(args.n), reversible: false, external: false };
    },
    async run(args, ctx) {
      if (!localAgentId(ctx)) return failure(UNVERIFIED);
      const device = find(args.n);
      if (!device) return failure(`No device of this company has the number ${args.n} now. devices.list shows them; one marked removed is out already.`);
      if (device.self) return failure(`${device.name} is the PC I run on, and an agent does not end its own PC. The person does it in Settings › Devices.`);
      const gone = await removeDevice(device, ways);
      return json({
        removed: gone.map(named),
        next: 'The devices that are online drop it now, the others when they connect next. When other people are in this company, it comes back only after Accept on a device of the company.',
      });
    },
  });
}
