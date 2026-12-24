// When a resting finger counts as a long press.
// A tap must not become one because the page was busy (23.12.2026, measured in Chrome: the page worked for 520 ms, and a 60 ms tap on
// Send opened its "Send as important" menu, 8 times of 8; the message stayed unsent): while a page works, the finger's "up" waits outside
// it, and a timer that ran out in the meantime is called first. So the time runs in two parts, and the second begins only when the page
// has its hands free: an "up" that was waiting comes in during it and ends the press. Was the page busy again in the second part (its
// timer came late), that part begins once more, up to three times: each is one more chance for the "up", and on a page that stays busy
// a finger that really rests is still heard.
// Owns: that time. Never: what a long press does, nor what else ends one (a finger that moves: the caller's).

export const LONG_PRESS_MS = 500;
/** The last part of it: long enough for a waiting "up" to reach the page. */
const LAST_PART_MS = 100;
/** A timer this much late says that the page was busy. */
const LATE_MS = 50;
const AGAIN_AT_MOST = 3;

/** Calls `held` once the finger has rested; gives what the finger's "up" calls to end the wait. */
export function longPress(held: () => void): () => void {
  let timer: ReturnType<typeof setTimeout>, again = 0;
  const lastPart = () => {
    const due = Date.now() + LAST_PART_MS;
    timer = setTimeout(() => (Date.now() - due > LATE_MS && (again += 1) <= AGAIN_AT_MOST ? lastPart() : held()), LAST_PART_MS);
  };
  timer = setTimeout(lastPart, LONG_PRESS_MS - LAST_PART_MS);
  return () => clearTimeout(timer);
}
