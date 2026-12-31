// What a unit test needs of stand-in.mjs (test/unit/scripts/phone-turns.test.ts); the proofs themselves are plain scripts.
export interface SeenTurn { at: number; ended: boolean; endedAt?: number | undefined }
/** The turns a sudden end of the app cut off; `ends`: from when to when each of those took. */
export function cutOff<T extends SeenTurn>(turns: readonly T[], ends?: readonly { from: number; to: number }[], keepsMs?: number): T[];
