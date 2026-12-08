// Owns: the English words for a mid-turn receipt. Never decides whether a line was taken.

import type { MidTurnState } from '../../shared/model/mid-turn.ts';

export const MID_TURN_TEXT: Record<MidTurnState, string> = {
  pending: 'being taken in',
  taken: '✓ taken in',
  next: 'up next',
};
