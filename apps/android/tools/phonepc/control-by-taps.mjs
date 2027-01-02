// Owns: the whole way to phone control as a person walks it, by taps alone: the switch on the app's page, its notice, the one time Android is
// allowed to install, Autark Control fetched by the app and installed, Android's switch refused, unlocked in App info and on, notification access
// looked at and skipped, the microphone, and that access on later from Settings.
// The app is built with this machine's address and the add-on's checksum in it (phone-pc.yml, "The APK"); the first file it gets is a wrong
// one. Never: settings written by adb in the person's place – screenUse (emulator-phone.mjs) does that for the proofs of other things.
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { adb, APP, look, shell } from './emulator-page.mjs';
import { FRONT, HAND } from './emulator-phone.mjs';
import { sleep } from './stand-in.mjs';

const PORT = 47931, NAME = 'Autark Control'; // the port stands in phone-pc.yml too

export async function controlByTaps(phone) {
  const { until, fact } = phone;
  const file = readFileSync(path.join(path.dirname(phone.apk), 'hand.apk')), wrong = Buffer.from(file);
  wrong[wrong.length >> 1] ^= 1;
  let asked = 0;
  const server = createServer((_, answer) => { const body = asked++ ? file : wrong; answer.writeHead(200, { 'content-length': body.length }).end(body); });
  await new Promise((resolve, reject) => { server.once('error', reject).listen(PORT, '127.0.0.1', resolve); });

  const seen = async () => phone.words(await phone.onScreen());
  const says = (words, ms = 40_000) => until(seen, (all) => typeof all === 'string' && all.includes(words), `"${words}" on the screen`, ms, 1000);
  const front = (part, ms = 40_000) => until(() => look(FRONT), (line) => typeof line === 'string' && line.includes(part), `${part} in front`, ms, 1000);
  /** Back out of Android's settings; one Back too many would leave the app. */
  const back = async () => {
    for (let n = 0; n < 6 && !(await look(FRONT)).includes(`${APP}/`); n++) { await shell('input keyevent BACK'); await sleep(2000); }
    await front(`${APP}/`, 5000);
  };
  /** Android's switch for the add-on, from the guide's button to the way back; whether it is on. */
  const flip = async (button, name) => {
    await phone.pressText(button);
    await phone.pressText(NAME);
    await sleep(2500);
    await phone.picture(`control-${name}`);
    const refused = /denied access|Restricted setting/i.test(await seen());
    if (!refused) {
      await phone.pressText(`Use ${NAME}`);
      await phone.pressText('Allow');
      await until(() => phone.serviceOn(), Boolean, 'Android’s switch to be on', 20_000, 1000);
    }
    await back();
    return !refused;
  };

  /** Android's own question, with the bubble beside it: tapped once it stands still. A tap it lets fall is counted, for the fact and the picture. */
  const answered = async (yes) => {
    const asks = 'GrantPermissionsActivity';
    await front(asks); await sleep(4000); await phone.picture('control-question');
    for (let taps = 1; ; taps++) {
      await phone.pressText(yes);
      try { await until(() => look(FRONT), (line) => typeof line === 'string' && line.includes('Resumed') && !line.includes(asks), 'the question to go', 12_000, 1000); return taps; } catch (error) { await phone.picture(`control-question-tap-${taps}`); if (taps === 3) throw error; }
    }
  };

  try {
    await adb('reverse', `tcp:${PORT}`, `tcp:${PORT}`);
    await shell(`pm grant ${APP} android.permission.RECORD_AUDIO`); // as somebody has it who talks to the app; the guide then asks for the add-on too
    await phone.letAgents(true);
    await front('UseDisclosure');
    await says('Agree and continue'); await phone.picture('control-notice');
    await phone.pressText('Agree and continue');

    await says(`Add ${NAME}`); await phone.picture('control-may-install');
    await phone.pressText('Open the setting');
    await phone.pressText('Allow from this source'); await sleep(2000); // Android may end the app here; it comes back to the same step
    await back();

    await says('The file that arrived is not the right one, so nothing was installed.', 90_000); await phone.picture('control-wrong-file');
    if ((await shell(`pm list packages ${HAND}`)).includes(HAND)) throw new Error('a file with another checksum was installed');
    await phone.pressText('Try again');
    await front('packageinstaller', 90_000); await sleep(1500); await phone.picture('control-install');
    await phone.pressText('Install');

    await says(`Switch on ${NAME}`, 90_000); await phone.picture('control-switch');
    // An app that adb installed may hand on a free switch; on a person's phone, with Autark from the browser, it is locked (30.12.2026, Android 16).
    await shell(`appops set ${HAND} ACCESS_RESTRICTED_SETTINGS deny`);
    if (await flip('Open the list', 'first-try')) throw new Error('Android was to refuse the switch first, and took it');
    await says('Did Android refuse?'); await phone.picture('control-refused');
    await phone.pressText('Open App info');
    await phone.press(await until(async () => phone.middles(await phone.onScreen(), 'content-desc="More options"')[0], (at) => at?.x > 0, 'the three dots of App info', 40_000, 1000));
    await phone.pressText('Allow restricted settings'); await sleep(2000);
    await back();
    await says('Turn it on now'); await phone.picture('control-unlocked');
    if (!await flip('Turn it on now', 'second-try')) throw new Error('Android still refuses the switch after "Allow restricted settings"');

    await says('Let it notice calls'); await phone.picture('control-calls');
    await phone.pressText('Open the setting');
    await says('Allow notification access'); await phone.picture('control-calls-android'); // the add-on's own page, not the list of all apps
    await back();
    await says('Let it notice calls'); // back without it: still the same question
    await phone.pressText('Skip');

    await says('Let it hear you'); await phone.picture('control-hear');
    await phone.pressText('Continue');
    const taps = await answered('While using the app');
    const hears = await look(`dumpsys package ${HAND} | grep 'RECORD_AUDIO: granted'`);
    if (!/granted=true/.test(hears)) throw new Error(`${NAME} has no microphone after the yes: ${hears}`);
    fact(`by taps alone: the app refused a wrong file, fetched and installed ${NAME} (${file.length} bytes), Android refused the switch once and took it after "Allow restricted settings", the microphone's question took ${taps === 1 ? 'the first tap' : `${taps} taps`} with the bubble on the screen`);
    await phone.battery(); // the one question that follows, now that agents reach this phone
    await phone.openSettings(); await phone.picture('control-done');
    if (phone.withPage) {
      await phone.tap('button', 'Open Android settings');
      await phone.pressText('Allow notification access'); await phone.pressText('Allow');
      await until(() => shell('settings get secure enabled_notification_listeners'), (on) => typeof on === 'string' && on.includes(HAND), 'notification access to be on', 20_000, 1000);
      await back(); await sleep(1500); await phone.picture('control-calls-later');
      if (!(await shell(`pm list packages ${HAND}`)).includes(HAND)) throw new Error(`${NAME} is gone`);
      fact('notification access: skipped in the guide, then switched on from Settings, Devices, without another install');
    }
  } catch (error) {
    await phone.picture('control-stopped'); throw error;
  } finally {
    server.close(); server.closeAllConnections();
    await adb('reverse', '--remove', `tcp:${PORT}`).catch(() => undefined);
  }
}
