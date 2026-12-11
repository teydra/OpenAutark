// What every phone step carries about its run (owner 08.12.2026, the line typed in the phone bubble): the job, the agent's
// name for the bubble, and the person's 1:1 with that agent, so a line they type there reaches this agent – this PC picks
// the chat, never the phone.
// Owns: PhoneStepOptions from a tool's context. Never: talks to the phone or reads the chat.

import type { ToolContext } from '../tools/types.ts';
import type { PhoneStepOptions } from './driver.ts';
import { findOrCreateDirect } from '../chat/direct.ts';
import { HUMAN_ID } from '../../shared/ids.ts';

/** The bubble cuts the name at this many characters (UseBubble.stepFrom). */
export const BUBBLE_NAME_MAX = 40;

/** The name the bubble shows: a split part adds its title – "Manager · Fix the cache" – so the person sees which part of the run
 *  holds the phone and gets their line (3.4.13); the title is cut first, the agent's name stays whole. */
export function bubbleName(name: string | undefined, title: string | undefined): string | undefined {
  const who = name?.replace(/\s+/g, ' ').trim();
  const part = title?.replace(/\s+/g, ' ').trim();
  if (!who || !part) return who || undefined;
  const room = BUBBLE_NAME_MAX - who.length - 3;
  if (room < 4) return who;
  return `${who} · ${part.length > room ? `${part.slice(0, room - 1).trimEnd()}…` : part}`;
}

/** An agent unknown here (a linked PC's): no chat, and the bubble takes no line. */
export function phoneStep(ctx: ToolContext): PhoneStepOptions {
  let chat: string | undefined;
  // findOrCreateDirect makes the person's 1:1 with this agent when it does not exist yet.
  try { chat = findOrCreateDirect(ctx.services, HUMAN_ID, ctx.agent.id); } catch { /* no 1:1 here */ }
  // goes with the first phone-use minApp ≥ 0.3.49: the chat (an older app sends the line there) and findOrCreateDirect above
  return { signal: ctx.signal, job: ctx.runId, agent: ctx.agent?.id, by: bubbleName(ctx.agent?.name, ctx.split?.title), ...(chat ? { chat } : {}) };
}
