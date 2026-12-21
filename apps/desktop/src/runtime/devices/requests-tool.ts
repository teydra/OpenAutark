// The devices.requests and devices.decide tools for agents (CEO 21.12.2026, 2.1.82: "generell soll die KI mit Trust
// AI-Modus doch jede solche Sache tun können"): the devices asking to join this company, as Settings › Devices shows them –
// waiting here or on another device of the company (`via`) – with this device's own request; and Accept or Decline of one,
// through the same remote.decide as the window's buttons. Accept takes the 4-digit code the joining device shows and is
// refused when it differs: comparing it is what proves the device is the one that asked, so the list never shows a waiting
// row's code – the agent gets it from the joining side (the person reads it there, or the agent that ran devices.connect
// there), and a third wrong code declines the row. Who joins is the joining side's
// pick (CEO 17.12.2026), so the answer is yes or no, sent with the row's own `as` (who joins changed meanwhile: refused); a
// phone that pairs again ends its older rows, as the window's ticked box does; a phone of this PC's own account is accepted
// for this company only (the window's "This company only" – its "Link profile" stays a choice of the window).
// Deciding needs Trust AI mode – in Secure mode it is the person's own step (decideText) – on this PC and, for an Accept,
// on the PC that holds the request: the Accept says it is an agent's (`byAgent`), and a holder in Secure mode refuses it
// (remote/requests.ts decide). Only this company's own agents list or decide (localAgentOnly): never a linked PC's
// agent, another company's or a paired phone. An Accept without a 4-digit code is a plain failure; only a 4-digit code
// that differs counts as a wrong try.
// Owns: devices.requests, devices.decide, the wrong-code count per waiting row. Never: picks the person, shows keys or a
// waiting row's code, or accepts without the matching code.

import { WorkforceError } from '../../shared/errors.ts';
import type { RemoteIncoming, RemoteOutgoing } from '../../shared/model/remote.ts';
import { acceptScope } from '../remote/profile-phone.ts';
import { modeOf, personName } from '../security/policy.ts';
import { failure, json, localAgentId, type ToolContext, type ToolDef } from '../tools/types.ts';
import { defineTool } from '../tools/builtin/util.ts';
import type { DeviceLink } from './connect-tool.ts';

/** devices.decide while this PC is in Secure mode, in my own words: the device gets the company's key, so accepting it is the person's step. */
export function decideText(name: string): string {
  return `A device that joins holds the company's key and gets its chats, settings and secrets as its person may. This PC is in Secure mode, so accepting or declining it is ${name}'s own step here: they compare the code and accept in Settings › Devices. I tell ${name} which device asks and as whom.`;
}

/** An Accept without the code, or with one that is not 4 digits: nothing is counted. */
export function codeNeededText(device: string): string {
  return `Accept needs the 4-digit code ${device} shows, as code – the person reads it there, or the agent that ran devices.connect on that device has it. Nothing was accepted, and this counts as no wrong try.`;
}

/** A holder from before 2.1.82 does not know an agent's Accept, so it takes none. */
const olderHolderText = (holder: string): string =>
  `${holder} holds this request and runs an older Autark that takes no agent's accept. The person accepts it in Settings › Devices; once ${holder} is updated and in Trust AI mode, I can.`;

const UNVERIFIED = 'devices.decide requires a verified agent of this company.';
const digits = (value: unknown): string => (typeof value === 'string' ? value.replace(/\D/g, '') : '');
/** Wrong codes per waiting row; the third declines it, so a guess of the 4 digits ends there. A count goes once that decline
 * went through, or once its row is gone and has ended – a row that only vanished while its holder's link dropped keeps it,
 * so a reconnect gives no fresh tries. */
const TRIES = 3;
const wrongCodes = new Map<string, { tries: number; until: number }>();

function forgetEnded(incoming: RemoteIncoming[], now = Date.now()): void {
  const open = new Set(incoming.map((row) => row.id));
  for (const [id, count] of wrongCodes) if (!open.has(id) && count.until <= now) wrongCodes.delete(id);
}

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
    ...(row.accountPhone && !row.via ? { accountPhone: true } : {}),
  };
}

function mineOf(out: RemoteOutgoing) {
  return {
    status: out.status, ...(out.company ? { company: out.company } : {}), ...(out.person ? { person: out.person } : {}),
    ...(out.myName ? { joinsAs: out.myName } : {}), device: out.name, ...(out.code ? { code: out.code } : {}),
    ...(out.reason ? { reason: out.reason } : {}),
  };
}

const trusted = (ctx: ToolContext): boolean => modeOf(ctx.services.security) === 'trust';

export function devicesRequests(link: DeviceLink): ToolDef {
  return defineTool<Record<string, never>>({
    name: 'devices.requests',
    description: 'Lists the devices asking to join this company – waiting here or on another of its devices (waitsOn) – each with its id, whom it joins as and when it ends, but not the code it shows: that comes from the joining side; and this device\'s own request to join a company (mine), with the code it shows.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    category: 'read',
    needs: {},
    localAgentOnly: true,
    describe: () => ({ summary: 'List devices asking to join', reversible: true, external: false }),
    async run(_args, ctx) {
      if (!localAgentId(ctx)) return failure('devices.requests requires a verified agent of this company.');
      const state = link.remote.state();
      forgetEnded(state.incoming);
      const waiting = state.incoming.map(rowOf);
      const how = trusted(ctx)
        ? 'devices.decide accepts one with the 4-digit code its device shows – the person reads it there, or the agent that ran devices.connect on that device has it – or declines it.'
        : `In Secure mode ${personName(ctx)} accepts in Settings › Devices; I tell them which device asks.`;
      return json({ waiting, ...(state.outgoing ? { mine: mineOf(state.outgoing) } : {}), note: waiting.length ? how : 'No device asks to join right now.' });
    },
  });
}

type DecideArgs = { id: string; accept: boolean; code?: string; replace?: boolean };

export function devicesDecide(link: DeviceLink): ToolDef {
  return defineTool<DecideArgs>({
    name: 'devices.decide',
    description: "Accepts or declines a device asking to join this company (devices.requests lists them). Accept takes the 4-digit code the joining device shows – I get it from the joining side (the person reads it there, or the agent that ran devices.connect there returns it), never from this list – and is refused when it differs; the third wrong code declines the request. A request another PC holds (waitsOn) is accepted there, and only while that PC is in Trust AI mode too; in Secure mode the person accepts. Whom it joins as is that device's pick. Accepting gives it the company's key and what its person may open, so I accept only a request the person asked me to accept, or one an agent of the same person started with devices.connect and gave me the code of; any other I ask the person about first.",
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', minLength: 1, maxLength: 40, description: 'The request\'s id from devices.requests.' },
        accept: { type: 'boolean', description: 'true accepts, false declines.' },
        code: { type: 'string', maxLength: 20, description: 'Accept: the 4-digit code the joining device shows (devices.connect returns it there).' },
        replace: { type: 'boolean', description: 'A phone that pairs again (replacesOlder): false keeps its older rows; by default they end.' },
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
      const { incoming } = link.remote.state();
      forgetEnded(incoming);
      const row = incoming.find((entry) => entry.id === args.id);
      if (!row) return failure(`No device asks to join with the id ${args.id} any more – it was answered or has ended. devices.requests lists the open ones.`);
      if (!args.accept) {
        await link.remote.decide(row.id, false);
        wrongCodes.delete(row.id);
        return json({ declined: row.name, next: `${row.name} hears that it was declined.` });
      }
      if (!row.code) return failure(`${row.name} shows no code yet. I call devices.requests again in a moment.`);
      const wrong = wrongCodes.get(row.id)?.tries ?? 0;
      const code = digits(args.code);
      // a missing or malformed code is a slip, not a guess: it costs the person no fresh join (review of PR 904)
      if (wrong < TRIES && code.length !== 4) return failure(codeNeededText(row.name));
      if (wrong >= TRIES || code !== row.code) {
        const tries = Math.min(wrong + 1, TRIES);
        wrongCodes.set(row.id, { tries, until: row.expiresAt });
        if (tries < TRIES) {
          return failure(`That is not the code ${row.name} asked with, so I accepted nothing (${TRIES - tries} more ${TRIES - tries === 1 ? 'try' : 'tries'}). I accept only with the 4-digit code the joining device itself shows, as the person or the joining side's agent tells it.`);
        }
        // the count goes only once the decline went through: while it fails (its holder is offline) no code accepts this row,
        // and the next call declines again
        await link.remote.decide(row.id, false);
        wrongCodes.delete(row.id);
        const why = wrong >= TRIES ? `Three codes that were not the one ${row.name} asked with came before` : `That was the third code that is not the one ${row.name} asked with`;
        return failure(`${why}, so I declined its request. It can ask again; I tell the person.`);
      }
      const ends = replaced(row) > 0 && args.replace !== false;
      // a phone of this PC's own account: "This company only", as the window's button of that name (acceptScope)
      const scope = row.accountPhone && !row.via ? acceptScope(ctx.services.host.app) : {};
      try {
        // byAgent: the holder – this PC or the one the row waits on – takes it only in Trust AI mode
        await link.remote.decide(row.id, true, { ...(row.as !== undefined ? { as: row.as } : {}), ...(ends ? { replace: true } : {}), ...scope, byAgent: true });
      } catch (error) {
        if (!(error instanceof WorkforceError)) throw error;
        if (error.code === 'forbidden') return failure(error.message); // refused there, nothing accepted
        if (row.via && error.code === 'bad_request' && error.message.includes('params.byAgent')) return failure(olderHolderText(row.via.name));
        throw error;
      }
      wrongCodes.delete(row.id);
      return json({
        accepted: row.name, joinsAs: joinsAs(row), ...(ends ? { replacedOlder: replaced(row) } : {}),
        ...(scope.alone ? { only: 'this company: Settings › Devices would also have offered Link profile, which links it into this profile\'s other companies here' } : {}),
        next: `${row.via ? `${row.via.name} holds the request and hands` : 'I hand'} ${row.name} the company's key when it asks next; devices.list shows it once it has joined.`,
      });
    },
  });
}
