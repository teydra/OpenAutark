// Takes a guest into a Google Meet with the app's own steps (src/main/meeting-steps.ts), so the rig knows the page's words
// from the same place as the app and ends at once, with Meet's words, when Meet turns the guest away. And out again.
import { MEETING_WORDS, ROBOT, lookAtMeeting, pressInMeeting } from '../../../src/main/meeting-steps.ts';

/** Ends when `name` is in the meeting; somebody there has `patience` ms to let them in. */
export async function joinMeet(page, link, name, { patience = 240_000, say = () => undefined } = {}) {
  const look = `(${lookAtMeeting})(${[MEETING_WORDS.meet, ROBOT, name, false].map((one) => JSON.stringify(one)).join(',')})`;
  await page.goto(link);
  const until = Date.now() + patience;
  for (let last; Date.now() < until; await page.waitForTimeout(1_000)) {
    const seen = await page.evaluate(look).catch(() => null); // null: between two pages
    if (!seen) continue;
    if (seen.phase === 'in') return;
    if (seen.phase !== 'joining' && seen.phase !== 'waiting') throw new Error(`Meet did not take ${name} in: ${seen.phase}, "${seen.words}"`);
    if (seen.phase !== last) say(name, seen.phase === 'waiting' ? 'waits to be let in' : 'is at the door');
    last = seen.phase;
  }
  throw new Error(`Nobody let ${name} into the Meet within ${patience / 1000} s`);
}

/** Out by Meet's own button: a guest whose browser only closes stays in the picture for a while, and the next pair would meet them. */
export async function leaveMeet(page) {
  const { leave, confirm } = MEETING_WORDS.meet;
  const pressed = await page.evaluate(`(${pressInMeeting})(${JSON.stringify(leave)})`).catch(() => false);
  await page.waitForTimeout(1_000);
  await page.evaluate(`(${pressInMeeting})(${JSON.stringify(confirm)})`).catch(() => false);
  await page.waitForTimeout(1_000);
  return pressed;
}
