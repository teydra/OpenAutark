// devices.remove_mine (23.12.2026): an agent of this PC removes one of the person's own devices from their My ID, by the rule of
// own-screen.ts: Trust AI mode, and the CEO's own PC. In Secure mode and on a member's PC the tool is not there. Every device
// of the person then shows which agent did it.
// A removal can take other devices along, those the removed one had let in. The agent hears them first and says for each
// whether it stays; nothing is removed before that, and a list that changed meanwhile is asked anew.
// Owns: the tool's words and that question. Never: the rule who may, the removal itself, a device's key or the number (it
// names devices by name or a short id).

import { createHash } from 'node:crypto';
import { WorkforceError } from '../../shared/errors.ts';
import type { MyDevice, MyIdFalls } from '../../shared/model/my-id.ts';
import { defineTool } from '../tools/builtin/util.ts';
import { failure, json, localAgentId, type ToolDef, type WorksWhen } from '../tools/types.ts';
import { agentRule, agentsMay } from './agents.ts';
import { requireOwnScreen } from './own-screen.ts';

const HERE: WorksWhen = Object.freeze({ here: agentsMay });

/** A device as an agent sees it: a short id that stays the same and is no key. */
export const shortId = (key: string): string => createHash('sha256').update(key).digest('hex').slice(0, 8);

type Row = Pick<MyDevice, 'key' | 'name' | 'kind'>;
const nameOf = ({ name, kind }: Row): string => name ?? (kind === 'pc' ? 'PC' : kind === 'phone' ? 'Phone' : 'Device');
const day = (at: number): string => new Date(at).toISOString().slice(0, 10);

const deviceRow = (device: MyDevice) => ({
  id: shortId(device.key), name: nameOf(device), ...(device.kind ? { kind: device.kind } : {}),
  ...(device.here ? { here: true } : {}), ...(device.online ? { online: true } : {}), ...(device.left !== undefined ? { left: day(device.left) } : {}),
});
const fallRow = (fall: MyIdFalls) => ({
  id: shortId(fall.key), name: nameOf(fall), ...(fall.kind ? { kind: fall.kind } : {}), ...(fall.by ? { letInBy: fall.by } : {}), ...(fall.seen !== undefined ? { since: day(fall.seen) } : {}),
});

/** The devices `word` names: by short id, else by name. More than one means nobody knows which. */
function named<T extends Row>(devices: readonly T[], word: string): T[] {
  const wanted = word.trim().toLowerCase();
  const byId = devices.filter(({ key }) => shortId(key) === wanted);
  return byId.length ? byId : devices.filter((device) => nameOf(device).toLowerCase() === wanted);
}

export function removeMine(): ToolDef {
  return defineTool<{ device?: string; also?: string[]; keep?: string[] }>({
    name: 'devices.remove_mine',
    description: 'Removes one of the person\'s own devices from their My ID, for a lost, sold or unknown one. It then opens none of their companies through My ID any more, and every device of theirs shows that I did it. Without device it lists them. A device that let others in takes them along: the first call names those and removes nothing, the second one says for each whether it goes (also) or stays (keep). This device itself is not removed here.',
    inputSchema: {
      type: 'object',
      properties: {
        device: { type: 'string', maxLength: 80, description: 'Its name or id from the list.' },
        also: { type: 'array', maxItems: 512, items: { type: 'string', maxLength: 80 }, description: 'Of the devices that would go as well: those that go.' },
        keep: { type: 'array', maxItems: 512, items: { type: 'string', maxLength: 80 }, description: 'And those that are the person\'s and stay.' },
      },
      additionalProperties: false,
    },
    category: 'device',
    localAgentOnly: true,
    worksWhen: HERE,
    needs: { gate: 'setup', personal: (name) => `Removing one of ${name}'s own devices reaches all their companies, so in Secure mode it is ${name}'s own step, in the menu under My ID.` },
    describe: ({ device }) => ({ summary: device ? `Remove ${device} from the person's own devices` : 'List the person\'s own devices', resource: device ?? 'My ID', reversible: !device, external: false }),
    async run({ device, also = [], keep = [] }, ctx) {
      const { myId } = ctx.services;
      const agentId = localAgentId(ctx);
      if (!myId || !agentId) return failure('My ID is not available here.');
      const press = requireOwnScreen({ kind: 'agent', agentId, runId: ctx.runId ?? '' }, agentRule(ctx.services));
      const { is, devices } = await myId.get();
      if (is !== 'in') return failure('This device is in no My ID right now, so there is nothing to remove. The person sees why in the menu under My ID.');
      const list = devices.map(deviceRow);
      if (!device) return json({ devices: list });
      const found = named(devices, device);
      if (found.length !== 1) return json({ ok: false, note: found.length ? 'More than one device has this name: say which by its id.' : 'No device of the person has this name or id.', devices: list });
      const [target] = found as [MyDevice];
      if (target.here) return failure('This is the device I run on. The person removes it on another one of theirs.');
      const falls = myId.falls(target.key);
      const goes = also.map((word) => named(falls, word));
      const stays = keep.map((word) => named(falls, word));
      const clear = [...goes, ...stays].every((rows) => rows.length === 1);
      const said = [...goes, ...stays].flatMap((rows) => rows.map(({ key }) => key));
      const ask = (note: string, rows: MyIdFalls[]) => json({ ok: false, note, alsoGoes: rows.map(fallRow) });
      if (!clear || said.length !== falls.length || new Set(said).size !== falls.length) {
        return ask(`Nothing is removed yet. ${nameOf(target)} had let these devices in, directly or through another one, so they go with it unless they stay. Call again with every one of them, by id, in also or keep.`, falls);
      }
      const mine = stays.flatMap((rows) => rows.map(({ key }) => key));
      const done = await myId.remove({ key: target.key, asked: falls.map(({ key }) => key), mine }, press);
      if ('no' in done && done.no === 'full') throw new WorkforceError('conflict', 'Nothing was removed: this device has reached the number of removals one My ID allows. Remove it on another device of the person, or the person starts a new My ID.');
      if ('no' in done) return ask('Nothing is removed yet: the list has just changed. These would go as well now.', myId.falls(target.key));
      return json({ ok: true, removed: [nameOf(target), ...goes.flat().map(nameOf)], note: 'A device that is off now hears it when it comes online.' });
    },
  });
}
