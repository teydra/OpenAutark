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
  if (state.home.name || state.is === 'in') return 'home';
  if (state.joining?.proved) return 'connect';
  if (press) return press;
  if (state.joining || state.home.begin === 'connect') return 'connect';
  return state.home.begin === 'new' ? 'create' : 'who';
}

/** The folder belongs to a user without a company: no rail, no chats, no pane, and only the settings that are his. */
export const isHome = (stage: HomeStage): boolean => stage !== 'today' && !isUnknown(stage);
/** Whether there is a home here is not known: neither a company's things nor a question may show. */
export const isUnknown = (stage: HomeStage): boolean => stage === 'waiting' || stage === 'away';

export const NAME_MAX = 80;
/** What is saved: the name without spaces around it; nothing while there is none. */
export const typedName = (value: string): string | undefined => value.trim().slice(0, NAME_MAX).trim() || undefined;

/** A request to join a company runs: this folder may become that company, so no other is begun in it. */
export const companyWaits = (outgoing: Pick<RemoteOutgoing, 'status'> | null | undefined): boolean => outgoing?.status === 'waiting' || outgoing?.status === 'accepted';

/** The connect row's words: what it opens, or that the other company has not answered yet. */
export function connectLine(outgoing: Pick<RemoteOutgoing, 'status'> | null | undefined): string {
  return companyWaits(outgoing) ? 'Waiting for the company' : 'Enter its Company ID';
}
