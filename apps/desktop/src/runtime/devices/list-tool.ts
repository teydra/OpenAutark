// The devices.list tool for agents: this PC and the linked PCs and phones their computer, browser and phone tools can run
// on – each by its number (`n`, as the legend and the tools' `device` take it; an ADB phone by its serial), name, online
// state, capabilities, connection quality (`link`, link-quality.ts), load (load.ts), security mode, the person it belongs
// to, `agentsOff` when agents may not work there, and its agents (`agents` run there now, `homeFor` are at home there).
// Plus the agent's home device, the company's ID, the meeting server's state and the join codes made here
// (devices.invite: id, status, expiry – never the code). 29.12.2026: no My ID. remote.ids().myId is a code of this one
// company, another in each, and the person's real number is said by no tool (person/join-tool.ts): they read it in the menu.
// Before it answers, every linked PC gets one ping at once (dialed first when it has no live link; the ping waits at most
// PROBE_MS), so `online` means it answered just now. A PC below the version floor is not pinged and says `outdated`.
// One that is on hold here (company/held-view.ts) is not pinged either and says `onHold`: only a person lets it go.
// 2.1.107: this PC's cloud machine stands apart under `cloud` – it is no device and takes only whole jobs (cloud.run).
// 2.1.173: under `others` every further device number a message can name (browsers, removed devices): no tool works there.
// Owns: devices.list. Never: stores anything.

import type { Device, DeviceCaps, LinkQuality } from '../../shared/model/devices.ts';
import { CLOUD_TEXT, planOffText, whyText } from '../../shared/text/cloud-text.ts';
import '../contracts/cloud.ts';
import { json, type ToolContext, type ToolDef } from '../tools/types.ts';
import { defineTool } from '../tools/builtin/util.ts';
import type { DeviceLink } from './connect-tool.ts';
import { PROBE_MS } from './mesh.ts';
import { forwardedHome } from '../tools/placement.ts';
import { deviceLoad, loadIn, type DeviceLoad } from './load.ts';
import { linkedPhones } from '../phone/linked.ts';
import { linkQuality, pingLink } from './link-quality.ts';
import { outdatedText } from './floor.ts';
import { agentPlaces, type AgentPlace } from './agent-homes.ts';
import { wakeSafeCaps } from './wake.ts';

/** A connection as the list says it: round trip, slow, a PC's clock offset (its clock minus mine) – the time of the sample left out. */
function linkOf(link: LinkQuality | undefined): { link?: Omit<LinkQuality, 'at'> } {
  if (!link) return {};
  const { at: _at, ...rest } = link;
  return { link: rest };
}

/** What a PC can do as the list says it: its app phones are listed apart by number, its wake key is no fact for the AI. */
function shownCaps(caps: DeviceCaps): Omit<DeviceCaps, 'appPhones' | 'wakeKey' | 'onPhone' | 'switchPhones' | 'restWakes' | 'hears'> & { wakeable?: true } {
  const { appPhones: _phones, onPhone: _inside, switchPhones: _own, restWakes: _rests, hears: _hears, ...rest } = wakeSafeCaps(caps); // main 63d926cd: no wake helper key, only that it can be woken
  return rest;
}

/** 22.12.2026: a PC inside a phone's Autark app names that phone, so nobody takes the two entries for two devices or asks this one for a screen. */
export function insideOf(onPhone: string | undefined, devices: ReadonlyArray<{ id: string; n?: number; name: string }>): { insidePhone?: { n?: number; name?: string; note: string } } {
  if (!onPhone) return {};
  const phone = devices.find((device) => device.id === onPhone);
  return { insidePhone: { ...(phone?.n !== undefined ? { n: phone.n } : {}), ...(phone ? { name: phone.name } : {}), note: 'A Linux inside that phone\'s Autark app: shell, files and git; no screen, no browser. phone.* takes the phone itself.' } };
}

/** A device that is on hold here, in words an agent can pass on. */
function onHold(device: Pick<Device, 'held'> | undefined): { onHold?: string } {
  if (!device?.held) return {};
  const { of, pair } = device.held;
  const why = !pair ? `It came in after ${of ?? 'another device'} was removed.` : `${pair.by ?? 'Another device'} removed it${pair.other ? `, and ${pair.other} removed ${pair.by}` : ', and that is in doubt'}.`;
  return { onHold: `${why} Nothing runs there and nothing is sent to it until a person presses Keep in Settings › Devices.` };
}

/** The meeting server in one word ('error' retries, so it is still connecting) and why while it is not up. */
function meetingOf(link: DeviceLink): { meetingServer: 'connected' | 'connecting' | 'off'; meetingServerError?: string } {
  const state = link.meeting.state();
  if (state.status === 'connected' || state.status === 'off') return { meetingServer: state.status };
  return { meetingServer: 'connecting', ...(state.error ? { meetingServerError: state.error } : {}) };
}

/** The join codes made here (devices.invite) – open, used, expired or revoked in the last day; never the code itself. */
function invitesOf(link: DeviceLink): { invites?: Array<Record<string, unknown>> } {
  const list = (() => { try { return link.remote.invites(); } catch { return []; } })();
  if (!list.length) return {};
  const at = (time: number | undefined) => (time ? new Date(time).toISOString() : undefined);
  return {
    invites: list.map((invite) => ({
      id: invite.id, name: invite.name, role: invite.role, status: invite.status, expiresAt: at(invite.expiresAt),
      ...(invite.usedAt ? { usedAt: at(invite.usedAt) } : {}), ...(invite.revokedAt ? { revokedAt: at(invite.revokedAt) } : {}), ...(invite.wrongTries ? { wrongTries: invite.wrongTries } : {}),
    })),
  };
}

const DESCRIPTION ='Lists this PC, the linked PCs and the linked phones, each with its number and state. Each line also says what the device can do, its load, security mode, link and the agents running there. A tool that takes device works on the device with that number; without it, on the PC I work on.';
/** Said only where devices.connect is registered. */
const LINK_HINT = ' The Company ID and the meeting server stand there too. A person reads their My ID in the profile menu; no tool says it.';

/** 2.1.173: every other number a message or a receipt can name – browsers, removed devices, a device no longer linked – apart, because no tool works there. */
function otherNumbers(services: ToolContext['services'], shown: ReadonlySet<number>): Record<string, unknown> {
  const others = (services.numbers?.devices({ withRemoved: true }) ?? []).filter((device) => !shown.has(device.n))
    .map((device) => ({ n: device.n, name: device.name, kind: device.kind, user: device.user, ...(device.removedAt !== undefined ? { removed: true } : {}) }));
  return others.length ? { others, othersNote: 'People wrote or read on these; no tool works there.' } : {};
}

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
      await Promise.all(linked().filter((device) => !device.self && device.id !== self.id && !device.outdated && !device.held).map((device) =>
        pingLink(service, device.id, { signal: ctx.signal, timeoutMs: PROBE_MS }).then((answer) => { answered.set(device.id, loadIn(answer)); }, () => undefined)));
      const rules = (() => { try { return ctx.services.security?.current(); } catch { return undefined; } })();
      const own = (() => { try { return deviceLoad(ctx.services.dispatcher.activity().length, rules); } catch { return undefined; } })();
      const companyId = link?.remote.ids().companyId;
      const pcs = linked(); // after the pings: status and last-seen as they are now
      // B-080: the home my calls really go to without device (tools/placement.ts) – none when they run here
      const home = ctx.agent.deviceId && ctx.agent.deviceId !== self.id ? forwardedHome(ctx.services, ctx.agent.deviceId) : undefined;
      const phoneNumbers = (ref: string) => {
        const device = ctx.services.numbers?.deviceByRef(ref);
        return device ? { n: device.n, user: device.user } : {};
      };
      const flagged = new Set(service.list().filter((device) => device.commOnly).map((device) => device.id)); // P9: agents off there
      const places = agentPlaces(ctx.services); // P9: where each agent runs (its lease) and is at home
      const named = (pick: (place: AgentPlace) => boolean) => places.filter(pick).map((place) => place.label);
      const phones = linkedPhones(ctx.services).map((phone) => ({
        ...(phone.via === 'app' ? phoneNumbers(phone.id) : { serial: phone.id }), name: phone.name, via: phone.via === 'app' ? 'Autark app' : 'ADB',
        ...(flagged.has(phone.id) ? { agentsOff: true } : {}), ...onHold(service.list().find((device) => device.id === phone.id)),
        ...(phone.pc ? { pc: phone.pc } : { pc: self.name }),
        ...(phone.use ? { phoneUse: phone.use === 'away' ? 'not connected right now' : phone.use } : {}),
        ...linkOf(linkQuality(phone.id)),
      }));
      // 2.1.107: no device and no number – listed apart, so that no tool's `device` is pointed at it
      const cloud = ctx.services.cloud;
      const machines = (cloud?.jobs.line.views(cloud.jobs.open()) ?? []).map((machine) => ({ name: machine.name, state: machine.state, ...(machine.why ? { why: whyText(machine) } : machine.off === undefined ? {} : { why: planOffText() }), ...(machine.jobs.length ? { jobs: machine.jobs.map((job) => job.name) } : {}) }));
      return json({
        youAreOn: self.name, ...(self.n !== undefined ? { thisDevice: self.n } : {}),
        ...(link ? { ...(companyId ? { companyId } : {}), ...meetingOf(link), ...invitesOf(link) } : {}),
        ...(home ? { homeDevice: home.name, note: `Without device, my device tools run on ${home.name}.` } : {}),
        devices: pcs.map((device) => {
          const thisPc = device.self || device.id === self.id;
          const online = thisPc || answered.has(device.id);
          const { security: pinged, ...load } = (thisPc ? own : answered.get(device.id)) ?? ({} as Partial<DeviceLoad>);
          const security = thisPc ? pinged : device.security?.mode ?? pinged; // 2.1.83: the devices list says each PC's mode, the same on every device
          const agents = named((place) => place.runsOn === device.id);
          const homeFor = named((place) => place.homes.includes(device.id));
          return {
            n: device.n, name: device.name, ...(thisPc ? { thisPc: true } : {}), ...(device.commOnly ? { agentsOff: true } : {}), online, ...(online ? {} : { status: device.status === 'online' ? 'offline' : device.status }), caps: shownCaps(device.caps), ...onHold(device),
            ...insideOf(device.caps.onPhone, service.list()),
            ...(agents.length ? { agents } : {}), ...(homeFor.length ? { homeFor } : {}),
            ...('runs' in load ? { load } : {}), ...(security ? { security } : {}),
            ...(device.user !== undefined ? { user: device.user } : {}),
            ...(device.outdated ? { outdated: outdatedText(device.name, device.outdated.version) } : {}), // identity-sync P2 (floor.ts)
            ...(thisPc || !online ? {} : linkOf(linkQuality(device.id))),
            ...(!thisPc && device.lastSeenAt ? { lastSeen: new Date(device.lastSeenAt).toISOString() } : {}),
          };
        }),
        ...(machines.length ? { cloud: machines, cloudNote: CLOUD_TEXT.noDevice } : {}),
        ...(phones.length ? { phones, phoneNote: `phone.* works on these phones: device takes one by its number or ADB serial, also one on a PC other than ${self.name}; without it, the Autark app phone.` } : {}),
        ...otherNumbers(ctx.services, new Set([...pcs, ...phones].flatMap((entry) => ('n' in entry && entry.n !== undefined ? [entry.n] : [])))),
      });
    },
  });
}
