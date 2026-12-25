// The AI's tools for synced folders: folders.sync (set one up, add a device, give one another path), folders.list,
// folders.settle (decide a conflict) and folders.end. Devices by their number, as in devices.list; a phone takes part through
// the PC that holds it now.
// Owns: these tools and how they show a folder. Never: a rule of the sync (service.ts), or a right – every device judges the
// path on it itself when the service asks it.

import { WorkforceError } from '../../../shared/errors.ts';
import type { FolderView } from '../../../shared/model/folders.ts';
import type { RuntimeServices } from '../../contracts.ts';
import '../../contracts/phones.ts';
import { clip, defineTool } from '../../tools/builtin/util.ts';
import { resolveDevice } from '../../tools/placement.ts';
import { json, type ToolDef } from '../../tools/types.ts';
import { selfId } from '../sync/home.ts';
import { foldersOf, type Place } from './service.ts';

/** Conflicts and problems named per folder; the counts say how many there are. */
const NAMED = 20;
const FOLDER = { type: 'string', minLength: 1, maxLength: 64, description: "A synced folder's id (folders.list)." };
const DEVICE = { type: 'integer', minimum: 1, description: "A PC's or phone's number (devices.list)." };

interface Wanted { device: number; path: string }

/** The place a number and a path name: on a PC, or on a phone through the PC that holds it now. */
function placeOf(s: RuntimeServices, { device, path }: Wanted): Place {
  const me = selfId(s.db);
  const devices = s.devices.list();
  const phone = devices.find((one) => one.n === device && one.kind === 'phone' && one.status !== 'revoked');
  if (!phone) {
    const pc = resolveDevice(s, device);
    if ('error' in pc) throw new WorkforceError('bad_request', pc.error);
    return { device: pc.self || !pc.id ? me : pc.id, path };
  }
  const through = s.phones?.here?.().app.includes(phone.id) ? me
    : devices.find((one) => one.kind === 'pc' && one.id !== me && s.devices.online(one.id) && one.caps.appPhones?.includes(phone.id))?.id;
  if (!through) throw new WorkforceError('unavailable', `${phone.name} is not connected to a PC through the Autark app now.`);
  return { device: phone.id, path, through };
}

/** A folder as the AI reads it: devices by number, times as dates, only what is worth a word. */
function shownTo(s: RuntimeServices, view: FolderView) {
  const numbers = new Map(s.devices.list().map((one) => [one.id, one.n]));
  return {
    folder: view.id, name: view.name,
    devices: view.members.map(({ device, name, path, online, hold, reading, files, waiting, stuck, problems }) => ({
      device: numbers.get(device), name, path, files, ...(online ? {} : { online }), ...(hold ? { rests: hold } : {}), ...(reading !== undefined ? { reading } : {}), ...(waiting ? { waiting } : {}), ...(stuck ? { stuck } : {}), ...(problems ? { problems } : {}),
    })),
    ...(view.conflictCount ? {
      conflictCount: view.conflictCount,
      conflicts: view.conflicts.slice(0, NAMED).map(({ path, shown, versions }) => ({ path, shown, versions: versions.map(({ at, ...version }) => ({ ...version, changed: new Date(at).toISOString() })) })),
    } : {}),
    ...(view.problems.length ? { cannotTravel: view.problems.slice(0, NAMED) } : {}),
  };
}

const oneOf = async (s: RuntimeServices, id: string) => {
  const view = await foldersOf(s).one(id);
  return view && shownTo(s, view);
};

export const folderTools: ToolDef[] = [
  defineTool<{ name?: string; folder?: string; places: Wanted[] }>({
    name: 'folders.sync',
    description: "Keeps a folder the same on several devices – PCs and phones with the Autark app –, each at its own path: new, changed and deleted files follow everywhere (only a folder whose files are all gone at once fills up again). Folders that already hold files are joined, nothing in them is lost. A file changed on two devices while they were apart stays as it is on each and waits as a conflict (folders.list). With folder I add devices to a synced folder or give one another path. The devices must be online.",
    inputSchema: {
      type: 'object', additionalProperties: false, required: ['places'],
      properties: {
        name: { type: 'string', minLength: 1, maxLength: 200, description: 'What it is called; a new one needs it.' },
        folder: FOLDER,
        places: {
          type: 'array', minItems: 1, maxItems: 20, description: 'Each device with its path.',
          items: {
            type: 'object', additionalProperties: false, required: ['device', 'path'],
            properties: { device: DEVICE, path: { type: 'string', minLength: 1, maxLength: 1024, description: "A PC: the whole path. A phone: from its shared storage on, e.g. Documents/Notes. A missing folder is made." } },
          },
        },
      },
    },
    category: 'write_local',
    needs: {},
    describe: (args) => ({ summary: `Sync ${clip(args.name ?? 'a folder', 60)} on ${args.places.length} device${args.places.length === 1 ? '' : 's'}`, resource: args.places.map((place) => place.path).join(' · '), reversible: true, external: false }),
    async run(args, ctx) {
      const s = ctx.services;
      const id = await foldersOf(s).set({ folder: args.folder, name: args.name, places: args.places.map((place) => placeOf(s, place)), agentId: ctx.agent.id });
      return json(await oneOf(s, id));
    },
  }),
  defineTool<Record<string, never>>({
    name: 'folders.list',
    description: 'Shows the synced folders: the path and state on each device (rests: why it does not sync there now; reading: files it still has to read, 0 = it has not begun; waiting: files still to come; stuck: those of them that cannot come now and why), the files that wait for a decision with their versions, and what cannot travel and why.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    category: 'read',
    needs: {},
    describe: () => ({ summary: 'Show the synced folders', reversible: true, external: false }),
    async run(_args, ctx) {
      return json({ folders: (await foldersOf(ctx.services).list()).map((view) => shownTo(ctx.services, view)) });
    },
  }),
  defineTool<{ folder: string; path: string; shown: string; keep: string }>({
    name: 'folders.settle',
    description: "Decides one conflict of folders.list for all devices: one version stays, or both (the second gets a name with its device and date). The version not kept stays recoverable for a while. Where the versions do not tell which is right, the person decides.",
    inputSchema: {
      type: 'object', additionalProperties: false, required: ['folder', 'path', 'shown', 'keep'],
      properties: {
        folder: FOLDER,
        path: { type: 'string', minLength: 1, maxLength: 4096, description: "The file's path as folders.list shows it." },
        shown: { type: 'string', minLength: 1, maxLength: 200, description: "The conflict's shown: when a version changed since, nothing is decided and folders.list shows it anew." },
        keep: { type: 'string', minLength: 1, maxLength: 64, description: "A version's keep, or both." },
      },
    },
    category: 'write_local',
    needs: {},
    describe: (args) => ({ summary: `Decide the conflict on ${clip(args.path, 80)}`, resource: args.path, reversible: true, external: false }),
    async run(args, ctx) {
      await foldersOf(ctx.services).settle({ ...args, agentId: ctx.agent.id });
      return json({ ok: true, ...(await oneOf(ctx.services, args.folder)) });
    },
  }),
  defineTool<{ folder: string; onlyDevice?: number }>({
    name: 'folders.end',
    description: "Ends a synced folder, or with onlyDevice just that device's part in it. The files stay on every device.",
    inputSchema: {
      type: 'object', additionalProperties: false, required: ['folder'],
      properties: { folder: FOLDER, onlyDevice: DEVICE },
    },
    category: 'write_local',
    needs: {},
    describe: (args) => ({ summary: args.onlyDevice === undefined ? 'End a synced folder' : `End a synced folder on device ${args.onlyDevice}`, resource: args.folder, reversible: true, external: false }),
    async run(args, ctx) {
      const s = ctx.services;
      const device = args.onlyDevice === undefined ? undefined : s.devices.list().find((one) => one.n === args.onlyDevice)?.id;
      if (args.onlyDevice !== undefined && !device) throw new WorkforceError('not_found', `No device has the number ${args.onlyDevice}.`);
      await foldersOf(s).end(args.folder, device);
      return json({ ok: true, ...((await oneOf(s, args.folder)) ?? { ended: true }) });
    },
  }),
];
