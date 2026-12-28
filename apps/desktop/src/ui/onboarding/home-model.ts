// What a device without a company shows, told from what My ID says of it and never from a stored step: first who uses the
// device, then the user's name or the connection to the other device, and once there is a user the menu without a company.
// A start in the middle therefore opens the same screen again. A folder that is a company and a version without homes show
// today's choice card. A My ID that gives no answer says neither: the window offers to ask again, and nothing is begun.
// Owns: these rules. Never: reads signals, calls the runtime or renders (home.ts, HomeCards.tsx, HomeMenu.tsx).

import type { MyId } from '../../shared/model/my-id.ts';
import type { RemoteOutgoing } from '../../shared/model/remote.ts';

/** 'waiting': not answered yet. 'away': the question failed. 'today': no home here. The others are the home's screens. */
export type HomeStage = 'waiting' | 'away' | 'today' | 'who' | 'create' | 'connect' | 'home';
/** What the person pressed in this window; it stands over what the device remembers, but not over a request that is proved. */
export type HomePress = 'who' | 'create' | 'connect';

export function homeStage(on: boolean, state: MyId | null, unread: boolean, press?: HomePress): HomeStage {
  if (!on) return 'today';
  if (!state) return unread ? 'away' : 'waiting';
  if (!state.home) return 'today';
  if (state.home.needsName) return 'create';
  if (state.home.name || state.is === 'in') return 'home';
  if (state.joining?.proved) return 'connect';
  if (press) return press;
  if (state.joining || state.home.begin === 'connect') return 'connect';
  return state.home.begin === 'new' ? 'create' : 'who';
}

/** A pending join is not confirmation, and a user linked without choosing New company stays at home. */
export function resumeSetup(state: MyId | null, known: boolean, holds?: JoinHolds): boolean {
  return known && !holds && state?.is === 'in' && state.home?.setup === true && !state.home.needsName;
}

/** The folder belongs to a user without a company: no rail, no chats, no pane, and only the settings that are his. */
export const isHome = (stage: HomeStage): boolean => stage !== 'today' && !isUnknown(stage);
/** Whether there is a home here is not known: neither a company's things nor a question may show. */
export const isUnknown = (stage: HomeStage): boolean => stage === 'waiting' || stage === 'away';

export const NAME_MAX = 80;
/** What is saved: the name without spaces around it; nothing while there is none. */
export const typedName = (value: string): string | undefined => value.trim().slice(0, NAME_MAX).trim() || undefined;

type Asked = Pick<RemoteOutgoing, 'status'> | null | undefined;
/**
 * A request to join a company holds this folder: it may become that company, so no other is begun in it. 'starts': it still
 * looks for the company, and there is nothing to cancel yet. 'open': it can be cancelled. 'joins': that company said yes.
 */
export type JoinHolds = 'starts' | 'open' | 'joins';

export function joinHolds(outgoing: Asked, starts: boolean): JoinHolds | undefined {
  if (outgoing?.status === 'accepted') return 'joins';
  if (outgoing?.status === 'waiting' || outgoing?.status === 'confirm') return 'open';
  return starts ? 'starts' : undefined;
}

/** What stands in the place of "New company" then. */
export const HOLDS_LINE: Record<JoinHolds, string> = {
  starts: 'Autark is still looking for the company you want to join.',
  open: 'You asked to join a company. Cancel that first.',
  joins: 'This device is joining the company. It opens in a moment.',
};

/** The connect row's words: what it opens, or how the request stands. */
export function connectLine(outgoing: Asked, starts: boolean): string {
  switch (joinHolds(outgoing, starts)) {
    case 'starts': return 'Looking for the company';
    case 'open': return outgoing?.status === 'confirm' ? 'Waiting for your yes' : 'Waiting for the company';
    case 'joins': return 'Joining the company';
    default: return 'Enter its Company ID';
  }
}
