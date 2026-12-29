// The emulator with ears and a mouth, for voice.mjs: OnAndroid (own-phone.mjs) holds the company alone, and this one speaks to it and
// listens at its loudspeaker, with a person's taps between: the microphone in the composer, Call, Hang up. SpokenToJoined is the same
// phone as the second PC of a company, joined as in join.mjs.
// The sound goes in and out through Android's own mixer (phone-sound.mjs), not through the emulator's sound card.
// For "Hey Autark" it is locked with a PIN and dark, as it lies on a table.
// Owns: those taps, the lock, the playing and the recording. Never: what must hold after them (voice.mjs says that).

import { writeFileSync } from 'node:fs';
import path from 'node:path';

import { until } from './company.mjs';
import { adb, APP, look, quoted, shell } from './emulator-page.mjs';
import { EmulatorPhone, PRIVATE } from './emulator-phone.mjs';
import { need, OnAndroid } from './own-phone.mjs';
import { PhoneSound } from './phone-sound.mjs';
import { clip, sleep } from './stand-in.mjs';

const PIN = '1234';
const HANG_UP = 'button.call-control.hang-up'; // the call page's own: the chat's header under it has an "End voice" as well

export class SpokenTo extends OnAndroid {
  /** `soundJar`: voice/PhoneSound.java, built (voice/kit.sh). */
  constructor({ soundJar, ...rest }) { super(rest); this.soundJar = soundJar; this.sound = new PhoneSound(); }
  /** `service`, `judge`: the stand-ins beside the model, which the phone reaches at the same port numbers. */
  async begin(part, model, service, judge) {
    await super.begin(part, model);
    await this.hears(part, service, judge);
  }
  async hears(part, service, judge) {
    this.service = service;
    await shell(`pm grant ${APP} android.permission.RECORD_AUDIO`);
    for (const { port } of [service, judge]) await adb('reverse', `tcp:${port}`, `tcp:${port}`);
    await part('the phone’s microphone and loudspeaker lead here', () => this.sound.open(this.soundJar), true);
  }

  /** A call as the person on this phone: over the link the app holds for its page, sent beside the page's own next one (own-app.mjs). */
  async asPerson(method, params) {
    const id = 7_000_000_000_000 + Math.floor(Math.random() * 1e9), here = `#/chat/${encodeURIComponent(this.chat)}`;
    const answer = await this.page.eval(`new Promise((resolve, reject) => {
      const send = MessagePort.prototype.postMessage, id = ${id};
      const late = setTimeout(() => { MessagePort.prototype.postMessage = send; reject(new Error('no answer within 40 s')); }, 40000);
      MessagePort.prototype.postMessage = function (data, ...more) {
        if (typeof data === 'string' && data.startsWith('{"t":"link"')) {
          MessagePort.prototype.postMessage = send;
          const hears = ({ data: said }) => {
            if (typeof said !== 'string' || !said.includes(String(id))) return;
            const f = JSON.parse(said).f;
            if (f?.id !== id) return;
            clearTimeout(late); this.removeEventListener('message', hears);
            resolve(f.error ? { error: f.error } : { done: true, gives: f.result });
          };
          this.addEventListener('message', hears);
          send.call(this, JSON.stringify({ t: 'link', f: { id, method: ${JSON.stringify(method)}, params: ${JSON.stringify(params)} } }));
        }
        return send.call(this, data, ...more);
      };
      ['#/tasks', ${JSON.stringify(here)}, '#/settings/security', '#/chats'].forEach((hash, at) => setTimeout(() => { if (MessagePort.prototype.postMessage !== send) location.hash = hash; }, at * 2500));
    })`);
    need(answer?.done, `${method} was refused to the person on the phone: ${JSON.stringify(answer)}`);
    return answer.gives;
  }

  /** Said to the phone; back when it has heard the last of it. */
  speak(samples) { return this.sound.say(samples); }
  close() { this.sound.close(); return super.close(); }

  async inTheChat() {
    need(this.page, 'the app is not running: nobody can be spoken to on this phone');
    await this.page.go(`#/chat/${encodeURIComponent(this.chat)}`);
    await until(() => this.page.eval(`Boolean(document.querySelector('textarea.composer-input'))`), (there) => there === true, 'the chat on the phone', 60_000);
  }
  /** From here on the page's taps carry a finger's own times, 60 ms apart. Without them DevTools stamps each half when the app's main
   *  thread gets to it: on a stalled emulator more than 350 ms apart, and the microphone took the tap for press and hold, which sends at
   *  once (run 51764823569). A real finger's times come from the screen. Gives how long the last touch rested, as the page saw it. */
  async finger() {
    const { page } = this;
    page.tap = async (x, y) => {
      const now = await page.eval('Date.now() / 1000');
      await Promise.all([
        page.ask('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }], timestamp: now }),
        page.ask('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [], timestamp: now + 0.06 }),
      ]);
    };
    await page.eval(`void (() => {
      const seen = window.fingerSeen = {};
      for (const kind of ['pointerdown', 'pointerup']) addEventListener(kind, (event) => { seen[kind] = event.timeStamp; }, true);
      addEventListener('pointerdown', (event) => { seen.pressed = event.composedPath().includes(window.aimedAt); }, true);
    })()`);
    return () => page.eval('Math.round(window.fingerSeen.pointerup - window.fingerSeen.pointerdown)');
  }
  /** "Dictate" tapped once. It starts at the press and is another button before the finger lifts, so no click comes of it: `tapAimed` takes
   *  that for a lost tap and looks for "Dictate" again, beside a running dictation (run 52417468140). Here the press it got is what counts. */
  async tapMicrophone() {
    const { page } = this, aimed = page.tapAimed;
    page.tapAimed = async (at) => {
      await page.eval('void (window.fingerSeen.pressed = false)');
      const missed = await aimed.call(page, at);
      return missed && await page.eval('window.fingerSeen.pressed') ? 0 : missed;
    };
    try { await this.phone.tap('button', 'Dictate'); } finally { page.tapAimed = aimed; }
  }
  /** The microphone in the composer tapped, `samples` said, tapped again; the text it wrote is sent. */
  async dictate(samples) {
    await this.inTheChat();
    const rested = await this.finger();
    await this.tapMicrophone();
    console.log(`   the finger rested on the microphone for ${await rested()} ms`);
    await until(() => this.page.eval(`Boolean(document.querySelector('button[aria-label="Stop dictation"]'))`), (on) => on === true, 'the dictation to run', 30_000);
    await this.speak(samples);
    await this.phone.picture('dictation');
    await this.phone.tap('button', 'Stop dictation');
    await until(() => this.page.eval(`Boolean(document.querySelector('.dictation-busy'))`), (busy) => busy === false, 'the dictation to be written', 60_000);
    await sleep(500);
    const text = await this.page.eval(`document.querySelector('textarea.composer-input').value`);
    if (text) {
      await this.phone.tap('button', 'Send');
      await until(() => this.page.eval(`document.querySelector('textarea.composer-input')?.value`), (left) => left === '', 'the line to be sent', 20_000);
    }
    return text.trim();
  }
  async call_() {
    await this.phone.tap('button', 'Call');
    await this.phone.touch(() => this.page.spot('button.call-main'), 'the call sheet’s own Call');
  }
  /** From here on the first `count` microphones the page opens give it nothing: the blocks of their real sound are kept back and counted
   *  (`withheld`), and those of every later one come through (`given`). The app itself is unchanged. `end` puts the page back. */
  async deafMicrophones(count) {
    await this.inTheChat();
    await this.page.eval(`void (() => {
      const Real = window.AudioWorkletNode, seen = { opened: 0, withheld: 0, given: 0 };
      window.deafMicrophones = { seen, end: () => { window.AudioWorkletNode = Real; } };
      window.AudioWorkletNode = class extends Real {
        constructor(...made) {
          super(...made);
          if (made[1] !== 'workforce-pcm-tap') return;
          const port = super.port;
          if (++seen.opened > ${count}) { port.addEventListener('message', () => { seen.given += 1; }); return; }
          port.onmessage = () => { seen.withheld += 1; };
          Object.defineProperty(this, 'port', { value: { onmessage: null, close: () => port.close() } });
        }
      };
    })()`);
    return { seen: () => this.page.eval('window.deafMicrophones.seen'), end: () => this.page.eval('void window.deafMicrophones.end()') };
  }
  /** One call from the chat's own Call button: `samples` are said once the voice service has it and `ready` is through, and the loudspeaker
   *  is recorded until `ms` after them. A list of them is a conversation in that one call, with a recording for each (`sounds`). */
  async talk(samples, ms, ready) {
    await this.inTheChat();
    const calls = this.service.seen.calls.length;
    await this.call_();
    let failed;
    try {
      await until(() => this.service.seen.calls.length, (now) => now > calls, 'the call to reach the voice service', 60_000);
      await sleep(3000); // the call's own sounds are over
      await ready?.();
      const sounds = [];
      for (const said of Array.isArray(samples) ? samples : [samples]) {
        const heard = this.sound.ear();
        await this.speak(said);
        await this.phone.picture('call');
        await sleep(ms);
        sounds.push(heard());
        need(this.service.seen.calls.at(-1).open, 'the call ended by itself');
      }
      return { sound: sounds[0], sounds, kinds: [] };
    } catch (error) { failed = error; throw error; } finally {
      // The next step needs the chat again; a hang-up that fails hides no earlier fault.
      await this.hangUp().catch((error) => { if (!failed) throw error; console.log(`   and the call was not hung up: ${error.message}`); });
    }
  }
  /** A call that no live voice can take: what its screen says meanwhile (`told`: the line why; `screens`: each different screen), and what
   *  the loudspeaker gives while `samples` are said to it all the same. */
  async tryCall(samples, ms) {
    await this.inTheChat();
    await this.call_();
    const told = new Set(), screens = [];
    let watching = true;
    const watch = (async () => {
      while (watching) {
        const { line, all } = await this.page.eval(`({ line: document.querySelector('.in-call-miss')?.innerText, all: (document.querySelector('.in-call') ?? document.body).innerText })`);
        if (line) told.add(line);
        const now = clip(all.replace(/\s+/g, ' ').replace(/\b\d+:\d\d\b/g, ''), 400);
        if (now !== screens.at(-1)) screens.push(now);
        await sleep(500);
      }
    })();
    watch.catch(() => undefined);
    try {
      await sleep(12_000);
      const heard = this.sound.ear();
      await this.speak(samples); await sleep(ms);
      await this.phone.picture('call-without-its-voice');
      watching = false; await watch;
      return { sound: heard(), told: [...told], screens };
    } finally { watching = false; await this.hangUp(); }
  }
  /** The log the phone's runtime writes in its own data folder, oldest first (system/log.ts turns it over by size), also kept beside the
   *  pictures. ${PRIVATE}/logs/runtime.log is another one: what the program said before it had that folder (PhonePc.java). */
  async runtimeLog() {
    const own = `${PRIVATE}/home/.autark/logs`, text = await look(`cd ${own} && cat $(ls runtime.*.log 2>/dev/null | sort -r) runtime.log`);
    need(text.trim(), `the phone's runtime has no log in ${own}`);
    writeFileSync(path.join(this.phone.out, 'phone-runtime.log'), text);
    return text;
  }
  /** What the phone's own runtime wrote about the voices of its calls: `others` is each that failed or was not codex-live. */
  async engineLines() {
    const lines = (await this.runtimeLog()).split('\n').filter((line) => line.includes('call voice engine')).map((line) => clip(line, 400));
    const isOne = (line) => line.includes('call voice engine opened') && line.includes('codex-live');
    return { opened: lines.filter(isOne), others: lines.filter((line) => !isOne(line)) };
  }
  /** The app sends a dictation over the plan login to ChatGPT itself as well (phoneuse/PlanHearing.java, HearingModel.java), and those
   *  addresses are in no script. So on this emulator the app has no way to any web server, and an invented login stays here as well. */
  async noWayOut() {
    const uid = await shell(`stat -c %u /data/data/${APP}`);
    for (const table of ['iptables', 'ip6tables']) for (const kind of ['tcp', 'udp']) await shell(`${table} -w -I OUTPUT -p ${kind} --dport 443 -m owner --uid-owner ${uid} -j REJECT`);
    this.fact(`the app (${uid}) can reach no web server from here on`);
  }
  async hangUp() {
    if (await this.page.eval(`Boolean(document.querySelector(${JSON.stringify(HANG_UP)}))`)) await this.phone.touch(() => this.page.spot(HANG_UP), 'Hang up');
    await until(() => this.service.seen.calls.at(-1)?.open, (open) => !open, 'the call at the voice service to end', 30_000);
  }

  /** "Hey Autark" is on and the phone lies locked and dark; back when the app says that it listens there. */
  async locked() {
    const { phone } = this, kept = `/data/data/${APP}/shared_prefs/todo_button.xml`;
    await this.end();
    // A person switches it on in the bubble's own gear (TodoButton.renderSettings), outside the page: here it stands where that switch writes it.
    const others = /<map>([\s\S]*)<\/map>/.exec(await look(`cat ${kept} 2>/dev/null`))?.[1].replace(/\s*<boolean name="hotword"[^>]*>/, '') ?? '';
    const now = `<?xml version='1.0' encoding='utf-8' standalone='yes' ?>\n<map>${others}\n<boolean name="hotword" value="true" />\n</map>\n`;
    await shell(`printf %s ${quoted(now)} > ${kept} && chown $(stat -c %u:%g /data/data/${APP}) ${kept} && chmod 660 ${kept} && restorecon ${kept}`);
    await this.open();
    await phone.screenUse(true);
    await shell(`dumpsys deviceidle whitelist +${APP}; svc power stayon false; settings put system screen_off_timeout 1800000; settings put secure lock_screen_lock_after_timeout 0; locksettings set-pin ${PIN}`);
    await sleep(4000);
    await shell('input keyevent HOME'); await sleep(3000);
    await phone.picture('before-the-lock');
    this.page?.close(); phone.page = undefined;
    await shell('input keyevent SLEEP');
    await until(() => look("dumpsys window policy | grep -m 1 -oE 'showing=[a-z]+'; dumpsys power | grep -m 1 -oE 'mWakefulness=[A-Za-z]+'"), (now) => now.includes('showing=true') && !now.includes('Awake'), 'the phone to be locked and dark', 30_000, 1000);
    const says = await until(() => this.wakeLines(), (lines) => /Hey Autark: listening/.test(lines.findLast((line) => /listening|not listening|the microphone/.test(line)) ?? ''), 'the locked phone to listen for its name', 60_000, 1000);
    const last = says.findLast((line) => line.includes('Hey Autark: listening'));
    need(!last.includes('until a PC is reached'), `the locked phone takes its own runtime for no PC: ${last}`);
    this.fact(`locked and dark, the phone says: ${clip(last, 200)}`);
    await this.runtimeLog();
  }
  /** What the app wrote about its name, in Android's log. */
  async wakeLines() { return (await look('logcat -d -v time -s autark')).split('\n').filter((line) => line.includes('Hey Autark')); }
  async failed(title) {
    if (this.page) return super.failed(title);
    this.phone.log(clip((await this.wakeLines()).slice(-60).join('\n'), 6000));
    return super.failed(title);
  }
}

/** The same phone as the second PC of the company on the office PC. */
export class SpokenToJoined extends SpokenTo {
  constructor({ office, ...rest }) {
    super(rest);
    const { apk, out, log, fact } = rest;
    this.office = office; this.phone = new EmulatorPhone({ apk, out, log, fact, until, relayPort: office.relayPort });
  }
  async begin(part, model, service, judge) {
    const { phone, office } = this;
    await part('the phone joins the company of that PC, and an agent works on it', async () => {
      await phone.prepare(office.pc, model.port);
      need(phone.withPage, 'this proof needs an Android whose browser can draw the page');
      await phone.switchOn(office.pc);
      this.deviceId = await office.hasPhone();
      await this.checkFounder('after joining');
      this.chat = office.chat;
    }, true);
    await this.hears(part, service, judge);
  }
  /** The reopened phone must still hold the office’s company and person, even while the office PC is off. */
  async checkFounder(when) {
    const { companyId, myId } = this.office.joinIdentity;
    const { name, company } = this.office.profile;
    await until(async () => {
      const { self } = await this.call('remote.state');
      const { profile } = await this.call('settings.get');
      return { sameCompany: self.companyId === companyId, samePerson: self.myId === myId, samePhone: self.deviceId === this.deviceId, name: profile?.name, company: profile?.company };
    }, (seen) => seen.sameCompany && seen.samePerson && seen.samePhone && seen.name === name && seen.company === company,
    `the joined phone, person and company ${when}`, 60_000);
    this.fact(`${when}: the same joined phone holds ${name} and ${company}`);
  }
  /** Joined, the app holds no company of its own (OnAndroid.running waits for that): the switch says that the phone's runtime is on. */
  running(ms) { return this.phone.isOn(ms); }
  /** With the PC off, the one link of the app and its page has to lead to the runtime inside the phone. */
  async alone() {
    const began = Date.now();
    await this.phone.withPcOff();
    await until(() => this.asPerson('devices.list', {}), (devices) => devices?.some?.((device) => device.self && device.caps?.onPhone), 'the app’s link to lead to the phone’s own PC', 180_000, 2000);
    this.fact(`the app’s link leads to the phone’s own PC (seen ${Math.round((Date.now() - began) / 1000)} s after the PC was gone)`);
  }
}
