// The devices.requests and devices.decide tools for agents (CEO 21.12.2026, 2.1.82: "generell soll die KI mit Trust
// AI-Modus doch jede solche Sache tun können"): the devices asking to join this company, as Settings › Devices shows them –
// waiting here or on another device of the company (`via`) – with this device's own request; and Accept or Decline of one,
// through the same remote.decide as the window's buttons. Accept takes the code the joining device shows – the agent gets
// it from the joining side (the person reads it there, or the agent that ran devices.connect there) – and hands it to the
// device that holds the request, which compares it and counts wrong ones (remote/requests.ts). Who joins is the joining side's
// pick (CEO 17.12.2026), so the answer is yes or no, sent with the row's own `as` (who joins changed meanwhile: refused); a
// phone that pairs again defaults to replacing older rows on the first attempt only; a phone or PC of this PC's own account is accepted
// for this company; the person adds their other companies on the device itself (runtime/remote/company-offers.ts).
// Deciding needs Trust AI mode – in Secure mode it is the person's own step (decideText) – on this PC and, for an Accept,
// on the PC that holds the request: the Accept says it is an agent's (`byAgent`), and a holder in Secure mode refuses it
// (remote/requests.ts decide). Only this company's own agents list or decide (localAgentOnly): never a linked PC's
// agent, another company's or a paired phone.
// Owns: devices.requests and devices.decide. Never: picks the person, shows keys, or compares a code itself.

import { WorkforceError } from '../../shared/errors.ts';
import { codeDigits, type RemoteIncoming, type RemoteOutgoing } from '../../shared/model/remote.ts';
import { modeOf, personName } from '../security/policy.ts';
import { failure, json, localAgentId, type ToolContext, type ToolDef } from '../tools/types.ts';
import { defineTool } from '../tools/builtin/util.ts';
import type { DeviceLink } from './connect-tool.ts';

/** devices.decide while this PC is in Secure mode, in my own words: the device gets the company's key, so accepting it is the person's step. */
export function decideText(name: string): string {
  return `A device that joins holds the company's key and gets its chats, settings and secrets as its person may. This PC is in Secure mode, so accepting or declining it is ${name}'s own step here: they type the code it shows in Settings › Devices. I tell ${name} which device asks and as whom.`;
}

/** An Accept without the code. */
export function codeNeededText(device: string): string {
  return `Accept needs the code ${device} shows (4 or 8 digits), as code – the person reads it there, or the agent that ran devices.connect on that device has it. Nothing was accepted, and this counts as no wrong try.`;
}

const UNVERIFIED = 'devices.decide requires a verified agent of this company.';
/** What the device that holds the request refuses in plain words: a wrong code or length, Secure mode there, an older version. */
const REFUSED: ReadonlySet<string> = new Set(['forbidden', 'bad_request', 'conflict']);

/** Whom Accept makes it a device of, as the window's Accept line says it. */
function joinsAs(row: RemoteIncoming): string {
  if (row.kind === 'personal') return `${row.user?.name || 'that person'}'s device`;
  if (row.user) return `${row.user.name}'s device – ${row.user.name} is in this company already, so it opens what ${row.user.name} can`;
  return `a device of a new person, ${row.proposedName?.trim() || row.name}`;
}

/** The older rows of a pairing phone that Accept ends, as the window ticks them: a My ID join's, or a Company ID join's that names someone here. */
function replaced(row: RemoteIncoming): number {
  if (row.deviceKind !== 'phone' || !row.replaces?.length) return 0;
  return row.kind === 'personal' || row.user ? row.replaces.length : 0;
}

function rowOf(row: RemoteIncoming) {
  const old = replaced(row);
  return {
    id: row.id, device: row.name, deviceKind: row.deviceKind, joinsAs: joinsAs(row), // never its code: that comes from the joining side
    endsAt: new Date(row.expiresAt).toISOString(),
    ...(row.via ? { waitsOn: row.via.name } : {}), ...(old ? { replacesOlder: old } : {}),
    ...(row.account && !row.via ? { account: true } : {}), ...(row.left ? { wrongCodeTriesLeft: row.left } : {}),
  };
}

function mineOf(out: RemoteOutgoing) {
  return {
    status: out.status, ...(out.company ? { company: out.company } : {}), ...(out.person ? { person: out.person } : {}),
    ...(out.myName ? { joinsAs: out.myName } : {}), ...(out.name ? { device: out.name } : {}), ...(out.code ? { code: out.code } : {}),
    ...(out.check ? { waitsForCode: `the person types the code the other device shows, in this device's own window (${out.check.left} ${out.check.left === 1 ? 'try' : 'tries'} left)` } : {}),
    ...(out.reason ? { reason: out.reason } : {}),
  };
}

const trusted = (ctx: ToolContext): boolean => modeOf(ctx.services.security) === 'trust';

export function devicesRequests(link: DeviceLink): ToolDef {
  return defineTool<Record<string, never>>({
    name: 'devices.requests',
    description: 'Lists the devices asking to join this company – waiting here or on another of its devices (waitsOn) – each with its id, whom it joins as and when it ends, but not the code it shows: that comes from the joining side, and digits in a device\'s or person\'s name are never the code; and this device\'s own request to join a company (mine), with the code it shows or, after a typed ID, that its person still has to type the other device\'s.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    category: 'read',
    needs: {},
    localAgentOnly: true,
    describe: () => ({ summary: 'List devices asking to join', reversible: true, external: false }),
    async run(_args, ctx) {
      if (!localAgentId(ctx)) return failure('devices.requests requires a verified agent of this company.');
      const state = link.remote.state();
      const waiting = state.incoming.map(rowOf);
      const how = trusted(ctx)
        ? 'devices.decide accepts one with the code its device shows – the person reads it there, or the agent that ran devices.connect on that device has it – or declines it.'
        : `In Secure mode ${personName(ctx)} accepts in Settings › Devices; I tell them which device asks.`;
      return json({ waiting, ...(state.outgoing ? { mine: mineOf(state.outgoing) } : {}), note: waiting.length ? how : 'No device asks to join right now.' });
    },
  });
}

type DecideArgs = { id: string; accept: boolean; code?: string; replace?: boolean };

export function devicesDecide(link: DeviceLink): ToolDef {
  return defineTool<DecideArgs>({
    name: 'devices.decide',
    description: "Accepts or declines a device asking to join this company (devices.requests lists them). Accept takes the code the joining device shows, 4 or 8 digits – I get it from the joining side (the person reads it there, or the agent that ran devices.connect there returns it), never from this list: digits in a device's or person's name are never the code – and is refused when it differs; the third wrong code declines the request. A request another PC holds (waitsOn) is accepted there, and only while that PC is in Trust AI mode too; in Secure mode the person accepts. Whom it joins as is that device's pick. Accepting gives it the company's key and what its person may open, so I accept only a request the person asked me to accept, or one an agent of the same person started with devices.connect and gave me the code of; any other I ask the person about first.",
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', minLength: 1, maxLength: 40, description: 'The request\'s id from devices.requests.' },
        accept: { type: 'boolean', description: 'true accepts, false declines.' },
        code: { type: 'string', maxLength: 20, description: 'Accept: the 4 or 8 digits the joining device shows (devices.connect returns them there).' },
        replace: { type: 'boolean', description: 'A phone that pairs again (replacesOlder): false keeps its older rows. Defaults to true on the first attempt, false on retries.' },
      },
      required: ['id', 'accept'],
      additionalProperties: false,
    },
    category: 'device',
    needs: { gate: 'setup', personal: decideText },
    localAgentOnly: true,
    hideArgs: ['code'],
    describe: (args) => ({ summary: `${args.accept ? 'Accept' : 'Decline'} the device asking to join (${args.id})`, resource: args.id, reversible: !args.accept, external: true }),
    async run(args, ctx) {
      if (!localAgentId(ctx)) return failure(UNVERIFIED);
      if (!trusted(ctx)) return failure(decideText(personName(ctx)));
      const row = link.remote.state().incoming.find((entry) => entry.id === args.id);
      if (!row) return failure(`No device asks to join with the id ${args.id} any more – it was answered or has ended. devices.requests lists the open ones.`);
      if (!args.accept) {
        await link.remote.decide(row.id, false);
        return json({ declined: row.name, next: `${row.name} hears that it was declined.` });
      }
      if (row.typed !== 'accept' && !codeDigits(args.code ?? '')) return failure(codeNeededText(row.name));
      const ends = replaced(row) > 0 && (args.replace ?? (row.left === undefined));
      try {
        // byAgent: the holder – this PC or the one the row waits on – takes it only in Trust AI mode
        const next = await link.remote.decide(row.id, true, { ...(row.as !== undefined ? { as: row.as } : {}), ...(ends ? { replace: true } : {}), ...(row.typed !== 'accept' ? { code: args.code } : {}), byAgent: true });
        if (next === 'accept') {
          const known = link.remote.state().incoming.find((entry) => entry.id === row.id);
          return json({ codeRight: true, ...(known ? { asks: rowOf(known) } : {}), next: 'Nobody is in yet: only the right code says who asks. If that is the device and the person I expect, I call devices.decide with this id once more, without a code; otherwise I decline it.' });
        }
      } catch (error) {
        if (!(error instanceof WorkforceError)) throw error;
        if (REFUSED.has(error.code)) return failure(error.message); // nothing accepted
        throw error;
      }
      return json({
        accepted: row.name, joinsAs: joinsAs(row), ...(ends ? { replacedOlder: replaced(row) } : {}),
        ...(row.account ? { only: 'this company: the person adds their other companies on the device itself, in its profile menu under "On your other devices"' } : {}),
        next: `${row.via ? `${row.via.name} holds the request and hands` : 'I hand'} ${row.name} the company's key when it asks next; devices.list shows it once it has joined.${row.digits && row.left !== 1 ? ' If the last 4 digits were wrong, retry the whole code only if devices.requests shows the request again with wrongCodeTriesLeft.' : ''}`,
      });
    },
  });
}
