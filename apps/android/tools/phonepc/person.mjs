// The person at the phone of screen.mjs, by their own hands: a PIN and a finger, Full access as the app's page leads to it, writing in an
// app of theirs, the phone put away locked and dark, and taken up again. And what they would notice of an agent meanwhile.
// All of it goes through adb's user shell, as on a phone one buys. The screen is read with probe/Read.java: `uiautomator dump` suspends the
// phone's accessibility services while it looks, and Autark's phone use is one of them.
// Owns: those ways, and how each is seen. Never: what must hold while an agent works (screen.mjs says that); never prints a pairing code.

import path from 'node:path';
import { until } from './company.mjs';
import { adb, run, screenSize } from './emulator-page.mjs';
import { need } from './own-phone.mjs';
import { clip, sleep } from './stand-in.mjs';

const PIN = '2580'; // of this emulator alone
/** The two small apps of probe/: one the person writes in, one the agent opens. */
export const THEIRS = 'com.autark.probe.person', AGENTS = 'com.autark.probe.agent';
const READER = '/data/local/tmp/read.jar';
const SETUP = 'ShellSetup'; // the app's page "Full access"

/** A line in adb's user shell; finding nothing is an answer. */
export const mine = async (line, ms = 60_000) => String(await run(['shell', `${line}; true`], ms, { asShell: true })).replaceAll('\r', '').trim();
const key = (name) => mine(`input keyevent ${name}`);
const finger = async () => { await adb('emu', 'finger', 'touch', '1'); await sleep(400); await adb('emu', 'finger', 'remove', '1'); };
/** From one height of the screen to another, as shares of it. */
const swipes = async (from, to, ms) => {
  const [width, height] = await screenSize();
  await mine(`input swipe ${width >> 1} ${Math.round(height * from)} ${width >> 1} ${Math.round(height * to)} ${ms}`);
};
const of = (node, name) => new RegExp(` ${name}="([^"]*)"`).exec(node)?.[1] ?? '';
const says = (node, what) => what.test(of(node, 'text')) || what.test(of(node, 'content-desc'));
const middle = (node) => { const [left, top, right, bottom] = of(node, 'bounds').match(/\d+/g).map(Number); return `${(left + right) >> 1} ${(top + bottom) >> 1}`; };

export class Person {
  /** `phone`: the EmulatorPhone; `apps`: the folder probe/build.sh filled. */
  constructor({ phone, fact, apps }) { Object.assign(this, { phone, fact, apps, marks: 0 }); }

  // ---- the screen -------------------------------------------------------------------------------------------------------

  async nodes() { return (await mine(`CLASSPATH=${READER} app_process /data/local/tmp Read 2>/dev/null`)).match(/<node [^>]*>/g) ?? []; }
  async words() { return (await this.nodes()).map((node) => of(node, 'text') || of(node, 'content-desc')).filter(Boolean).join(' / '); }
  async sees(what, ms = 15_000) {
    try { return await until(async () => (await this.nodes()).find((node) => says(node, what)), (node) => typeof node === 'string', `${what} on the screen`, ms, 700); } catch (error) {
      throw new Error(`${error.message}; there stands: ${clip((await this.words()).replace(/\b\d{3} ?\d{3}\b/g, '……'), 400)}`);
    }
  }
  async taps(what, ms) {
    let node = await this.sees(what, ms);
    if (await this.uncovered()) node = await this.sees(what, ms); // the page may have moved a little as the picture went
    await mine(`input tap ${middle(node)}`);
  }
  /** Android's own start picture away from the screen; true: it was still there. On a busy machine it can lie over a page that is already drawn
   *  and has the focus, and the app's switches ignore a touch under another app's window, as they should: 1 of 61 taps was lost to it
   *  (27.12.2026). A person sees the picture and waits. One that never goes is said, and the tap tried all the same. */
  async uncovered() {
    const over = async () => await mine('dumpsys input | grep -cE "name=.*Splash Screen "') !== '0', from = Date.now();
    if (!await over()) return false;
    const went = await until(over, (still) => still === false, 'Android’s start picture to go', 20_000, 300).then(() => true, () => false);
    this.fact(`Android's start picture lay over the page before a tap; ${went ? `it was gone after ${Date.now() - from} ms` : 'it was still there after 20 s'}`);
    return true;
  }
  /** A row the app asked Android's settings to open at. Now and then they open somewhere below it, or at the top of their list: a person scrolls to it then, a little up first, then down. */
  async tapsRow(what) {
    const [width, height] = await screenSize();
    const row = async () => (await this.nodes()).find((node) => says(node, what));
    let there = await until(row, (node) => typeof node === 'string', `${what} on the screen`, 5000, 700).catch(() => undefined), swipes = 0;
    for (; !there && swipes < 40; swipes += 1) { // slowly, so that the list stands where the finger left it
      const [from, to] = swipes < 8 ? [0.35, 0.75] : [0.75, 0.35];
      await mine(`input swipe ${width >> 1} ${Math.round(height * from)} ${width >> 1} ${Math.round(height * to)} 900`); await sleep(700);
      there = await row();
    }
    if (swipes && there) this.fact(`Android's settings did not open at the row; ${what} came after ${swipes} swipes`);
    await this.taps(what, 3000);
  }
  /** The app in front of the person, by Android's own word. */
  async front() { return /topResumedActivity=.*? ([\w.]+\/[\w.$]+)/.exec(await mine('dumpsys activity activities'))?.[1] ?? 'none'; }
  /** The display that app is on, by Android's own list; undefined: on none. */
  async on(app) {
    const parts = (await mine('dumpsys activity activities')).split(/^\s*Display #(\d+) /m);
    const there = parts.findIndex((text, at) => at % 2 === 0 && at > 0 && new RegExp(`Hist +#\\d+: ActivityRecord\\{[^\\n]* ${app.replaceAll('.', '\\.')}/`).test(text));
    return there < 0 ? undefined : Number(parts[there - 1]);
  }
  comes(name, ms) { return until(() => this.front(), (front) => front.includes?.(name), `${name} in front`, ms, 700); }
  /** Home pressed, and the home screen there. The key's line returns before Android has gone home: an app opened meanwhile was in front for
   *  20 ms, then the home screen lay over it (24.12.2026). */
  async home() { await key('HOME'); await this.comes('launcher/', 60_000); }
  async keyboard() { const text = await mine('dumpsys input_method'); return (/mInputShown=(\w+)/.exec(text) ?? /mIsInputViewShown=(\w+)/.exec(text))?.[1] === 'true'; }

  // ---- once -------------------------------------------------------------------------------------------------------------

  /** Their two apps, a PIN and a finger; a phone that stays lit as long as nobody puts it away, and locks at once then. */
  async getsReady() {
    await adb('push', path.join(this.apps, 'read.jar'), READER); await mine(`chmod 444 ${READER}`);
    for (const app of ['person', 'agent']) await adb('install', '-r', path.join(this.apps, `${app}.apk`));
    await mine(['system screen_off_timeout 1800000', 'global stay_on_while_plugged_in 0', 'secure lock_screen_lock_after_timeout 0',
      'global window_animation_scale 0', 'global transition_animation_scale 0', 'secure show_ime_with_hard_keyboard 1', // the emulator has a hardware keyboard
      'global development_settings_enabled 1'].map((one) => `settings put ${one}`).join('; '));
    await until(() => this.nodes(), (nodes) => nodes.length > 0, 'the screen to be read', 60_000, 3000);
    await mine(`locksettings set-pin ${PIN}`);
    await mine('am start -a android.settings.FINGERPRINT_ENROLL'); await sleep(3000);
    for (let look = 0; !/"count":[1-9]/.test(await mine('dumpsys fingerprint')); look += 1) {
      need(look < 45, `no fingerprint was taken; there stands: ${clip(await this.words(), 400)}`);
      const nodes = await this.nodes();
      const button = nodes.find((node) => of(node, 'clickable') === 'true' && of(node, 'enabled') === 'true' && says(node, /^(I agree|Agree|More|Next|Start|Continue|OK|Yes, continue|Got it)$/i));
      if (nodes.some((node) => of(node, 'password') === 'true')) { await this.typesPin(); await sleep(2000); } else if (button) { await mine(`input tap ${middle(button)}`); await sleep(1500); } else { await finger(); await sleep(500); }
    }
    await this.home();
  }
  async typesPin() { await mine(`input text ${PIN}`); await sleep(400); await key('ENTER'); }
  /** Android's own page that asks who it is, answered; back come its words. On a busy emulator it stood there only after three seconds, and of
   *  the PIN typed before that a part was lost: the page stayed, and every step after it failed (25.12.2026). So it is waited for, and
   *  answered again while it stands (after a finger it did not know, its picture says "Try again"). Only that same page: Android asks each time
   *  in a new window, and a new one means that the app asked twice. '' when it does not come: then nothing is typed into whatever is there instead. */
  async proves(byFinger) {
    const words = async () => {
      const nodes = await this.nodes(); need(nodes.length, 'the screen could not be read');
      return nodes.some((node) => of(node, 'password') === 'true' || says(node, /^(PIN area|Fingerprint sensor|Try again)$/)) ? nodes.map((node) => of(node, 'text') || of(node, 'content-desc')).filter(Boolean).join(' / ') : '';
    };
    const asked = await until(words, (there) => typeof there === 'string' && there !== '', 'Android to ask who it is', 15_000, 700).catch(() => '');
    const windows = async () => (await mine('dumpsys window windows')).match(/Window\{\w+ u\d+ BiometricPrompt\}/g) ?? [], first = asked ? await windows() : [];
    for (let go = 1; asked; go += 1) {
      need(go === 1 || !first.length || (await windows()).every((one) => first.includes(one)), `the ${byFinger ? 'finger' : 'PIN'} was taken, and Android asks who it is a second time; there stands: ${clip(await this.words(), 400)}`);
      if (byFinger) await finger(); else { if (go > 1) await key('DEL '.repeat(8).trim()); await this.typesPin(); } // what is left of a try goes first
      if (await until(words, (there) => there === '', 'that page to go', 8000, 700).catch(() => 'still there') === '') { if (go > 1) this.fact(`Android's page took the ${byFinger ? 'finger' : 'PIN'} at try ${go}`); break; }
      need(go < 3, `the ${byFinger ? 'finger' : 'PIN'} was not taken three times; there stands: ${clip(await this.words(), 400)}`); // after five Android makes one wait
    }
    return asked;
  }

  /** Agents may work on this phone and use its screen; the phone's service for that is the one Android runs. */
  async letsAgentsUseIt() {
    const { phone } = this;
    await phone.openSettings();
    if ((await phone.agents()).on !== true) {
      await phone.letAgents(true); await sleep(3000);
      if ((await this.front()).includes('UseDisclosure')) await key('BACK');
    }
    const bound = async () => /Bound services:\{([\s\S]*?)\n\s*Enabled services:\{/.exec(await mine('dumpsys accessibility'))?.[1].includes('label=Use this phone');
    for (let go = 1; ; go += 1) {
      await phone.screenUse(true);
      try { await until(bound, (on) => on === true, 'Android to run Autark’s phone use', 20_000, 1000); break; } catch (error) { if (go === 2) throw error; await phone.screenUse(false); await sleep(1500); }
    }
    await until(() => phone.agents(), (state) => state?.on === true && state.screen === 'on', 'the app to say that agents may use its screen', 20_000);
  }

  /** "Turn on" on the page "Full access", and the finger once Android asks for it. A tap can get lost while Android's own interface
   *  stands still: the finger then met no question (25.12.2026, twice). A person taps again. */
  async turnsOn() {
    const asks = () => mine('dumpsys window windows | grep -c "BiometricPrompt}"');
    for (let go = 1; ; go += 1) {
      await this.taps(/^Turn on$/);
      try { await until(asks, (count) => Number(count) > 0, 'Android to ask for the finger after "Turn on"', 8000, 500); } catch (error) { if (go === 3) throw error; continue; }
      if (go > 1) this.fact(`"Turn on" of Full access: Android asked for the finger after tap ${go}, the one before got lost`);
      break;
    }
    await this.proves(true);
  }
  /** Settings › Meetings › Full access on this phone › Open, and there what the page asks for, once: Turn on with the finger, Wireless debugging, the pairing. */
  async givesFullAccess() {
    const { phone } = this, began = Date.now();
    await phone.openSettings('Full access on this phone', 'meetings');
    // other rows have an "Open" too: the one meant is marked by the words of its row
    await until(() => phone.page.eval(`(() => {
      const row = (el) => el.parentElement?.parentElement?.innerText ?? '';
      const el = [...document.querySelectorAll('button')].find((one) => one.textContent.trim() === 'Open' && row(one).includes('Full access on this phone') && !row(one).includes('Notification access'));
      el?.setAttribute('data-proof', 'full-access');
      return Boolean(el);
    })()`), (there) => there === true, 'Open beside "Full access on this phone"', 20_000);
    await phone.touch(() => phone.page.spot('[data-proof="full-access"]'), 'Open beside "Full access on this phone"');
    await this.comes(SETUP, 15_000);
    await this.turnsOn();
    await this.sees(/^Turn off$/, 15_000);
    await this.taps(/^Open Wireless debugging$/); await this.comes('com.android.settings/', 30_000); await sleep(2500);
    await this.tapsRow(/^Wireless debugging$/); await sleep(2000);
    const wireless = async () => await mine('settings get global adb_wifi_enabled') === '1';
    if (!await wireless()) { await this.taps(/^(Use wireless debugging|Off)$/); await sleep(2000); }
    for (let asks = 0; asks < 3 && !await wireless(); asks += 1) { // Android asks about this Wi-Fi
      const always = (await this.nodes()).find((node) => says(node, /^(Always allow|Remember choice)/));
      if (always) { await mine(`input tap ${middle(always)}`); await sleep(500); }
      await this.taps(/^(Allow|OK)$/i); await sleep(2500);
    }
    need(await wireless(), 'Wireless debugging did not go on');
    await this.taps(/^Pair device with pairing code$/); // Autark reads the code there itself, and leads back to its page
    await this.comes(SETUP, 90_000);
    await this.sees(/^It is on\.$/, 30_000);
    await sleep(6000); // time to switch Wireless debugging off again, which it needs no longer
    need(!await wireless(), 'Wireless debugging stayed on after the set-up');
    const helper = (await mine('ps -A -o USER,NAME')).split('\n').map((line) => line.trim().split(/\s+/)).find(([, name]) => name === 'autark_helper');
    need(helper?.[0] === 'shell', `the helper of Full access runs as ${helper?.[0] ?? 'nobody: it does not run'}`);
    await this.home();
    return Math.round((Date.now() - began) / 1000);
  }

  // ---- while an agent works ---------------------------------------------------------------------------------------------

  /** From here on `heard` tells what reached one of the two apps. */
  async listens() { this.mark = `mark-${++this.marks}-`; await mine(`log -p i -t PROBE ${this.mark}`); }
  /** The lines the app wrote since then, each beginning with the display it was on. */
  async heard(app) {
    const lines = (await mine('logcat -d -v brief -s PROBE:I')).split('\n').map((line) => line.replace(/^.*?\): /, '').trim());
    const from = lines.lastIndexOf(this.mark);
    need(from >= 0, 'the beginning is not in the log any more');
    return lines.slice(from + 1).filter((line) => line.startsWith(`${app} `)).map((line) => line.slice(app.length + 1));
  }
  /** At home, and the agent's app not running. */
  async goesHome() { await this.home(); await mine(`am force-stop ${AGENTS}`); await sleep(1500); }
  closes(app) { return mine(`am force-stop ${app}`); }
  /** Autark's app opened from the home screen. */
  async opens(app) {
    await mine(`am start -W --display 0 -f 0x10200000 -a android.intent.action.MAIN -c android.intent.category.LAUNCHER -n ${app}/com.teydralab.autark.android.MainActivity`);
    await this.comes(`${app}/`, 30_000); await sleep(1500);
  }
  /** Their own app in front, a word begun in its field, the keyboard open. */
  async beginsToWrite(word) {
    await mine(`am force-stop ${THEIRS}`); await this.listens();
    await mine(`am start -W -n ${THEIRS}/com.autark.probe.Main`); await sleep(1500);
    await this.taps(/^field hint$/);
    await until(() => this.keyboard(), (open) => open === true, 'the person’s keyboard', 15_000, 700);
    await this.writes(word); await this.wrote(word);
  }
  /** Keys as they come from a keyboard: Android gives them to whichever app has the focus. */
  writes(word) { return mine(`input text ${word}`); }
  wrote(text) { return until(() => this.heard('person'), (lines) => lines.findLast?.((line) => line.includes(' text=')) === `display=0 text=${text}`, `"${text}" in the person’s field`, 15_000, 700); }

  async locked() { return /deviceLocked=1/.test(await mine('dumpsys trust')); }
  async lit() { const [, one, two] = /mScreenState=(\w+)|mGlobalDisplayState=(\w+)/.exec(await mine('dumpsys display')) ?? []; return (one ?? two) === 'ON'; }
  async putsAway() {
    await key('HOME'); await key('SLEEP');
    await until(async () => await this.locked() && !await this.lit(), (away) => away === true, 'the phone to be locked and dark', 15_000, 700);
    await sleep(1500);
  }
  /** `work` while the phone lies there; what it did to the lock or the screen, looked at all the time. */
  async away(work) {
    const seen = new Set();
    let over = false;
    const watching = (async () => { while (!over) { if (!await this.locked()) seen.add('the lock opened'); if (await this.lit()) seen.add('the screen lit up'); await sleep(500); } })();
    try { await work(); } finally { over = true; await watching; }
    return [...seen];
  }
  async takesUp() {
    for (let go = 0; await this.locked(); go += 1) {
      need(go < 6, 'the PIN does not open the phone');
      if (!await this.lit()) { await key('WAKEUP'); await sleep(1200); }
      if (go % 2) await swipes(0.8, 0.25, 300); else await mine('wm dismiss-keyguard');
      await sleep(1500);
      await this.typesPin();
      await until(() => this.locked(), (locked) => locked === false, 'the lock to open', 4000, 500).catch(() => undefined);
    }
    await sleep(800);
  }
}

/** What another app on the phone gets when it asks for `line`: run as that app's own user. */
export const asAnotherApp = async (line) => {
  const uid = / uid:(\d+)/.exec(await mine(`cmd package list packages -U ${THEIRS}`))?.[1];
  need(Number(uid) >= 10_000, 'the other app has no user of its own');
  return String(await run(['shell', `su ${uid} sh -c '${line}' 2>&1; true`], 30_000, { asShell: true })).replaceAll('\r', '').trim();
};
