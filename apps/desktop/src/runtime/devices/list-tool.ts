// The devices.list tool for agents: this PC and the linked PCs their computer, browser and phone
// tools can run on – name, id, online state, capabilities (adbPhones as that PC announced them)
// and, for an employee's PC, the person it belongs to – plus the agent's home device and, where
// connecting is wired, the company's ID and my own ID (Eine-ID 22.11.2026) and the meeting server's state. KI-Runde 17.11.2026 (an agent read the list
// without phones as "no phone"): the linked phones too (phone/linked.ts) – each with the PC it hangs off, an app phone
// attached here with its phone use; phone.* works on them.
// B-080 (live 06./08.11.2026: "online" a minute before every call failed, "connecting" while calls worked): before it
// answers, every linked PC gets one ping, all at once, so `online` means that PC answered just now. A PC without a live
// link is dialed first, as any call does: directly (about 10 s at most), then through the meeting server (about 10 s
// more). The ping itself waits at most the mesh's own probe time (PROBE_MS, 5 s) – a link that still looks open but
// is dead counts as offline then, instead of holding the answer until the keepalive cuts it.
// Chat sweep 16.11.2026 (owner 06.11.: put the work on the idle notebook): each online PC of mine says its load – free
// memory and turns at work, this PC's own and the one its ping answered (load.ts) – so an idle one shows.
// Umzug 21.11.2026 (PCSEC): each PC keeps its own security; per PC its mode (`security`) and `otherPcs` (what calls from
// agents on its other PCs get there) – this PC's from its settings, an online PC's from its ping (none from older PCs).
// Fest round 22.11.2026 (G): each PC and phone with how good its connection is now (`link`: round trip, `slow`, a PC's
// clock offset – devices/link-quality.ts); the pings above are timed for it (pingLink). identity-sync P2 (30.11.2026): a PC
// below the version floor is not pinged and says so with its version (`outdated`, devices/floor.ts) – it links only for its update.
// identity-sync P4 (30.11.2026): each device by its number (`n`, the one the legend and the tools' `device` take), never by its
// link id; an app phone by its number too, an ADB phone by its serial; an employee's PC with its user's number.
// identity-sync P9 (30.11.2026): a device set to communication only says so (`commOnly` – no tools, no agents there), and
// each PC names its agents as the legend does ("2 Lukas"): `agents` run there now (it holds their lease – the device an
// agent's row names, agent-homes.ts), `homeFor` are at home there (one of those PCs goes on with an agent while the one it
// runs on is off); `oneHome` names the agents at home on one PC only while the company has more than one.
// Owns: devices.list. Never: stores anything.

import type { DeviceCaps, LinkQuality } from '../../shared/model/devices.ts';
import { json, type ToolDef } from '../tools/types.ts';
import { defineTool } from '../tools/builtin/util.ts';
import type { DeviceLink } from './connect-tool.ts';
import { PROBE_MS } from './mesh.ts';
import { forwardedHome } from '../tools/placement.ts';
import { deviceLoad, loadIn, type DeviceLoad } from './load.ts';
import { linkedPhones } from '../phone/linked.ts';
import { linkQuality, pingLink } from './link-quality.ts';
import { outdatedText } from './floor.ts';
import { agentPlaces, type AgentPlace } from './agent-homes.ts';
import { isCeoPc } from './sync/home.ts';
import { wakeSafeCaps } from './wake.ts';

/** A connection as the list says it: round trip, slow, a PC's clock offset (its clock minus mine) – the time of the sample left out. */
function linkOf(link: LinkQuality | undefined): { link?: Omit<LinkQuality, 'at'> } {
  if (!link) return {};
  const { at: _at, ...rest } = link;
  return { link: rest };
}

/** What a PC can do as the list says it: its app phones are listed apart by number, its wake key is no fact for the AI. */
function shownCaps(caps: DeviceCaps): Omit<DeviceCaps, 'appPhones' | 'wakeKey'> & { wakeable?: true } {
  const { appPhones: _phones, ...rest } = wakeSafeCaps(caps); // main 63d926cd: no wake helper key, only that it can be woken
  return rest;
}

/** The meeting server in one word ('error' retries, so it is still connecting) and why while it is not up. */
function meetingOf(link: DeviceLink): { meetingServer: 'connected' | 'connecting' | 'off'; meetingServerError?: string } {
  const state = link.meeting.state();
  if (state.status === 'connected' || state.status === 'off') return { meetingServer: state.status };
  return { meetingServer: 'connecting', ...(state.error ? { meetingServerError: state.error } : {}) };
}

const DESCRIPTION = "Lists this PC and the linked PCs: state, capabilities, load (free memory, agent turns at work), security (each PC's own mode, otherPcs), link (round trip, slow, clock offset), agents running there, homeFor (at home there), commOnly (no tools or agents); the linked phones. Tools with device: <number> run on any of the PCs; without it on my home device, else this PC.";
/** Said only where devices.connect is registered. */
const LINK_HINT = " The company's ID, my own ID and the meeting server come with it; a new PC types one of the two IDs to link (devices.connect).";

export function devicesList(link?: DeviceLink): ToolDef {
  return defineTool<Record<string, never>>({
    name: 'devices.list',
    description: link ? DESCRIPTION + LINK_HINT : DESCRIPTION,
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    category: 'read',
    needs: {},
    describe: () => ({ summary: 'List linked PCs', reversible: true, external: false }),
    async run(_args, ctx) {
      const service = ctx.services.devices;
      const self = service.self();
      // Browsers with the app are the person's screens, not places where tools run; phones are listed apart (phone.* works on them).
      const linked = () => service.list().filter((device) => device.kind === 'pc' && device.status !== 'revoked');
      const answered = new Map<string, DeviceLoad | undefined>(); // a PC that answered, with the load it sent
      await Promise.all(linked().filter((device) => !device.self && device.id !== self.id && !device.outdated).map((device) =>
        pingLink(service, device.id, { signal: ctx.signal, timeoutMs: PROBE_MS }).then((answer) => { answered.set(device.id, loadIn(answer)); }, () => undefined)));
      const rules = (() => { try { return ctx.services.security?.current(); } catch { return undefined; } })();
      const own = (() => { try { return deviceLoad(ctx.services.dispatcher.activity().length, rules); } catch { return undefined; } })();
      const pcs = linked(); // after the pings: status and last-seen as they are now
      // B-080: the home my calls really go to without device (tools/placement.ts) – none when they run here
      const home = ctx.agent.deviceId && ctx.agent.deviceId !== self.id ? forwardedHome(ctx.services, ctx.agent.deviceId) : undefined;
      const numberOf = (ref: string) => { try { return ctx.services.numbers?.deviceByRef(ref)?.n; } catch { return undefined; } };
      const flagged = new Set(service.list().filter((device) => device.commOnly).map((device) => device.id)); // P9: communication only
      const places = agentPlaces(ctx.services); // P9: where each agent runs (its lease) and is at home
      const named = (pick: (place: AgentPlace) => boolean) => places.filter(pick).map((place) => place.label);
      const phones = linkedPhones(ctx.services).map((phone) => ({
        ...(phone.via === 'app' ? { n: numberOf(phone.id) } : { serial: phone.id }), name: phone.name, via: phone.via === 'app' ? 'Autark app' : 'ADB',
        ...(flagged.has(phone.id) ? { commOnly: true } : {}),
        ...(phone.pc ? { pc: phone.pc } : { pc: self.name }),
        ...(phone.use ? { phoneUse: phone.use === 'away' ? 'not connected right now' : phone.use } : {}),
        ...linkOf(linkQuality(phone.id)),
      }));
      const ceoPc = (id: string) => { try { return isCeoPc(ctx.services.db, id); } catch { return false; } };
      const homesFree = pcs.filter((device) => !device.commOnly && (device.self || device.id === self.id || ceoPc(device.id))).length; // the PCs an agent can be at home on
      const oneHome = homesFree > 1 ? named((place) => place.homes.length === 1) : [];
      return json({
        youAreOn: self.name, ...(self.n !== undefined ? { thisDevice: self.n } : {}),
        ...(link ? { ...link.remote.ids(), ...meetingOf(link) } : {}),
        ...(home ? { homeDevice: home.name, note: `Without device, my device tools run on ${home.name}.` } : {}),
        devices: pcs.map((device) => {
          const thisPc = device.self || device.id === self.id;
          const online = thisPc || answered.has(device.id);
          const { security, otherPcs, ...load } = (thisPc ? own : answered.get(device.id)) ?? ({} as Partial<DeviceLoad>);
          const agents = named((place) => place.runsOn === device.id);
          const homeFor = named((place) => place.homes.includes(device.id));
          return {
            n: device.n, name: device.name, ...(thisPc ? { thisPc: true } : {}), ...(device.commOnly ? { commOnly: true } : {}), online, ...(online ? {} : { status: device.status === 'online' ? 'offline' : device.status }), caps: shownCaps(device.caps),
            ...(agents.length ? { agents } : {}), ...(homeFor.length ? { homeFor } : {}),
            ...('runs' in load ? { load } : {}), ...(security ? { security, ...(otherPcs ? { otherPcs } : {}) } : {}),
            ...(device.personId && device.user !== undefined ? { user: device.user } : {}), // an employee's PC: that person's number
            ...(device.outdated ? { outdated: outdatedText(device.name, device.outdated.version) } : {}), // identity-sync P2 (floor.ts)
            ...(thisPc || !online ? {} : linkOf(linkQuality(device.id))),
            ...(!thisPc && device.lastSeenAt ? { lastSeen: new Date(device.lastSeenAt).toISOString() } : {}),
          };
        }),
        ...(phones.length ? { phones, phoneNote: `phone.* works on these phones: without serial on the Autark app phone, another one with its serial; a phone on a PC other than ${self.name} with device: that PC.` } : {}),
        ...(oneHome.length ? { oneHome: `${oneHome.join(', ')} ${oneHome.length === 1 ? 'is' : 'are'} at home on one PC only: while it is off, ${oneHome.length === 1 ? 'it waits' : 'they wait'} – agents.update homes [] puts one at home on all of the person's PCs (or I ask the person).` } : {}),
      });
    },
  });
}
