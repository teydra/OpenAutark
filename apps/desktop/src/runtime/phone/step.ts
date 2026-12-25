// What every phone step carries about its run (owner 08.12.2026, the line typed in the phone bubble): the job, the agent's
// name for the bubble, and the person's 1:1 with that agent, so a line they type there reaches this agent – this PC picks
// the chat, never the phone. When the run works in another CEO's own chat (chat/own-pair.ts), no 1:1 is made for this PC's CEO.
// Also what the phone.* tools' answers and journal lines share: VERIFY and the summary's shape.
// Owns: PhoneStepOptions from a tool's context, VERIFY, phone(). Never: talks to the phone or reads the chat.

import type { ToolContext } from '../tools/types.ts';
import type { PhoneStepOptions } from './driver.ts';
import { findDirect, findOrCreateDirect } from '../chat/direct.ts';
import { ownChats } from '../chat/own-pair.ts';
import { HUMAN_ID } from '../../shared/ids.ts';
import { excerpt } from '../../shared/text/chat-names.ts';

/** What an action's answer says: nothing was read back. */
export const VERIFY = 'Not verified – I read phone.ui_tree before the next step.';

/** A phone tool's journal line; the resource is the PC the phone hangs off. */
export const phone = (summary: string, ctx: ToolContext, reversible: boolean, external = false) => ({ summary, resource: ctx.deviceId ?? 'this PC', reversible, external });

/** The bubble cuts the name at this many characters (UseBubble.stepFrom). */
export const BUBBLE_NAME_MAX = 40;

/** The name the bubble shows: a split part adds its title – "Manager · Fix the cache" – so the person sees which part of the run
 *  holds the phone and gets their line (3.4.13); the title is cut first, the agent's name stays whole. */
export function bubbleName(name: string | undefined, title: string | undefined): string | undefined {
  const who = name?.trim() ? excerpt(name, BUBBLE_NAME_MAX) : undefined;
  if (!who || !title?.trim()) return who;
  const room = BUBBLE_NAME_MAX - who.length - 3;
  return room < 4 ? who : `${who} · ${excerpt(title, room)}`;
}

/** An agent unknown here (a linked PC's): no chat, and the bubble takes no line. */
export function phoneStep(ctx: ToolContext): PhoneStepOptions {
  let chat: string | undefined;
  const at = ctx.conversationId ?? ctx.split?.parentConversationId;
  // findOrCreateDirect makes the person's 1:1 with this agent when it does not exist yet.
  try {
    const theirs = at !== undefined && ownChats(ctx.services)?.theirs(at) === true;
    chat = (theirs ? findDirect : findOrCreateDirect)(ctx.services, HUMAN_ID, ctx.agent.id);
  } catch { /* no 1:1 here */ }
  // goes with the first phone-use minApp ≥ 0.3.49: the chat (an older app sends the line there) and findOrCreateDirect above
  const room = at ?? chat;
  // Two parts of one agent, or one agent in two chats, work side by side: each has a second screen of its own (second-screen.ts).
  // An agent of another company on this PC has none: how its own company is set (Secure mode, Trust AI) is not known here.
  const screen = ctx.fromCompany === undefined ? `${ctx.split?.splitId ?? ctx.agent?.id ?? ''}:${room ?? ''}` : undefined;
  return { signal: ctx.signal, screen, job: ctx.runId, agent: ctx.agent?.id, by: bubbleName(ctx.agent?.name, ctx.split?.title), ...(chat ? { chat } : {}), ...(room ? { room } : {}) };
}

/** A step that belongs to the screen the person holds: their own recorded touches, their lock, what their finger must do. */
export const personStep = (ctx: ToolContext): PhoneStepOptions => ({ ...phoneStep(ctx), screen: undefined });
