// A company that lives only on a phone, without Android: the real headless runtime started the way the app starts it (PhonePc.java has the
// command, PcRun.java the lines): --attended --own --key-in --peer self, the key and the phone's identity over stdin. own.mjs works in one,
// apps/ios/Tools/phone-home.mjs lets an iPhone join one.
// Owns: its folder, its key and the phone's identity, the start, the end the app gives it (its pipe closes) and the start after that with
// the same key. Never: a real company or account; never prints a key, a token or the company's keys – `says` gets the names of a line alone.

import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { until } from './company.mjs';
import { rpcTo, sleep, startRuntime } from './stand-in.mjs';

export class OwnHome {
  /** `relay`: the meeting server it goes to; `args`: more for the runtime (--fake); `says`: hears which lines the runtime said. */
  constructor({ appRoot, home, relay, name = 'Test phone (Linux)', args = [], says = () => {} }) {
    Object.assign(this, { appRoot, home, relay, name, args, says, data: path.join(home, '.autark'), errors: '' });
    mkdirSync(this.data, { recursive: true });
    writeFileSync(path.join(this.data, 'settings.json'), JSON.stringify({ devices: { peerPort: 0 } })); // never the port of an Autark that runs here
    this.key = randomBytes(32).toString('base64');
    const { publicKey, privateKey } = generateKeyPairSync('ed25519');
    this.privateKey = privateKey;
    this.identity = { id: 'dev_testphoneapp', name: 'Test phone', pub: publicKey.export({ format: 'jwk' }).x };
  }
  /** Started, and the phone has its place in the company. */
  async open() {
    this.said = [];
    const running = startRuntime({ appRoot: this.appRoot, data: this.data, cwd: this.home, stdin: 'pipe', env: { WORKFORCE_WORKSPACE: path.join(this.home, 'Workforce'), WORKFORCE_DISCOVERY_TARGETS: '127.0.0.2' },
      args: ['--peer', 'self', '--attended', '--key-in', '--name', this.name, '--own', '--phone', this.identity.id, '--relay', this.relay, ...this.args],
      says: (line) => { this.said.push(line); this.says(Object.keys(line).join(', ')); } }); // the names alone: a line may hold the company's keys
    this.child = running.child; this.stderr = running.stderr;
    this.child.stdin.on('error', () => undefined);
    this.child.stdin.write(`${JSON.stringify({ key: this.key })}\n${JSON.stringify({ phone: this.identity })}\n`);
    await running.ready;
    const { grant, why } = await until(() => this.said.find((line) => 'grant' in line), Boolean, 'the phone’s place in the company', 60_000);
    if (!grant) throw new Error(`no place for the phone: ${why}`);
    this.company = grant.company.key; this.phoneId = grant.phone.deviceId;
    const { port, token } = JSON.parse(readFileSync(path.join(this.data, 'runtime.json'), 'utf8'));
    this.port = port; this.token = token; this.call = rpcTo(port, token);
  }
  /** The port of its listener on this machine, where the app's own link goes. */
  async peerPort() { return (await until(() => this.said.findLast((line) => line.peer), Boolean, 'the port for the app’s own link', 30_000)).peer; }
  /** The app closes its pipe: the runtime ends by itself, in order. */
  async end() {
    if (this.child.exitCode !== null || this.child.signalCode !== null) { // it crashed before: never an orderly end
      this.errors += this.stderr(); this.stderr = () => '';
      throw new Error(`the runtime had already ended with ${this.child.exitCode ?? this.child.signalCode}`);
    }
    const gone = new Promise((resolve) => this.child.once('exit', resolve));
    this.child.stdin.end();
    const code = await Promise.race([gone, sleep(30_000).then(() => 'nothing')]);
    this.errors += this.stderr(); this.stderr = () => '';
    if (code !== 0) throw new Error(`the runtime ended with ${code} after its pipe closed`);
  }
  /** What must stand in no log: its key, its door's code, the company's private keys. */
  secrets() { return [this.key, this.token, ...Object.entries(this.company).filter(([name, value]) => name !== 'pub' && String(value).length >= 40).map(([, value]) => value)]; }
  /** What it printed beside its lines, over all its starts. */
  printed() { return this.errors + (this.stderr?.() ?? ''); }
  kill() { if (this.child?.exitCode === null) this.child.kill('SIGKILL'); }
}
