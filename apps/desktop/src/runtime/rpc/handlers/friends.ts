// myId.friend* (29.12.2026): the people this person writes and calls with, added by My ID (shared/model/friends.ts has the
// shapes). They belong to whoever sits at this PC: only its own window reads or writes here, never a paired phone or browser, a
// guest, a page, a plugin or an agent. What lets somebody in or goes out in the person's name needs a press of theirs
// (person/own-screen.ts); no agent has a tool for any of it.
// The digits and the value in the code go to this window alone; an error never repeats what was typed or written.
// Owns: these registrations, their params and who may call. Never: the friends, their chats, what is sent (person/friends/).

import { WorkforceError } from '../../../shared/errors.ts';
import { FRIEND_TEXT_MAX, type FriendCallName, type FriendChat, type FriendEntered, type FriendLine, type Friends as State } from '../../../shared/model/friends.ts';
import type { CodeTexts, Friends } from '../../person/friends/index.ts';
import { inThisWindow, requireOwnScreen } from '../../person/own-screen.ts';
import { isOwnCode } from '../page-client.ts';
import { input, oneOf, optOneOf, optText, text } from '../params.ts';
import type { HandlerContext, HandlerTable } from '../table.ts';

const STEPS = ['ring', 'take', 'offer', 'answer', 'end'] as const;
const ENDS = ['hung', 'declined', 'taken', 'busy', 'blocked'] as const;
const SDP_MAX = 60_000;
const ID = { type: 'string', maxLength: 100 } as const;

function friends({ scope, services }: HandlerContext): Friends {
  if (!inThisWindow(scope) || isOwnCode(scope)) throw new WorkforceError('forbidden', 'Only in Autark on this PC.');
  if (!services.friends) throw new WorkforceError('unavailable', 'My ID is not available here.');
  return services.friends;
}

/** A press of the person themselves in this window. */
function pressed(ctx: HandlerContext): Friends {
  const found = friends(ctx);
  requireOwnScreen(ctx.scope);
  return found;
}

const ask = <T>(to: Friends, call: FriendCallName, given?: unknown): Promise<T> => to.ask(call, given) as Promise<T>;
const idOf = (o: Record<string, unknown>): string => text(o, 'id', { max: 100 });

export function register(table: HandlerTable): void {
  table.add('myId.friends', { agent: 'person', params: {
    type: 'object', description: 'Own window: this person\'s friends, and who is being added now.', properties: {},
  } }, (_params, ctx) => ask<State>(friends(ctx), 'friends'));

  table.add('myId.friendAdd', { agent: 'person', params: {
    type: 'object', description: 'Own window: asks the person with this My ID, or the one whose code or link this is.',
    properties: { number: { type: 'string', maxLength: 40 }, url: { type: 'string', maxLength: 2000 } },
  } }, (params, ctx) => {
    const to = pressed(ctx);
    const o = input(params);
    const [number, url] = [optText(o, 'number', { max: 40 }), optText(o, 'url', { max: 2000 })];
    return ask<State>(to, 'friendAdd', { ...(number !== undefined ? { number } : {}), ...(url !== undefined ? { url } : {}) });
  });

  table.add('myId.friendStop', { agent: 'person', params: {
    type: 'object', description: 'Own window: ends the own question, or takes away how the last one ended.', properties: {},
  } }, (_params, ctx) => ask<State>(friends(ctx), 'friendStop'));

  table.add('myId.friendEnter', { agent: 'person', params: {
    type: 'object', description: 'Own window: the four digits the other person said.',
    properties: { digits: { type: 'string', maxLength: 10 } }, required: ['digits'],
  } }, (params, ctx) => ask<FriendEntered>(pressed(ctx), 'friendEnter', { digits: text(input(params), 'digits', { max: 10 }) }));

  table.add('myId.friendNo', { agent: 'person', params: {
    type: 'object', description: 'Own window: no to the person who asks.', properties: {},
  } }, (_params, ctx) => ask<State>(pressed(ctx), 'friendNo'));

  table.add('myId.friendTap', { agent: 'person', params: {
    type: 'object', description: 'Own window: yes or no to the person who came with a copied link.',
    properties: { id: ID, yes: { type: 'boolean' } }, required: ['id', 'yes'],
  } }, (params, ctx) => {
    const to = pressed(ctx);
    const o = input(params);
    return ask<State>(to, 'friendTap', { id: idOf(o), yes: o.yes === true });
  });

  table.add('myId.friendCode', { agent: 'person', params: {
    type: 'object', description: 'Own window: the QR code that lets one person in, and a link that asks first.', properties: {},
  } }, async (_params, ctx) => {
    const { qr, url, until } = await ask<CodeTexts>(pressed(ctx), 'friendCode');
    return { url, until, qrDataUrl: await ctx.extras.pwa.qr(qr) };
  });

  table.add('myId.friendCodeOff', { agent: 'person', params: {
    type: 'object', description: 'Own window: the code is no longer shown.', properties: {},
  } }, (_params, ctx) => ask<Record<string, never>>(friends(ctx), 'friendCodeOff'));

  table.add('myId.friendChat', { agent: 'person', params: {
    type: 'object', description: 'Own window: the newest lines with a friend, or those before one of them.',
    properties: { id: ID, before: ID }, required: ['id'],
  } }, (params, ctx) => {
    const to = friends(ctx);
    const o = input(params);
    const before = optText(o, 'before', { max: 100 });
    return ask<FriendChat>(to, 'friendChat', { id: idOf(o), ...(before !== undefined ? { before } : {}) });
  });

  table.add('myId.friendSend', { agent: 'person', params: {
    type: 'object', description: 'Own window: writes a friend a line. `line` is its id, so that the same one is written once.',
    properties: { id: ID, line: { type: 'string', maxLength: 64 }, text: { type: 'string', maxLength: FRIEND_TEXT_MAX } }, required: ['id', 'line', 'text'],
  } }, (params, ctx) => {
    const to = pressed(ctx);
    const o = input(params);
    return ask<FriendLine>(to, 'friendSend', { id: idOf(o), line: text(o, 'line', { max: 64 }), text: text(o, 'text', { max: FRIEND_TEXT_MAX, multiline: true }) });
  });

  table.add('myId.friendRead', { agent: 'person', params: {
    type: 'object', description: 'Own window: the lines of this friend were seen.', properties: { id: ID }, required: ['id'],
  } }, (params, ctx) => ask<Record<string, never>>(friends(ctx), 'friendRead', { id: idOf(input(params)) }));

  table.add('myId.friendRemove', { agent: 'person', params: {
    type: 'object', description: 'Own window: this person is no friend any more, on all own devices.', properties: { id: ID }, required: ['id'],
  } }, (params, ctx) => ask<State>(pressed(ctx), 'friendRemove', { id: idOf(input(params)) }));

  table.add('myId.friendCall', { agent: 'person', params: {
    type: 'object', description: 'Own window: a step of a call to a friend\'s devices, or to one of them (`to`).',
    properties: {
      id: ID, call: { type: 'string', maxLength: 64 }, do: { type: 'string', enum: [...STEPS] }, sdp: { type: 'string', maxLength: SDP_MAX },
      why: { type: 'string', enum: [...ENDS] }, to: ID,
    },
    required: ['id', 'call', 'do'],
  } }, (params, ctx) => {
    const o = input(params);
    const step = oneOf(o, 'do', STEPS);
    // Only calling and picking up are presses; what follows, the page does by itself.
    const to = step === 'ring' || step === 'take' ? pressed(ctx) : friends(ctx);
    const [sdp, why, device] = [optText(o, 'sdp', { max: SDP_MAX, multiline: true }), optOneOf(o, 'why', ENDS), optText(o, 'to', { max: 100 })];
    return ask<Record<string, never>>(to, 'friendCall', {
      id: idOf(o), call: text(o, 'call', { max: 64 }), do: step,
      ...(sdp !== undefined ? { sdp } : {}), ...(why !== undefined ? { why } : {}), ...(device !== undefined ? { to: device } : {}),
    });
  });
}
