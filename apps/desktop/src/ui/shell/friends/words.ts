// Every sentence of the People screen, its chat and its call, and which of them a state calls for (shared/model/friends.ts).
// A friend gets nothing but the chat, a device gets everything: so no sentence here speaks of a device that wants in.
// Owns: the words. Never: a state of its own, a call.

import type { Friend, Friends, FriendStop } from '../../../shared/model/friends.ts';

export const PEOPLE = 'People';
export const PEOPLE_LINE = 'Friends by My ID';
export const NOBODY = 'No friends here yet';
export const NOBODY_LINE = 'Add someone by their My ID. Then you can write to and call each other, straight from device to device.';
export const ADD = 'Add by My ID';
export const ADD_LINE = 'Type the 9 digits from their menu, or scan their code.';
export const SAFE_LINE = 'A friend can write to you and call you, nothing else.';
export const LINK_FIELD = 'Their My ID';
export const SHOW_CODE = 'Show my code';
export const CODE_LINE = 'Your friend scans this in their Autark app, under People. No digits needed.';
export const CODE_FAILED = 'The code is not here right now.';
export const COPY_LINK = 'Copy the link instead';
export const LINK_COPIED = 'Copied. Send it to your friend and to nobody else.';
export const NO_ID = 'You need a My ID first. Open the menu with your name and set it up there.';

export const TELL_DIGITS = 'Tell your friend these 4 digits';
export const TELL_LINE = 'Call them or meet them. They type the digits on their device.';
export const SCANNED_LINE = 'Your friend’s device is checking the code.';
export const ASKING_TITLE = 'Somebody wants to be your friend';
export const ASKING_LINE = 'Ask them for the 4 digits on their screen and type them here.';
export const ASKING_SAFE = 'As a friend they can write to you and call you, nothing else. Not someone you know? Tap Decline.';
export const TAP_LINE = 'They opened the link you copied. The name comes from their device.';
export const DIGITS_LABEL = 'The 4 digits on their screen';
export const LATE = 'That took too long. Ask them to try again.';
export const ENDED = 'They are not waiting any more.';

/** Who asks, as far as it is known: a name only with a copied link, and then only as their device gives it. */
export const asksTitle = (name?: string): string => (name ? `${name} wants to be your friend` : ASKING_TITLE);
export const added = (name: string): string => `${name} was added.`;

const tries = (left: number): string => `${left} ${left === 1 ? 'try' : 'tries'} left.`;
/** After four digits that were not theirs. With no try left the way on is the code, which needs no digits. */
export const wrongLine = (left: number): string => left > 0
  ? `That did not match. Ask them for the digits again. ${tries(left)}`
  : 'That did not match three times. Show them your code to scan instead.';

/** Why a question of this device came to nothing. `scans`: this device has a camera for their code. */
export function stopLine(stop: FriendStop, scans: boolean): string {
  switch (stop) {
    case 'silent': return 'Nothing answered. Ask them to open Autark and check the number.';
    case 'late': return 'The digits were not typed in time. Try again.';
    case 'wrong': return `The digits did not match three times. ${scans ? 'Scan their code' : 'Show them your code to scan'} instead.`;
    case 'declined': return 'They declined.';
    case 'busy': return 'Somebody else is asking them right now. Try again in a minute.';
    case 'own': return 'That is your own My ID. Type your friend’s.';
    case 'ended': return 'That ended before it was done. Try again.';
  }
}

// The chat
export const FIRST_LINE = (name: string): string => `Write the first line to ${name}.`;
export const WRITE_TO = (name: string): string => `Write to ${name}`;
export const NOT_SENT = 'Not sent. Try again';
export const WAITS = 'On its way';
export const REMOVE = 'Remove friend';
export const removeTitle = (name: string): string => `Remove ${name}?`;
export const REMOVE_BODY = 'You can no longer write to or call each other. To be friends again, one of you adds the other anew.';
export const OLDER = 'Older messages';

/** The line under a name in the list. */
export const lastLine = (friend: Friend): string => friend.last
  ? `${friend.last.mine ? 'You: ' : ''}${friend.last.text.replace(/\s+/g, ' ').trim()}` : 'No messages yet';

/** The small hint at People in the menu, and what the dot on the profile button says aloud. */
export function newsLine(state: Friends | null): string | undefined {
  if (!state) return undefined;
  if (state.asking) return 'Request';
  const unread = state.friends.reduce((sum, friend) => sum + (friend.unread ?? 0), 0);
  return unread ? `${unread > 99 ? '99+' : unread} new` : undefined;
}

// The call
export const CALLING = 'Calling…';
export const CONNECTING = 'Connecting…';
export const WEAK = 'Reconnecting…';
export const CALLS_YOU = 'is calling you';
export const BLOCKED = 'Your two networks block a direct call. Use Wi-Fi or switch on a PC.';
export const NOT_REACHABLE = 'Not reachable';
export const BUSY = 'Busy in another call';
export const BROKE = 'The connection broke off.';
export const CALL_ENDED = 'Call ended';
export const ELSEWHERE = 'Answered on another device.';
export const declinedLine = (name: string): string => `${name} declined.`;
export const missedLine = (name: string): string => `Missed call from ${name}`;
export const IN_CALL = 'You are in another call. End it first.';
