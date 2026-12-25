// The emulator with ears and a mouth, for voice.mjs: OnAndroid (own-phone.mjs) holds the company alone, and this one speaks to it and
// listens at its loudspeaker, with a person's taps between: the microphone in the composer, Call, Hang up.
// The emulator's microphone is what plays into the PulseAudio sink "room", its loudspeaker the sink "speaker": two, so that what the
// phone says never comes back as something said to it. The workflow makes both and starts the emulator on them.
// Owns: those taps, the playing and the recording. Never: what must hold after them (voice.mjs says that).

import { spawn } from 'node:child_process';
import { Readable } from 'node:stream';
import { until } from './company.mjs';
import { adb, APP, shell } from './emulator-page.mjs';
import { need, OnAndroid } from './own-phone.mjs';
import { sleep } from './stand-in.mjs';
import { RATE, room } from './voice-stand-in.mjs';

const FORMAT = ['--raw', `--rate=${RATE}`, '--channels=1', '--format=s16le'];
const bytesOf = (samples) => Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength);
const HANG_UP = 'button.call-control.hang-up'; // the call page's own: the chat's header under it has an "End voice" as well

export class SpokenTo extends OnAndroid {
  /** `port`: the voice service's, which the phone reaches at the same number; `service`: what that one heard. */
  async begin(part, model, service) {
    this.service = service;
    await super.begin(part, model);
    await shell(`pm grant ${APP} android.permission.RECORD_AUDIO`);
    await adb('reverse', `tcp:${service.port}`, `tcp:${service.port}`);
    // A room is never digitally silent; the noise runs as long as the proof does.
    this.noise = spawn('pacat', ['--device=room', ...FORMAT], { stdio: ['pipe', 'ignore', 'inherit'] });
    this.noise.stdin.on('error', () => undefined);
    Readable.from((function* () { for (;;) yield bytesOf(room(1000)); })()).pipe(this.noise.stdin);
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
            resolve(f.error ? { error: f.error } : { done: true });
          };
          this.addEventListener('message', hears);
          send.call(this, JSON.stringify({ t: 'link', f: { id, method: ${JSON.stringify(method)}, params: ${JSON.stringify(params)} } }));
        }
        return send.call(this, data, ...more);
      };
      ['#/tasks', ${JSON.stringify(here)}, '#/settings/security', '#/chats'].forEach((hash, at) => setTimeout(() => { if (MessagePort.prototype.postMessage !== send) location.hash = hash; }, at * 2500));
    })`);
    need(answer?.done, `${method} was refused to the person on the phone: ${JSON.stringify(answer)}`);
  }

  /** Played into the room; back when the last of it was heard. */
  speak(samples) {
    return new Promise((resolve, reject) => {
      const player = spawn('pacat', ['--device=room', ...FORMAT], { stdio: ['pipe', 'ignore', 'inherit'], timeout: 120_000 });
      player.once('error', reject);
      player.once('exit', (code) => (code === 0 ? resolve() : reject(new Error(`the player ended with ${code}`))));
      player.stdin.on('error', () => undefined);
      player.stdin.end(bytesOf(samples));
    });
  }
  /** What leaves the phone's loudspeaker from now until the returned function is called. */
  listen() {
    const parts = [], ear = spawn('parec', ['--device=speaker.monitor', ...FORMAT], { stdio: ['ignore', 'pipe', 'inherit'] });
    ear.stdout.on('data', (part) => parts.push(part));
    return () => {
      ear.kill();
      const all = Buffer.concat(parts);
      return new Int16Array(Uint8Array.from(all.subarray(0, all.length & ~1)).buffer);
    };
  }

  async inTheChat() {
    need(this.page, 'the app is not running: nobody can be spoken to on this phone');
    await this.page.go(`#/chat/${encodeURIComponent(this.chat)}`);
    await until(() => this.page.eval(`Boolean(document.querySelector('textarea.composer-input'))`), (there) => there === true, 'the chat on the phone', 60_000);
  }
  /** The microphone in the composer tapped, `samples` said, tapped again; the text it wrote is sent. */
  async dictate(samples) {
    await this.inTheChat();
    await this.phone.tap('button', 'Dictate');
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
  /** One call from the chat's own Call button: `samples` are said once the voice service has it, and the loudspeaker is recorded until
   *  `ms` after them. */
  async talk(samples, ms) {
    await this.inTheChat();
    const calls = this.service.seen.calls.length;
    await this.phone.tap('button', 'Call');
    await this.phone.touch(() => this.page.spot('button.call-main'), 'the call sheet’s own Call');
    let failed;
    try {
      await until(() => this.service.seen.calls.length, (now) => now > calls, 'the call to reach the voice service', 60_000);
      await sleep(3000); // the call's own sounds are over
      const heard = this.listen();
      await this.speak(samples);
      await this.phone.picture('call');
      await sleep(ms);
      const sound = heard();
      need(this.service.seen.calls.at(-1).open, 'the call ended by itself');
      return { sound, kinds: [] };
    } catch (error) { failed = error; throw error; } finally {
      // The next step needs the chat again; a hang-up that fails hides no earlier fault.
      await this.hangUp().catch((error) => { if (!failed) throw error; console.log(`   and the call was not hung up: ${error.message}`); });
    }
  }
  async hangUp() {
    if (await this.page.eval(`Boolean(document.querySelector(${JSON.stringify(HANG_UP)}))`)) await this.phone.touch(() => this.page.spot(HANG_UP), 'Hang up');
    await until(() => this.service.seen.calls.at(-1)?.open, (open) => !open, 'the call at the voice service to end', 30_000);
  }
  async close() { this.noise?.kill(); await super.close(); }
}
