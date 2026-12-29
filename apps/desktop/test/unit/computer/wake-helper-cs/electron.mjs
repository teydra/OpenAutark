// Exercise the actual unpacked sleeper bundle outside the checkout. No installed app, real keys,
// external server or STUN service. Node can substitute on a PC which refuses unsigned Electron.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import electron from 'electron';
import { WebSocketServer } from 'ws';
import { build } from '../../../../scripts/esbuild-api.mjs';
import { generateEd25519, rawPublic, exportPrivate, b64url, fingerprintOf } from '../../../../src/runtime/devices/keys.ts';
import { PcRtc } from '../../../../src/runtime/devices/rendezvous/pc-rtc.ts';

const tmp = fs.mkdtempSync(path.join(tmpdir(), 'wake bundle '));
const script = path.join(tmp, 'resources/app.asar.unpacked/app/sleeper.mjs');
const file = path.join(tmp, 'wake.json');
const ws = new WebSocketServer({ host: '127.0.0.1', port: 0 });
const rtc = new PcRtc({ log: { warn: console.warn, info: () => {} }, stun: () => [] });
let child;
let timer;
try {
  await new Promise((resolve, reject) => ws.once('listening', resolve).once('error', reject));
  await build({ entryPoints: ['src/runtime/devices/sleeper-main.ts'], bundle: true, minify: true,
    platform: 'node', format: 'esm', target: 'node24', outfile: script,
    banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" } });
  const key = generateEd25519(), own = generateEd25519(), pub = rawPublic(own.publicKey);
  fs.writeFileSync(file, JSON.stringify({ v: 1, relay: 'ws://127.0.0.1:' + ws.address().port + '/autark', stun: [],
    key: { pub: b64url(rawPublic(key.publicKey)), pkcs8: exportPrivate(key.privateKey) },
    pins: [{ fp: fingerprintOf(pub), pub: b64url(pub) }] }));
  const bin = process.argv.includes('--node') ? process.execPath : electron;
  child = spawn(bin, [script, file, '--'], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, windowsHide: true, stdio: 'inherit' });
  const done = new Promise((resolve, reject) => child.once('exit', resolve).once('error', reject));
  const memory = (stage) => console.log(path.basename(bin), stage, execFileSync('powershell.exe', ['-NoProfile', '-Command',
    'Get-Process -Id ' + child.pid + ' | Select-Object WorkingSet64,PrivateMemorySize64 | ConvertTo-Json -Compress'], { encoding: 'utf8' }).trim());
  const opened = new Promise((resolve, reject) => {
    timer = setTimeout(() => reject(new Error('bundle did not open a direct channel')), 30_000);
    ws.once('connection', (socket) => {
      const send = frame => socket.send(JSON.stringify(frame));
      let answer;
      send({ t: 'challenge', n: '0123456789abcdef' });
      socket.on('message', data => {
        try {
          const frame = JSON.parse(data);
          if (frame.t === 'hello') {
            assert.equal(frame.directOnly, true);
            send({ t: 'ready', directOnly: true, online: [] });
            memory('before RTC');
            rtc.dial(sdp => new Promise(accept => {
              answer = accept;
              send({ t: 'intro', ref: 1, op: 'offer', from: fingerprintOf(pub), pub: b64url(pub), sdp });
            })).then(resolve, reject);
          } else if (frame.t === 'intro') {
            assert.equal(frame.op, 'answer');
            answer(frame.sdp);
          }
        } catch (error) { reject(error); }
      });
    });
  });
  const channel = await Promise.race([opened, done.then(code => { throw new Error('early exit ' + code); })]);
  memory('direct channel open');
  channel.close();
  fs.writeFileSync(path.join(tmp, 'run-state.json'), JSON.stringify({ state: 'running', at: Date.now() }));
  clearTimeout(timer);
  timer = setTimeout(() => child.kill(), 10_000);
  assert.equal(await done, 0);
  assert.equal(fs.existsSync(path.join(tmp, 'sleeper.json')), false);
} finally {
  clearTimeout(timer);
  if (child?.exitCode === null) child.kill();
  rtc.stop();
  for (const socket of ws.clients) socket.terminate();
  ws.close();
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
