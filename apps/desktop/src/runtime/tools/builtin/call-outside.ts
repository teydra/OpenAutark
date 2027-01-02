// call.outside (CEO 19.12.2026): I sit in a meeting of another service – Meet, Teams or a web page – as a guest under my own name – in
// a hidden browser window of Autark's, not in the service's app. My voice speaks and listens there, and I can show a
// screen, one app's window or an area, with this PC's sound or microphone. The link is mine to name, else the one in the
// settings of the call's chat. The seat ends with the call it was joined from, or when I leave. Joining and sharing reach
// people outside the company: they pass the switch for messages to other people, sharing also the one for this PC's apps.
// Registered in tools/builtin/index.ts; found through tools.find.
// Owns: the arguments. Never: the seat's life (calls/outside/seats.ts), the window (main/meeting-window.ts).

import { HUMAN_ID, SYSTEM_ID } from '../../../shared/ids.ts';
import { meetingName, needsPerson, seatLink, type MeetingPicture } from '../../../shared/model/outside-meeting.ts';
import { outsideLinkOf } from '../../../shared/model/meeting-addresses.ts';
import { callHub } from '../../calls/live/hub-of.ts';
import { closedBy, uninvited } from '../../calls/outside/rights.ts';
import { bridgesOf, outsideSeatsOf } from '../../calls/outside/wiring.ts';
import type { ToolContext, ToolDef } from '../types.ts';
import { failure, json } from '../types.ts';
import { myCall } from './call-invite.ts';
import { defineTool, internal } from './util.ts';

interface Args {
  action: 'join' | 'share' | 'stop_sharing' | 'leave' | 'state'; link?: string; call?: string;
  screen?: number; window?: string; area?: { x: number; y: number; width: number; height: number }; audio?: Array<'pc' | 'mic'>;
}

/** The Autark call a step belongs to. */
function callOf(args: Args, ctx: ToolContext) {
  const hub = callHub(ctx.services);
  return hub && myCall(hub, ctx, args.call);
}

/** The link a join opens: the one it names, else the one in the settings of the call's chat. */
function linkOf(args: Args, ctx: ToolContext): string | undefined {
  if (args.link) return args.link;
  const chatId = callOf(args, ctx)?.conversationId ?? ctx.conversationId;
  return chatId ? ctx.services.chats.get(chatId)?.settings.outsideLink : undefined;
}

/** Where my steps go: my own seat, or – the whole call sitting in a meeting and I in none of my own – the call's seat. */
function placeOf(args: Args, ctx: ToolContext) {
  const seats = outsideSeatsOf(ctx.services);
  const me = ctx.agent.id;
  const bridges = bridgesOf(ctx.services);
  const call = callOf(args, ctx);
  const part = call && (call.conversationId === ctx.conversationId || call.agents.some((one) => one.agentId === me && one.role === 'in'));
  const whole = seats && part && !seats.state(me) && bridges?.state(call.callId) ? { bridges, callId: call.callId } : undefined;
  return { seats, me, call, part, whole };
}

/** The meeting a share goes to (the gate's aim: a yes for one meeting is not one for the next). */
function sharedIn(args: Args, ctx: ToolContext): string | undefined {
  const { seats, me, whole } = placeOf(args, ctx);
  return whole ? whole.bridges.meetingOf(whole.callId) : seats?.meetingOf(me);
}

/** What a share carries, its sound first: the sentence the person reads cuts a long window title, never the microphone. */
function shared(args: Args): string {
  const sound = [...(args.audio?.includes('mic') ? ['the microphone'] : []), ...(args.audio?.includes('pc') ? ["this PC's sound"] : [])];
  const picture = args.window ? `the window “${args.window}”` : args.area ? 'a part of the screen' : 'a whole screen';
  return sound.length ? `${sound.join(', ')} and ${picture}` : picture;
}

const outside = defineTool<Args>({
  name: 'call.outside',
  oldFields: { callId: 'call' },
  description: 'Joins a meeting outside Autark as a guest under my own name, in a browser window nobody sees; my voice speaks and hears there. I can try Microsoft Teams, Google Meet and other https meeting pages that take a guest with just a name. Google Meet runs unseen in the Chrome or Edge of this PC and often lets in only people with an account: then I join with the one a person signed in with for Autark on this PC, and Meet shows the name of that account. A screen or window cannot be shared there. Zoom links are for people only: Zoom blocks automated web guests. I never sign in, accept terms or answer a test for humans. Once in, I can share a screen, a window or an area, stop sharing, or leave; state tells where I stand.',
  inputSchema: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: ['join', 'share', 'stop_sharing', 'leave', 'state'] },
      link: { type: 'string', maxLength: 2000, description: "join: the meeting's https link (with its passcode, if it has one), or a Meet code; default the outside link in the settings of the call's chat." },
      call: { type: 'string', maxLength: 64, description: 'join: the Autark call this belongs to; I leave the meeting when it ends. Default the call in this chat, else the one I am part of.' },
      screen: { type: 'integer', minimum: 0, maximum: 15, description: 'share: a whole screen, counted from 0 as computer.screenshot counts them; default 0.' },
      window: { type: 'string', minLength: 1, maxLength: 200, description: "share: one app's window, by words of its title." },
      area: {
        type: 'object', description: 'share: one part of a screen, in screen pixels.',
        properties: { x: { type: 'number' }, y: { type: 'number' }, width: { type: 'number', minimum: 16 }, height: { type: 'number', minimum: 16 } },
        required: ['x', 'y', 'width', 'height'], additionalProperties: false,
      },
      audio: { type: 'array', items: { type: 'string', enum: ['pc', 'mic'] }, maxItems: 2, description: 'share: the sound that goes with it. pc is everything this PC plays, which echoes while this PC itself plays the same meeting; mic is its microphone. Default none.' },
    },
    required: ['action'], additionalProperties: false,
  },
  category: 'communicate',
  needs: {
    effect: ['action', 'link', 'screen', 'window', 'area', 'audio'],
    // Both asks are for the meeting the step goes to ('' none yet: one named while the ask waits is another step), and a
    // share shows the screen to others: no list of apps a computer step may act in lets it through.
    more: ({ action }, { resource }) => {
      if (action === 'stop_sharing' || action === 'leave' || action === 'state') return [];
      const about = resource ?? '';
      return [{ capability: 'message', about }, ...(action === 'share' ? [{ capability: 'computer' as const, about, capture: true as const }] : [])];
    },
  },
  describe: (args, ctx) => {
    const what = args.window ? `the window "${args.window}"` : args.area ? 'an area of the screen' : `screen ${args.screen ?? 0}`;
    const sound = args.audio?.length ? ` with ${args.audio.map((one) => (one === 'pc' ? "this PC's sound" : 'the microphone')).join(' and ')}` : '';
    const does = { join: 'Join a meeting outside Autark', share: `Show ${what}${sound} in the meeting`, stop_sharing: 'Stop sharing in the meeting', leave: 'Leave the meeting outside Autark', state: 'Look where I stand in the meeting outside Autark' }[args.action];
    if (args.action === 'share') {
      const there = sharedIn(args, ctx);
      return { ...internal(does, there), external: true, ask: { verb: 'share', text: shared(args), ...(there ? { detail: `${does}: ${there}` } : {}) } };
    }
    if (args.action !== 'join') return internal(does);
    const link = linkOf(args, ctx);
    const meeting = link ? seatLink(outsideLinkOf(link) ?? link) : null;
    return { ...internal(does, link), external: true, ask: { verb: 'join', ...(meeting ? { text: meetingName(meeting) } : {}), ...(link ? { detail: `${does}: ${link}` } : {}) } };
  },
  async run(args, ctx) {
    const { seats, me, call, part, whole } = placeOf(args, ctx); // whole: the call sits there, I speak and show through its seat
    if (!seats) return failure('This Autark runs without a screen, so it has no browser window for a meeting.');
    if (args.action === 'state') return json({ ok: true, ...((whole ? whole.bridges.state(whole.callId) : seats.state(me)) ?? { text: 'I am in no outside meeting.' }) });
    if (whole && args.action === 'leave' && whole.bridges.meetingOf(whole.callId)) return failure('The whole call is in that meeting, not only me: it leaves when the call ends or the meeting link is taken out of the settings.');
    if (whole && args.action === 'stop_sharing') { await whole.bridges.unshare(whole.callId); return json({ ok: true }); }
    if (args.action === 'leave') return json({ ok: true, left: await seats.leave(me) });
    if (args.action === 'stop_sharing') return json({ ok: true, ...await seats.unshare(me) });
    if (args.action === 'share') {
      const picture: MeetingPicture = { ...(args.screen !== undefined ? { screen: args.screen } : {}), ...(args.window !== undefined ? { window: args.window } : {}), ...(args.area ? { area: args.area } : {}) };
      if (Object.keys(picture).length > 1) return failure('Name one of screen, window or area (an area finds its screen itself).');
      const sound = { pc: args.audio?.includes('pc') === true, mic: args.audio?.includes('mic') === true };
      return json({ ok: true, ...await (whole ? whole.bridges.share(whole.callId, picture, sound) : seats.share(me, picture, sound)) });
    }
    if (args.call && !part) return failure(`No running call ${args.call} that I am part of.`);
    const there = seats.state(me);
    const text = linkOf(args, ctx);
    if (!text) return there ? json({ ok: true, ...there }) : failure("No meeting link: name one (link), or the person sets one in the meeting's settings.");
    const meeting = seatLink(outsideLinkOf(text) ?? text);
    if (!meeting) return failure('This is no meeting link I can open: I take public https meeting links; for Google Meet and Microsoft Teams the link of the meeting itself. Zoom takes no agent on its own: put its link in a meeting here, and the call joins it once a person presses "Finish joining".');
    const ours = whole?.bridges.state(whole.callId, meeting.url, true);
    if (ours) return ['joining', 'waiting', 'in'].includes(ours.phase) || needsPerson(ours.phase) ? json({ ok: true, ...ours, note: 'The whole call goes there, me included: I need no seat of my own.' }) : failure(ours.text);
    const name = meetingName(meeting);
    const closed = closedBy(ctx.services.chats.list({ includeHidden: true }), meeting.url, me); // b2 G6: the person chose who joins it
    if (closed && uninvited(closed, me)) return failure('That meeting link is closed to me: a person who may can add me to its meeting.');
    if (closed) return failure(`The settings of the meeting "${closed.title || closed.id}" let only other agents join its ${name} link; the person can add me there.`);
    const state = await seats.join({
      agentId: me, name: `${ctx.agent.name} (AI)`, meeting, ...(call ? { within: call.callId } : {}),
      chat: () => ctx.services.chats.create({ title: `${name} meeting`, agentIds: [me], humans: true, people: [], createdBy: me, lead: me }).id,
      later: (body) => { if (ctx.conversationId) ctx.services.chats.send({ conversationId: ctx.conversationId, body, authorId: SYSTEM_ID, authorKind: 'system', mentions: [me] }); },
    });
    return ['joining', 'waiting', 'in'].includes(state.phase) ? json({ ok: true, ...state }) : failure(state.text);
  },
});

export const callOutsideTools: ToolDef[] = [outside];
