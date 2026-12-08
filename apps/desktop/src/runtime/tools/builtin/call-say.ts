// call.say (workspace DESIGN.md 07.12.2026 §3.2, package P2): an agent working outside the call's chat – a task thread, a
// split's parent – gives the call's one voice something: `say` (default – the voice says it in its own words), `know` (a
// quiet fact for the voice, not spoken) or `correct` (it replaces what the voice said wrongly: "Correction: …", rule 4 of
// runtime/calls/live/voice-context.ts). With a voice session attached (P4) it goes to the session; on today's voice
// paths it is my post in the call's chat – read aloud there like any post of mine, `know` as a silent post. A post in the
// call's chat does the same as `say`. Registered in tools/builtin/index.ts.
// Owns: the arguments, the call choice and the result. Never: what the voice makes of it (P4), the call's lines (hub.ts).

import type { CallSayResult } from '../../../shared/model/call-live.ts';
import { mayJoin } from '../../calls/live/calls-chat.ts';
import { voiceFor } from '../../calls/live/hub.ts';
import { liveOf } from '../../calls/live/live-wiring.ts';
import { failure, json } from '../types.ts';
import { clip, defineTool, internal } from './util.ts';

const TEXT_MAX = 600;
type How = 'say' | 'know' | 'correct';

export const callSay = defineTool<{ text: string; how?: How; callId?: string }>({
  name: 'call.say',
  description: "Gives the live call's voice something from anywhere: say (it says it in its words), know (a quiet fact for it) or correct (it corrects what it said wrongly). For work outside the call's chat; a post in the call's chat is the same as say.",
  inputSchema: {
    type: 'object',
    properties: {
      text: { type: 'string', maxLength: TEXT_MAX, description: 'What the voice should say, know or correct – plain words, ≤ 600 characters.' },
      how: { type: 'string', enum: ['say', 'know', 'correct'], description: "say (default): it says it in its words; know: a quiet fact for it, not spoken; correct: replaces what it said wrongly." },
      callId: { type: 'string', description: 'The call; default the live call I am in.' },
    },
    required: ['text'],
  },
  category: 'think',
  needs: {},
  describe: (args) => internal(`Gives the call's voice: ${clip(args.text ?? '', 80)}`),
  async run(args, ctx) {
    const text = typeof args.text === 'string' ? args.text.trim().slice(0, TEXT_MAX) : '';
    if (!text) return failure('text is empty.');
    const how: How = args.how === 'know' || args.how === 'correct' ? args.how : 'say';
    const live = liveOf(ctx.services);
    const hub = live?.hub;
    const entry = args.callId ? hub?.entry(args.callId) : hub?.callsOf(ctx.agent.id)[0];
    // a call is as private as its chat (calls-chat.ts mayJoin, as call.invite): naming one I am not in is no way into it
    const closed = entry && !hub?.callsOf(ctx.agent.id).includes(entry) ? mayJoin(ctx.services, entry.state, ctx.agent.id, `agent:${ctx.agent.id}`, 'listening') : undefined;
    if (closed) return failure(`I cannot speak into this call: ${closed}. I write in the chat instead.`);
    if (!hub || !entry) return failure(args.callId ? `No live call ${args.callId} on this PC.` : 'I am in no live call on this PC.');
    const spoken = how === 'correct' ? `Correction: ${text}` : text;
    const s = ctx.services;
    const session = voiceFor(entry, ctx.agent.id); // my own mouth in the call, else its shared voice
    if (session) {
      if (how === 'know') session.inform(text);
      else hub.mouths.say(entry, ctx.agent.id, spoken); // like a post: when it is that voice's turn
      hub.addLine(entry, { at: hub.nowMs(), who: 'agent', name: hub.nameOf(entry, ctx.agent.id), agentId: ctx.agent.id, text: how === 'know' ? `(for my voice to know) ${text}` : spoken });
    } else {
      s.chats.send({
        conversationId: entry.state.conversationId, body: spoken, authorId: ctx.agent.id, authorKind: 'agent', mentions: [], deliver: false,
        ...(how === 'know' ? { silent: true } : {}),
      });
    }
    const result: CallSayResult = { queued: true, voiceMode: entry.state.voice?.mode ?? 'live' };
    return json(result);
  },
});

export const callSayTools = [callSay];
