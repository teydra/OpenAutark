// Owns: what Autark Control, the add-on that never changes, has to hold for the app: a field that refuses accessibility's text and Enter
// gets both as from a keyboard, but never the same app's field on another screen; the app learns where each character of a text stands; the
// notifications on now reach the app however large they are together; an app that its person stopped in Android's settings stays stopped
// until they open it.
// Never: how control gets onto the phone (control-by-taps.mjs), or what the switch says (switch.mjs, whose steps these are).
import path from 'node:path';
import { adb, APP, look, shell } from './emulator-page.mjs';
import { HAND } from './emulator-phone.mjs';
import { sleep } from './stand-in.mjs';

const FIELD = 'com.autark.probe.stubborn', TAG = 'stubborn'; // probe/Main.java
const FIRST = 'left by the agent', THEN = ' and more';
const STOPPED_MS = 75_000; // the add-on looks every 30 s whether it may bind the app

/** The agent's steps for that field; nothing for another tag. */
export function stubbornPlan({ device, tag, results }) {
  if (!tag?.startsWith(TAG)) return undefined;
  const [, x, y] = /@(\d+),(\d+)/.exec(String(results[1]).split(/\\n|\n/).find((line) => /field hint|EditText/.test(line)) ?? '') ?? [];
  const call = (name, args, gives = /^(?![\s\S]*did not take)/) => ({ tool: /tools.?.?call$/, args: { name, args: { ...args, device } }, gives });
  const act = (args) => call('phone.act', args);
  return [
    call('phone.open', { package: FIELD, screen: 'main' }), call('phone.ui_tree', {}, /field hint|EditText/),
    act({ action: 'tap', x: Number(x), y: Number(y) }), act({ action: 'type', value: FIRST }), act({ action: 'type', value: THEN }),
    act({ action: 'press', key: 'enter' }), act({ action: 'press', key: 'enter' }),
  ];
}

export async function typesAsAKeyboard({ phone, turn, fact }) {
  await adb('install', '-r', path.join(path.dirname(phone.apk), 'probe', 'stubborn.apk'));
  const { results, wrong } = await turn(TAG);
  await phone.picture('typed-as-a-keyboard');
  const lines = (await look(`logcat -d -s PROBE:I | grep '${TAG} display='`)).split('\n').map((line) => line.replace(/^.*?display=\d+ /, ''));
  const has = (line) => { if (!lines.includes(line)) throw new Error(`the field never said "${line}": ${lines.join('; ')} | the steps gave ${results.join(' | ').slice(0, 900)}`); };
  has('refused action=text'); has(`text=${FIRST}`); has(`text=${FIRST}${THEN}`);
  has('refused action=enter'); has('enter action=3 key=false');
  if (!lines.some((line) => /^enter action=\d+ key=true$/.test(line))) has('enter action=(any) key=true'); // the number beside a key differs: 0 before, the field's own on Android 16
  if (wrong.length) throw new Error(`steps ${wrong.join()} did not give what they should: ${results.join(' | ').slice(0, 900)}`);
  fact(`a field that refuses accessibility's text and Enter: both came as from a keyboard, the second words behind the first, Enter once as its Search and once as the key (${lines.filter((line) => /^(refused|text=|enter)/.test(line)).join('; ')})`);
  await placesOfLetters({ phone, fact, count: FIRST.length + THEN.length });
  await notThePersonsField({ phone, fact });
}

async function placesOfLetters({ phone, fact, count }) {
  const answer = await phone.tell('letters');
  const [of, places, first, last] = answer.split(' ').map(Number);
  if (of !== count || places !== count || !(last > first)) throw new Error(`${count} characters stand in the field, the app was told "${answer}"`);
  fact(`where each of the field's ${count} characters stands reached the app: the first at ${first}, the last at ${last}`);
}

/** The same app on two screens, both fields empty: words for the field on the phone's own screen while the other has the keyboard. */
async function notThePersonsField({ phone, fact }) {
  const start = (display) => shell(`am start -W --display ${display} -f 0x18000000 -n ${FIELD}/com.autark.probe.Main`); // a new task each
  const displays = async () => [...(await shell('dumpsys display')).matchAll(/mDisplayId=(\d+)/g)].map((match) => Number(match[1]));
  const told = async () => (await look(`logcat -d -s PROBE:I | grep '${TAG} display='`)).split('\n').filter(Boolean).map((line) => line.replace(/^.*? display=/, ''));
  const said = async () => (await told()).filter((line) => line.includes(' text='));
  const last = async (display, what) => (await told()).findLast((line) => line.startsWith(`${display} ${what}`))?.slice(`${display} ${what}`.length);
  const type = (text) => phone.tell('keyboard', { app: FIELD, text });
  let taps = 0;
  const focus = async (display) => { // on the field itself: a tap on the status bar does not bring the keyboard to that screen
    await phone.until(() => last(display, 'field at='), Boolean, `the field's place on screen ${display}`, 10_000);
    let tapped = 0; // the field may have its place before its window takes a finger
    await phone.until(async () => {
      const has = `${await last(display, 'focus=')} ${await last(display, 'field focused=')}`;
      if (has !== 'true true' && Date.now() - tapped > 2500) {
        await shell(`input -d ${display} tap ${(await last(display, 'field at=')).replace(',', ' ')}`);
        tapped = Date.now(); taps++;
      }
      return has;
    }, (has) => has === 'true true', `the field on screen ${display} to have the keyboard`, 20_000)
      .catch(async (error) => { throw new Error(`${error.message}; ${taps} taps in all: ${await where()}`); });
    await sleep(1500); // Android connects its keyboard after that
  };
  const where = async () => `${(await said()).join('; ') || 'no field changed'} | ${(await told()).slice(-14).join('; ')} | ${(await look("dumpsys window displays | grep -E 'mTopFocusedDisplayId|mCurrentFocus='").catch(() => '')).replace(/\s+/g, ' ')}`;
  // Android shows this second screen as a window at the top left of the first, half its size, and that window takes the taps on it: it stays left of the field.
  await shell(`am force-stop ${FIELD}; logcat -c; settings put global overlay_display_devices 360x640/160`);
  try {
    const other = await phone.until(async () => (await displays()).find((id) => id > 0), Boolean, 'the second screen', 20_000);
    await start(0); await start(other);
    await focus(other);
    const refused = await type('for the agent');
    if (refused !== 'refused' || (await said()).length) throw new Error(`the keyboard was on screen ${other} and words for screen 0 were ${refused}: ${await where()}`);
    await focus(0);
    const written = await type('for the agent'), lines = await said();
    if (written !== 'written' || lines.join() !== '0 text=for the agent') throw new Error(`with the keyboard on screen 0 the words were ${written}: ${await where()}`);
    fact(`the same app on two screens, both fields empty: words for one were refused while the other (screen ${other}) had the keyboard, and went in once it was back; ${taps} taps for the two fields`);
  } finally { await shell(`settings delete global overlay_display_devices; am force-stop ${FIELD}`); }
}

/** The notifications are there before the add-on may hear them, so the app has to fetch them; the PC then knows the calling app. */
export async function hearsNotices({ pc, until, fact }) {
  const ears = `${HAND}/com.teydralab.autark.hand.Ears`, calling = async () => (await pc.call('appCalls.list')).apps.find((one) => one.app === FIELD);
  if (await calling()) throw new Error('the PC knew the calling app before, so this proves nothing');
  await shell(`pm grant ${FIELD} android.permission.POST_NOTIFICATIONS; logcat -c; am start -S -n ${FIELD}/com.autark.probe.Main --ez notices true`);
  const count = async () => Number(await look(`dumpsys notification --noredact | grep -c 'NotificationRecord(.*pkg=${FIELD} '`));
  const there = await until(count, (many) => many >= 11, 'the eleven notifications', 20_000);
  await shell(`cmd notification allow_listener ${ears}`);
  try {
    const app = await until(calling, Boolean, 'the PC to hear of the call that was on already', 60_000);
    const refused = await look("logcat -d | grep -E 'TransactionTooLarge|FAILED BINDER TRANSACTION|AutarkHand: not told'");
    fact(`${there} notifications with 1.5 MB together, there before the add-on could hear: the app read them one by one and the PC knows the call of "${app.label}"; refused as too large: ${refused ? refused.split('\n').length : 'none'}`);
  } finally { await shell(`cmd notification disallow_listener ${ears}; am force-stop ${FIELD}`); }
}

export async function staysStopped({ phone, fact }) {
  const runs = () => look(`pidof ${APP}`), from = Date.now();
  if (!await runs()) throw new Error('the app did not run before the stop, so the stop proves nothing');
  phone.page?.close(); phone.page = undefined;
  await shell(`am force-stop ${APP}`);
  while (Date.now() - from < STOPPED_MS) {
    const back = await runs();
    if (back) throw new Error(`the app runs again ${Math.round((Date.now() - from) / 1000)} s after its person stopped it (${back})`);
    await sleep(1000);
  }
  if (!await phone.serviceOn()) throw new Error('Android’s switch for the add-on went off with the app');
  fact(`stopped in Android's settings, the app stayed off for ${STOPPED_MS / 1000} s with the add-on's switch still on`);
}
