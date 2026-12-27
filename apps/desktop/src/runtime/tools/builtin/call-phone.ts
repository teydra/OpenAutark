// 3.1.161 (Konrad 10.12.2026: no settings screen – the person tells their AI "answer my calls when I don't pick up" and
// the agent does the rest): call.phone – this PC's phone line (settings.calls.phone, shared/model/phone-answer.ts), named
// for the line, not for one job (Vera 10.12.2026): status or set; for incoming calls whether the AI answers, the answering agent, hours, language, the provider fields the setup skill
// (devices/phone-calls) fills, and what Autark makes (route id, local port – both picked once, webhook address). Its status names what is
// missing, whether the public address still reaches this PC (one probe through it – a quick tunnel's address dies on
// restart without a sign), whether a call would be answered now and why not, and the carrier codes that send missed calls to the
// receiving number – the agent types one into the person's dialer and the person's tap on Call is the one confirm.
// Changing it passes the 'setup' switch; a spoken reply passes 'message'; status only reads. Registered in tools/builtin/index.ts.
// Owns: the arguments, the patch and the status. Never: a secret value, a carrier change, a purchase, the phone port (phone-wiring.ts).

import { randomBytes } from 'node:crypto';
import { DIAL_WITH_CONFIRM, PHONE_HANDLING, PHONE_GUIDANCE_MAX, PHONE_LANGUAGES, PHONE_PROVIDERS, RING_SECONDS, RING_SECONDS_DEFAULT, forwardCodes, voicePath, type PhoneAnswerSettings } from '../../../shared/model/phone-answer.ts';
import type { RuntimeServices } from '../../contracts.ts';
import { replyToPhone } from '../../calls/phone-forwarded.ts';
import { unavailableTwiml } from '../../calls/phone/twiml.ts';
import { ADMIT_REASON } from '../../calls/phone/admit.ts';
import { admitNow, phoneAgent, freePhonePort, phoneLanguage, phonePortState, phoneReach, phoneSettings, routeConfig, tokenKnown } from '../../calls/phone-wiring.ts';
import { failure, json } from '../types.ts';
import { defineTool, internal } from './util.ts';

type Args = Partial<Omit<PhoneAnswerSettings, 'routeId' | 'port' | 'hours' | 'agentId'>> & { action?: 'status' | 'set' | 'reply'; request?: string; text?: string; agent?: string; hours?: { from: string; to: string } | null };

const FIELDS = ['answer', 'handling', 'ringSeconds', 'language', 'provider', 'receivingNumber', 'accountSid', 'authTokenRef', 'publicUrl'] as const;

// Earlier releases promised one message and no transcript. A toggle or timer edit must not change that.
function handling(set: PhoneAnswerSettings) {
  return set.handling ?? (set.routeId || set.agentId || set.answer !== undefined ? 'message-only' : null);
}

async function status(s: RuntimeServices, previewRingSeconds?: number): Promise<Record<string, unknown>> {
  const set = phoneSettings(s);
  const config = routeConfig(s, set);
  const admission = admitNow(s, set);
  const port = await phonePortState(s);
  const reach = await phoneReach(s);
  const agent = set.agentId ? s.org.get(set.agentId) : undefined;
  const ringSeconds = set.ringSeconds ?? RING_SECONDS_DEFAULT;
  const language = phoneLanguage(s, set);
  const codes = set.receivingNumber ? forwardCodes(set.receivingNumber, previewRingSeconds ?? ringSeconds) : undefined;
  return {
    answer: set.answer === true,
    handling: handling(set),
    ...(handling(set) === 'message-only' ? { upgrade: 'This line takes messages only. If the owner wants the agent to use its tools and keep a transcript, set handling to agent.' } : {}),
    agent: agent ? { id: agent.id, name: agent.name } : set.agentId ? { id: set.agentId, gone: true } : null,
    hours: set.hours ?? 'all day',
    language,
    hasGuidance: Boolean(set.guidance?.trim()),
    ringSeconds,
    previewRingSeconds: previewRingSeconds ?? null,
    fallback: {
      setOn: 'Twilio Voice › Primary handler fails: host this TwiML independently of this PC and its tunnel (e.g. a TwiML Bin). Configure it separately; status does not check it.',
      twiml: unavailableTwiml(language),
    },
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
      note: 'The code uses previewRingSeconds when supplied, otherwise ringSeconds. Saving a delay does not apply it until the person confirms the carrier change. Carrier forwarding is separate from Autark: turning answering off does not stop forwarding. Codes are the GSM standard; the person\'s carrier may differ. The number is in 00 form (a prefilled dialer drops a + inside a code); where 00 is not the international prefix (US/Canada: 011) change it.',
    } : null,
  };
}

export const callPhone = defineTool<Args>({
  name: 'call.phone',
  oldFields: { agentId: 'agent' },
  description: "Shows or sets this PC's phone line: who answers the person's incoming calls, and when. The line is the person's own provider number (Twilio). When they ask me to take their calls, an agent answers while they are busy or do not pick up, works with its usual tools and keeps the conversation in a private meeting. I use reply with the request id from my live phone turn to speak to that caller. status tells what is set or missing, whether the public address still reaches this PC, whether a call is answered now, and the carrier codes that forward missed calls (tel: links for phone.open). Discuss who answers, how long to ring, and what advice the owner wants the agent to follow. knowledge.open devices/phone-calls guides the setup. Buying a number and changing the forwarding stay with the person, because both change what they pay or how they are reached.",
  inputSchema: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: ['status', 'set', 'reply'], description: 'Default status.' },
      request: { type: 'string', description: 'For reply: the current live request id.' },
      text: { type: 'string', maxLength: 2000, description: 'For reply: plain words for the caller to hear.' },
      answer: { type: 'boolean', description: 'true: an agent answers incoming calls; false: callers hear that nobody can take the call.' },
      handling: { type: 'string', enum: [...PHONE_HANDLING], description: 'New lines use agent: normal tools and a saved transcript. Older lines stay message-only until the owner asks to switch.' },
      agent: { type: 'string', description: 'An active agent on this PC reporting directly to the owner.' },
      hours: { type: ['object', 'null'], properties: { from: { type: 'string' }, to: { type: 'string' } }, description: '{from: "HH:MM", to: "HH:MM"} on this PC\'s clock, also overnight; null: all day.' },
      language: { type: 'string', enum: [...PHONE_LANGUAGES], description: 'The language of the fixed announcements.' },
      provider: { type: 'string', enum: [...PHONE_PROVIDERS] },
      receivingNumber: { type: 'string', description: 'The provider number callers reach, E.164.' },
      accountSid: { type: 'string', description: 'Twilio Account SID (AC…).' },
      authTokenRef: { type: 'string', description: 'The Twilio Auth Token as a secret:// handle (the Auth Token itself, not an API key secret).' },
      publicUrl: { type: 'string', description: 'The public https:// origin that forwards to this PC\'s phone port.' },
      ringSeconds: { type: 'integer', enum: [...RING_SECONDS], description: 'Seconds before no-answer forwarding (default 20). status previews codes; set saves the preference. Neither changes the carrier rule.' },
      guidance: { type: 'string', maxLength: PHONE_GUIDANCE_MAX, description: 'Owner advice for the answering agent, not a script to speak. Empty clears it.' },
    },
    additionalProperties: false,
  },
  category: 'write_system',
  // Only a turn of the answering agent here can address this PC's open stream.
  localAgentOnly: (args) => String(args.action).trim().toLowerCase() === 'reply',
  needs: {
    more: ({ action }) => action === 'set' ? [{ capability: 'setup' }] : action === 'reply' ? [{ capability: 'message' }] : [],
  },
  describe: (args, ctx) => args.action === 'reply'
    ? { summary: 'Replies to the caller on the phone', resource: ctx.conversationId, external: true, reversible: false }
    : internal(args.action === 'set' ? 'Sets up answering the person\'s phone calls' : 'Shows phone answering', 'settings://calls.phone'),
  async run(args, ctx) {
    const s = ctx.services;
    if (args.action === 'reply') {
      if (!args.request || typeof args.text !== 'string' || !args.text.trim() || args.text.length > 2000) return failure('Give the live request and a short spoken answer.');
      return replyToPhone(s, ctx.agent.id, ctx.conversationId, args.request, args.text)
        ? json({ passedToVoice: true }) : failure('That request is no longer open here. Nothing was spoken.');
    }
    if (args.ringSeconds !== undefined && !RING_SECONDS.includes(args.ringSeconds)) return failure(`ringSeconds must be one of ${RING_SECONDS.join(', ')}.`);
    if (args.action !== 'set') return json(await status(s, args.ringSeconds));
    const patch: Record<string, unknown> = {};
    for (const key of FIELDS) if (args[key] !== undefined) patch[key] = args[key];
    const current = phoneSettings(s);
    if (args.handling !== undefined && !PHONE_HANDLING.includes(args.handling)) return failure('Choose agent or message-only.');
    if (args.handling === undefined && !handling(current)) patch.handling = 'agent';
    if (args.guidance !== undefined) {
      if (typeof args.guidance !== 'string' || args.guidance.length > PHONE_GUIDANCE_MAX) return failure(`guidance must be text of at most ${PHONE_GUIDANCE_MAX} characters.`);
      patch.guidance = args.guidance.trim() || null;
    }
    if (args.agent !== undefined) patch.agentId = args.agent;
    if (args.hours !== undefined) patch.hours = args.hours;
    const chosen = args.agent ?? current.agentId;
    if (chosen && (args.agent !== undefined || args.handling !== undefined || args.answer === true)) {
      const agent = phoneAgent(s, chosen, args.handling ?? handling(current) ?? 'agent');
      if (!agent || agent.archivedAt) return failure('Choose an active agent on this PC who reports directly to the owner.');
    }
    if (typeof patch.authTokenRef === 'string' && !tokenKnown(s, patch.authTokenRef)) return failure('authTokenRef names no entry of the secrets catalog – save the Auth Token there first and pass its handle.');
    if (!phoneSettings(s).routeId) patch.routeId = randomBytes(16).toString('base64url');
    if (!phoneSettings(s).port) { try { patch.port = await freePhonePort(); } catch (error) { return failure(`No free phone port: ${(error as Error).message}`); } }
    if (!Object.keys(patch).length) return failure('Nothing to set.');
    try { s.settings.update({ calls: { phone: patch } } as never); } catch (error) { return failure(`Not set: ${(error as Error).message}`); }
    return json(await status(s));
  },
});

export const callPhoneTools = [callPhone];
