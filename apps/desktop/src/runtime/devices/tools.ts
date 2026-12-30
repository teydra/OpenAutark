// Device tools for agents (computer.*, browser.*, phone.*, devices.list, files.send, folders.*; devices.connect, .requests, .decide, .invite, .remove where wired)
// and the peer handlers that let a linked PC run them here: 'tools.call' (a call whose `device` or the agent's home names
// another PC), 'files.put' (receive-file.ts), 'security.answer' (security/answer-relay.ts) and 'computer.preview'. A
// call from a linked PC goes through the registry's guest door (tools/registry.ts callAsGuest) – mode, arguments,
// idempotency and journal as for this PC's own agent, refused while agents are off here (comm-only.ts), after this PC's
// security gate – and ends with all agent work here, at the person's "Stop all" or when this device leaves the company
// (agents/work-stop.ts). computer.* tools show in the activity pill and end at the person's Stop. localCaps: what this PC offers.
// Owns: the device tool list and the executor side of a remote call. Never: executes a tool that is
// not marked remote, forwards a received call to a third PC, or sends values of this PC's secrets back.

import type { RuntimeServices } from '../contracts.ts';
import type { GuestCall, ToolDef, ToolOutput } from '../tools/types.ts';
import { DEVICE_ARG } from '../tools/types.ts';
import { callAsGuest } from '../tools/guest.ts'; // Einfach-Runde 2, point 24: the registry's one pipeline for a guest
import { nothingRan } from '../tools/call-ends.ts';
import { holdWork, stopWords } from '../agents/work-stop.ts';
import type { DeviceCaps } from '../../shared/model/devices.ts';
import { toErrorData, WorkforceError } from '../../shared/errors.ts';
import type { PeerHandler } from './rpc-peer.ts';
import type { ComputerService } from '../computer/service.ts';
import type { BrowserService } from '../browser/service.ts';
import type { PhoneDriver, PhoneWireless } from '../phone/driver.ts';
import type { PhoneFileStep } from '../phone/files.ts';
import type { MaintenancePhone, PhonesHere } from '../phone/drivers.ts';
import { computerTools } from '../computer/tools.ts';
import { computerInputTools } from '../computer/input-tools.ts';
import { pcMoonTool } from '../computer/moon-tool.ts';
import { browserTools } from '../browser/tools.ts';
import { phoneTools } from '../phone/tools.ts';
import { phoneInputTools } from '../phone/input-tools.ts';
import { detectChannel } from '../browser/channel.ts';
import { bindComputerActivity, type ComputerActivity } from '../computer/activity.ts';
import { fromOutside, handsMatter } from '../computer/outside.ts';
import { devicesConnect, type DeviceLink } from './connect-tool.ts';
import { devicesInvite } from './invite-tool.ts';
import { devicesDecide, devicesRequests } from './requests-tool.ts';
import { devicesList } from './list-tool.ts';
import { devicesRemove } from './remove-tool.ts';
import type { RemovalWays } from './remove.ts';
import { sendFile } from './send-file.ts';
import { folderTools } from './folders/tools.ts';
import { receivePiece } from './receive-file.ts';
import { ANSWER_METHOD, serveAnswer } from '../security/answer-relay.ts';
import type { LinkKind } from './mesh.ts';

export interface DeviceToolDeps {
  computer: ComputerService;
  browser: BrowserService;
  /** ADB and the Android app's phone use behind one driver (phone/drivers.ts mergedPhones; PhonesHere for the caps). */
  phone: PhoneDriver & PhoneWireless & Partial<PhonesHere> & MaintenancePhone & { fileStep?: PhoneFileStep };
  /** Connecting devices (remote/service.ts, the meeting server): devices.connect, .requests and .decide, and devices.list's Company ID, My ID and server state. */
  link?: DeviceLink;
  /** Taking a device out of the company: devices.remove. */
  removal?: RemovalWays;
}

export function deviceTools(deps: DeviceToolDeps): ToolDef[] {
  const computer = [...computerTools(deps.computer), ...computerInputTools(deps.computer), pcMoonTool(deps.computer)].map((tool) => watched(tool, deps.computer.activity));
  // B-080: browser.open where: 'chrome' works in the person's own Chrome through this PC's computer use.
  const link = deps.link ? [devicesConnect(deps.link), devicesRequests(deps.link), devicesDecide(deps.link), devicesInvite(deps.link)] : [];
  const removal = deps.removal ? [devicesRemove(deps.removal)] : [];
  return [...computer, ...browserTools(deps.browser, deps.computer), ...phoneTools(deps.phone), ...phoneInputTools(deps.phone), devicesList(deps.link), sendFile, ...folderTools, ...link, ...removal];
}

/** These only look; every other computer.* tool may press something. */
const LOOKS = new Set(['computer.screenshot', 'computer.windows', 'computer.ui_tree', 'computer.wait', 'computer.memory']);

/** A computer.* tool that shows up in the activity pill (with the linked PC a call came from: ctx.fromPc) and ends at the person's Stop.
 *  What a linked PC presses here is no press of this PC's person (computer/outside.ts). */
export function watched(tool: ToolDef, activity: ComputerActivity): ToolDef {
  return {
    ...tool,
    run: (args, ctx) => {
      let summary = tool.name;
      try { summary = ctx.services.secrets.redact(tool.describe?.(args, ctx).summary || tool.name); } catch { /* the name says enough */ }
      return activity.run(
        { agent: ctx.agent.name, agentId: ctx.agent.id, fromDevice: ctx.fromPc, summary, signal: ctx.signal },
        (signal) => (ctx.fromPc === undefined || LOOKS.has(tool.name) || !handsMatter(ctx.services) ? tool.run(args, { ...ctx, signal }) : fromOutside(() => tool.run(args, { ...ctx, signal }))),
      );
    },
  };
}

/**
 * What this PC can do for agents (updateSelf), its phones among them: the ones attached here right now as the phone
 * driver last saw them (phone/drivers.ts PhonesHere – no adb call of its own), so every PC of mine knows which PC a
 * phone hangs off (phone/linked.ts). Both keys are always sent, so a list of an older run is replaced.
 * F25 (16.11.2026): `version` – the app version this PC runs, so my other PCs see it (Settings › Devices, their update check).
 */
export async function localCaps(deps: DeviceToolDeps & { version?: string }): Promise<DeviceCaps> {
  let browser = false;
  try { detectChannel(); browser = true; } catch { browser = false; }
  const phones = deps.phone.here?.() ?? { app: [], adb: [] };
  return {
    computerUse: deps.computer.canControl(), browser, os: deps.computer.platform,
    adbPhones: phones.adb.length ? phones.adb : undefined, appPhones: phones.app.length ? phones.app : undefined,
    ...(deps.version ? { version: deps.version } : {}),
  };
}

function parseCall(params: unknown): GuestCall {
  const p = (params ?? {}) as Record<string, unknown>;
  const str = (key: string, required: boolean): string | undefined => {
    const value = p[key];
    if (value === undefined || value === null) { if (required) throw new WorkforceError('bad_request', `${key} is required.`); return undefined; }
    if (typeof value !== 'string' || value.length > 200) throw new WorkforceError('bad_request', `${key} must be a short string.`);
    return value;
  };
  const raw = p.args === undefined ? {} : p.args;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new WorkforceError('bad_request', 'args must be an object.');
  // The caller's registry already picked this PC: a forwarded call never travels on to another one.
  const args = { ...(raw as Record<string, unknown>) };
  delete args[DEVICE_ARG];
  return {
    name: str('name', true)!, args, agentId: str('agentId', true)!, agentName: str('agentName', false)?.slice(0, 60), runId: str('runId', true)!,
    callId: str('callId', false), conversationId: str('conversationId', false), taskId: str('taskId', false), mode: str('mode', false),
  };
}

/** Runs a linked PC's call here ('tools.call') through the registry's guest door (tools/guest.ts): like a call of this
 *  PC's own agent – mode, arguments, idempotency, journal –, only with agents on here and after this PC's gate for that agent;
 *  values of this PC's secrets never go back in the output. One that the end of all agent work here cut says so: its agent
 *  sees only that it ended early, and the stop was made on another PC than its own. */
export async function runRemoteTool(services: RuntimeServices, params: unknown, fromDeviceId: string, signal: AbortSignal): Promise<ToolOutput> {
  const call = parseCall(params);
  let from = 'a linked PC', here = 'that PC';
  try {
    from = services.devices.list().find((device) => device.id === fromDeviceId)?.name ?? from;
    here = services.devices.self().name || here;
  } catch { /* unnamed */ }
  const release = services.host.guestsKeepAwake ? services.host.keepAwake(`a call from ${from}`) : undefined;
  const work = holdWork(services, signal);
  const stopped = work.signal.aborted; // before this call: nothing of it can be cut, and a resend gets the result of the first one
  const cut = () => (work.signal.aborted && !stopped && !signal.aborted ? `On ${here}, ${stopWords(toErrorData(work.signal.reason).message)} while this ran, so it may have ended early.` : undefined);
  try {
    const output = await callAsGuest(services, call, { kind: 'pc', id: fromDeviceId, name: from }, work.signal);
    const why = cut();
    return why ? { ...output, content: [{ type: 'text', text: why }, ...output.content] } : output;
  } catch (error) {
    const why = nothingRan(error) ? undefined : cut();
    throw why ? new WorkforceError('cancelled', why) : error;
  } finally { work.end(); release?.(); }
}

/** Registers the device peer handlers on the mesh once at startup. */
export function registerDeviceHandlers(mesh: { register(method: string, handler: PeerHandler, kinds?: readonly LinkKind[]): void }, deps: { services: () => RuntimeServices; computer: ComputerService }): void {
  try { bindComputerActivity(deps.services(), deps.computer.activity); } catch { /* bound when ComputerService saw the services */ }
  mesh.register('tools.call', (params, fromDeviceId, signal) => runRemoteTool(deps.services(), params, fromDeviceId, signal));
  mesh.register('files.put', (params, fromDeviceId, signal) => receivePiece(deps.services(), params, fromDeviceId, signal));
  mesh.register(ANSWER_METHOD, (params, fromDeviceId) => serveAnswer(deps.services(), params, fromDeviceId), ['ceo']); // Umzug H2: an approval answered on another of my PCs
  mesh.register('computer.preview', async (params) => {
    const p = (params ?? {}) as { display?: unknown };
    const display = typeof p.display === 'number' && Number.isInteger(p.display) && p.display >= 0 && p.display <= 16 ? p.display : undefined;
    return deps.computer.preview({ display }); // never forwards again (no deviceId)
  });
}
