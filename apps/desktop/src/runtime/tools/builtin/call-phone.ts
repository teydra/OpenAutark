// 3.1.161 (Konrad 10.12.2026: no settings screen – the person tells their AI "answer my calls when I don't pick up" and
// the agent does the rest): call.phone – this PC's phone line (settings.calls.phone, shared/model/phone-answer.ts), named
// for the line, not for one job (Vera 10.12.2026): status or set; for incoming calls whether the AI answers, the answering agent, hours, language, the provider fields the setup skill
// (devices/phone-calls) fills, and what Autark makes (route id, local port – both picked once, webhook address). Its status names what is
// missing, whether the public address still reaches this PC (one probe through it – a quick tunnel's address dies on
// restart without a sign), whether a call would be answered now and why not, and the carrier codes that send missed calls to the
// receiving number – the agent types one into the person's dialer and the person's tap on Call is the one confirm.
// Changing it passes the 'setup' switch; reading it does not. Registered in tools/builtin/index.ts.
// Owns: the arguments, the patch and the status. Never: a secret value, a carrier change, a purchase, the phone port (phone-wiring.ts).

import { randomBytes } from 'node:crypto';
import { DIAL_WITH_CONFIRM, PHONE_LANGUAGES, PHONE_PROVIDERS, forwardCodes, voicePath, type PhoneAnswerSettings } from '../../../shared/model/phone-answer.ts';
import type { RuntimeServices } from '../../contracts.ts';
import { ADMIT_REASON } from '../../calls/phone/admit.ts';
import { admitNow, freePhonePort, phoneLanguage, phonePortState, phoneReach, phoneSettings, routeConfig, tokenKnown } from '../../calls/phone-wiring.ts';
import { failure, json } from '../types.ts';
import { defineTool, internal } from './util.ts';

type Args = Partial<Omit<PhoneAnswerSettings, 'routeId' | 'port' | 'hours' | 'agentId'>> & { action?: 'status' | 'set'; agent?: string; hours?: { from: string; to: string } | null; ringSeconds?: number };

const FIELDS = ['answer', 'language', 'provider', 'receivingNumber', 'accountSid', 'authTokenRef', 'publicUrl'] as const;

async function status(s: RuntimeServices, ringSeconds?: number): Promise<Record<string, unknown>> {
  const set = phoneSettings(s);
  const config = routeConfig(s, set);
  const admission = admitNow(s, set);
  const port = await phonePortState(s);
  const reach = await phoneReach(s);
  const agent = set.agentId ? s.org.get(set.agentId) : undefined;
  const codes = set.receivingNumber ? forwardCodes(set.receivingNumber, ringSeconds) : undefined;
  return {
    answer: set.answer === true,
    agent: agent ? { id: agent.id, name: agent.name } : set.agentId ? { id: set.agentId, gone: true } : null,
    hours: set.hours ?? 'all day',
    language: phoneLanguage(s, set),
    provider: set.provider ?? null, receivingNumber: set.receivingNumber ?? null, accountSid: set.accountSid ?? null, authTokenRef: set.authTokenRef ?? null, publicUrl: set.publicUrl ?? null,
    ...('missing' in config ? { missing: config.missing } : {}),
    publicAddress: reach,
    webhook: set.publicUrl && set.routeId ? { url: `${set.publicUrl}${voicePath(set.routeId)}`, method: 'POST', setOn: 'the receiving number: Voice › A call comes in › Webhook (Twilio API: VoiceUrl, VoiceMethod=POST)' } : null,
    phonePort: port?.port ? { address: `http://127.0.0.1:${port.port}`, forward: `The public origin must pass ${set.routeId ? `/t/${set.routeId}/voice and /t/${set.routeId}/stream/…` : 'the /t/<route>/ paths'} (HTTP and WebSocket) unchanged to this address.` } : { listening: false, ...(port?.error ? { error: port.error } : {}) },
    answersNow: !admission.ok ? { no: ADMIT_REASON[admission.reason] } : reach.ok ? true : { no: 'calls do not reach this PC (see publicAddress)' },
    callRunning: port?.busy ?? false,
    liveVoice: 'A phone call opens its own live voice on the same AI login as the person\'s own calls; when that login allows only one live session at a time, a phone call during the person\'s call can end one of the two.',
    calls: port?.stats ?? null,
    forwarding: codes ? {
      codes, dial: DIAL_WITH_CONFIRM,
      first: 'Check and write down the line\'s current rules first (checkLink – it only reads): undo means setting the old voicemail target again; eraseLink removes the rule and does not bring voicemail back.',
      note: 'Carrier forwarding is separate from Autark: turning answering off does not stop forwarding. Codes are the GSM standard; the person\'s carrier may differ. The number is in 00 form (a prefilled dialer drops a + inside a code); where 00 is not the international prefix (US/Canada: 011) change it.',
    } : null,
  };
}

export const callPhone = defineTool<Args>({
  name: 'call.phone',
  oldFields: { agentId: 'agent' },
  description: "Shows or sets this PC's phone line: who answers the person's incoming calls, and when. The line is the person's own provider number (Twilio). When they ask me to take their calls, an agent answers while they are busy or do not pick up, takes a note and posts it to them. status tells what is set or missing, whether the public address still reaches this PC, whether a call is answered now, and the carrier codes that forward missed calls (tel: links for phone.open). knowledge.open devices/phone-calls guides the setup. Buying a number and changing the forwarding stay with the person, because both change what they pay or how they are reached.",
  inputSchema: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: ['status', 'set'], description: 'Default status.' },
      answer: { type: 'boolean', description: 'true: an agent answers incoming calls; false: callers hear that nobody can take the call.' },
      agent: { type: 'string', description: 'The agent whose voice answers.' },
      hours: { type: ['object', 'null'], properties: { from: { type: 'string' }, to: { type: 'string' } }, description: '{from: "HH:MM", to: "HH:MM"} on this PC\'s clock, also overnight; null: all day.' },
      language: { type: 'string', enum: [...PHONE_LANGUAGES], description: 'The language of the fixed announcements.' },
      provider: { type: 'string', enum: [...PHONE_PROVIDERS] },
      receivingNumber: { type: 'string', description: 'The provider number callers reach, E.164.' },
      accountSid: { type: 'string', description: 'Twilio Account SID (AC…).' },
      authTokenRef: { type: 'string', description: 'The Twilio Auth Token as a secret:// handle (the Auth Token itself, not an API key secret).' },
      publicUrl: { type: 'string', description: 'The public https:// origin that forwards to this PC\'s phone port.' },
      ringSeconds: { type: 'integer', description: 'For the codes: how many seconds (5 to 30) the phone rings before a missed call is forwarded.' },
    },
    additionalProperties: false,
  },
  category: 'write_system',
  needs: { more: (args) => (args.action === 'set' ? [{ capability: 'setup' }] : []) },
  describe: (args) => internal(args.action === 'set' ? 'Sets up answering the person\'s phone calls' : 'Shows phone answering', 'settings://calls.phone'),
  async run(args, ctx) {
    const s = ctx.services;
    if (args.action !== 'set') return json(await status(s, args.ringSeconds));
    const patch: Record<string, unknown> = {};
    for (const key of FIELDS) if (args[key] !== undefined) patch[key] = args[key];
    if (args.agent !== undefined) patch.agentId = args.agent;
    if (args.hours !== undefined) patch.hours = args.hours;
    if (typeof patch.agentId === 'string') {
      const agent = s.org.get(patch.agentId);
      if (!agent || agent.archivedAt) return failure(`No active agent ${patch.agentId}.`);
    }
    if (typeof patch.authTokenRef === 'string' && !tokenKnown(s, patch.authTokenRef)) return failure('authTokenRef names no entry of the secrets catalog – save the Auth Token there first and pass its handle.');
    if (!phoneSettings(s).routeId) patch.routeId = randomBytes(16).toString('base64url');
    if (!phoneSettings(s).port) { try { patch.port = await freePhonePort(); } catch (error) { return failure(`No free phone port: ${(error as Error).message}`); } }
    if (!Object.keys(patch).length) return failure('Nothing to set.');
    try { s.settings.update({ calls: { phone: patch } } as never); } catch (error) { return failure(`Not set: ${(error as Error).message}`); }
    return json(await status(s, args.ringSeconds));
  },
});

export const callPhoneTools = [callPhone];
