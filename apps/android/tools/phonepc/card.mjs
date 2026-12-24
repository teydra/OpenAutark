// The emulator's sound card, watched: it dies when Android has much to draw, gives exact zeros from then on, and stays dead for as long as
// anybody keeps it open. Android's driver says so itself, in lines that no app causes ("pcm_readi was late delivering frames", 16 ms each).
// Owns: whether the card lived during a piece of work, and doing that work again when it did not. Never: judges a recording – zeros while the
// card lived are the app's or Android's own. A real phone has no such card: withoutCard() just does the work.

import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { clip, sleep } from './stand-in.mjs';

const DRIVER = 'android.hardware.audio@7.1-impl.ranchu', HOLDER = 'MICPROBE', DEAD = 60; // so many late lines, about a second of zeros

export const withoutCard = () => ({ onLiving: (_what, work) => work(), dead: () => false, stop: () => undefined });

export function soundCard({ log, fact }) {
  const late = []; // when, by this machine's clock
  let holds = false, turned = Date.now(), child, over = false;
  const watch = () => {
    if (over) return;
    child = spawn('adb', ['logcat', '-s', `${HOLDER}:I`, `${DRIVER}:D`], { stdio: ['ignore', 'pipe', 'ignore'] });
    createInterface({ input: child.stdout }).on('line', (line) => {
      if (line.includes('late delivering')) late.push(Date.now());
      else if (/HOLDS|LOST/.test(line)) { holds = line.includes('HOLDS'); turned = Date.now(); log(`the emulator's sound card: ${line.slice(line.indexOf(HOLDER))}`); }
    });
    child.on('exit', () => { setTimeout(watch, 500); });
  };
  watch();
  const lateSince = (from) => late.filter((at) => at >= from).length;
  let mark = Date.now();
  const alive = async () => {
    for (const end = Date.now() + 240_000; Date.now() < end; await sleep(500)) if (holds && Date.now() - turned > 3500 && lateSince(Date.now() - 4000) < 3) return;
    throw new Error('THE SETUP, NOT THE APP: the emulator’s sound card did not come alive in 4 minutes');
  };
  const dead = () => lateSince(mark) > DEAD;
  /** `work` on a card that lived from its beginning to its end; what a dead card spoiled is ended (`end`), set up anew (`begin`) and done again. */
  const onLiving = async (what, work, { end = async () => undefined, begin = async () => undefined } = {}, tries = 8) => {
    const finish = () => end().catch((error) => log(`ending what the dead card spoiled: ${clip(error.message, 200)}`));
    for (let go = 1; ; go += 1) {
      await alive().catch(async (error) => { await finish(); throw error; }); mark = Date.now();
      let result, failed;
      try {
        if (go > 1) await begin();
        if (!dead()) result = await work();
      } catch (error) { failed = error; }
      await sleep(300);
      if (!dead()) { if (failed) throw failed; fact(`${what}: the emulator's sound card lived throughout (${lateSince(mark)} late lines), try ${go}`); return result; }
      log(`${what}: the emulator's sound card died (${lateSince(mark)} late lines), try ${go} says nothing${failed ? ` (${clip(failed.message, 200)})` : ''}`);
      await finish(); // after the last try too: what stays open keeps the card dead for the next step
      if (go === tries) throw new Error(`THE SETUP, NOT THE APP: the emulator’s sound card died in each of ${tries} tries of "${what}"`);
    }
  };
  return { onLiving, dead, stop: () => { over = true; child?.kill(); } };
}
