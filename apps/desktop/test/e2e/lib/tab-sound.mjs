// Read the streams actually playing at the other ends, not sender flags or totals across the meeting.
// Two unrelated tones distinguish a separate tab player from a mix leaking into the microphone.
import assert from 'node:assert/strict';
import { until } from './guest-rig.mjs';

export async function prepareTabSound(jo, host, mia) {
  for (const [page, mic] of [[jo, 730], [mia, 1510]]) await page.evaluate((mic) => {
    const devices = navigator.mediaDevices;
    const camera = devices.getUserMedia.bind(devices);
    const ordinary = devices.getDisplayMedia.bind(devices);
    let context;
    function tone(hz) {
      context ??= new AudioContext();
      void context.resume();
      const out = context.createMediaStreamDestination();
      const oscillator = context.createOscillator();
      oscillator.frequency.value = hz;
      const gain = context.createGain();
      gain.gain.value = 0.15;
      oscillator.connect(gain).connect(out);
      oscillator.start();
      return out.stream;
    }
    devices.getUserMedia = async (choice) => choice.audio ? tone(mic) : camera(choice);
    if (mic !== 730) return; // the phone only contributes a distinct voice: it must not come back to it
    window.pickers = [];
    devices.getDisplayMedia = async (choice) => {
      window.pickers.push(choice);
      if (!choice.audio) return ordinary(choice); // keep the existing fake Chromium screen test
      const canvas = document.createElement('canvas');
      const paint = canvas.getContext('2d');
      const stream = canvas.captureStream(10);
      const [video] = stream.getVideoTracks();
      const settings = video.getSettings.bind(video);
      video.getSettings = () => ({ ...settings(), displaySurface: 'browser' });
      const draw = setInterval(() => {
        if (video.readyState === 'ended') return clearInterval(draw);
        paint.fillStyle = 'hsl(' + Date.now() % 360 + ' 80% 50%)';
        paint.fillRect(0, 0, canvas.width, canvas.height);
      }, 100);
      stream.addTrack(tone(2470).getAudioTracks()[0]);
      window.sharedTab = stream;
      return stream;
    };
  }, mic);
  for (const page of [host, mia]) await page.evaluate(() => {
    const players = [];
    window.Audio = new Proxy(Audio, {
      construct(Audio, args) {
        const player = new Audio(...args);
        players.push(player);
        return player;
      },
    });
    const meters = new Map();
    let context;
    window.joSound = () => {
      const camera = document.querySelector('.meeting-tile[aria-label^="Jo"] video')?.srcObject?.getVideoTracks()[0];
      const peer = window.testPeers.find((p) => p.getReceivers().some((r) => r.track === camera));
      if (!peer) return [];
      context ??= new AudioContext();
      if (context.state === 'suspended') void context.resume();
      const rows = [];
      for (const player of players) {
        const [track] = player.srcObject?.getAudioTracks() ?? [];
        if (!track || !peer.getReceivers().some((r) => r.track === track)) continue;
        if (!meters.has(track)) {
          const meter = context.createAnalyser();
          meter.smoothingTimeConstant = 0;
          context.createMediaStreamSource(new MediaStream([track])).connect(meter);
          meters.set(track, meter);
        }
        const meter = meters.get(track);
        const bins = new Float32Array(meter.frequencyBinCount);
        meter.getFloatFrequencyData(bins);
        const level = (hz) => Math.round(bins[Math.round(hz * meter.fftSize / context.sampleRate)]);
        rows.push({ mic: level(730), tab: level(2470), returned: level(1510), volume: player.paused || player.muted ? 0 : player.volume });
      }
      return rows;
    };
  });
}

const mic = (row) => row.mic > -40 && row.tab < -55;
const tab = (row) => row.tab > -40 && row.mic < -55;
const voiceOnly = (rows) => rows.length === 1 && mic(rows[0]) && rows[0].volume > 0;
const read = (page) => page.evaluate(() => window.joSound());

export async function silentShare(host, mia) {
  for (const page of [host, mia]) await until('ordinary screen share keeps only the microphone', () => read(page), voiceOnly);
}

export async function shareToLastListener(jo, host) {
  await jo.getByRole('checkbox', { name: 'Include tab sound' }).check();
  await jo.getByRole('button', { name: 'Share screen', exact: true }).click();
  await until('the remaining listener hears the next tab', () => read(host), (rows) => rows.some(tab) && rows.some(mic));
}

export async function checkTabSound(jo, host, mia, shot) {
  const box = jo.getByRole('checkbox', { name: 'Include tab sound' });
  assert.equal(await box.isChecked(), false);
  assert.equal(await mia.getByRole('checkbox', { name: 'Include tab sound' }).count(), 0);
  const both = (what, good) => Promise.all([host, mia].map((page) =>
    until((page === host ? 'host' : 'Mia') + ' ' + what, () => read(page), good)));
  await both('hears just the microphone', voiceOnly);
  await box.check();
  await jo.getByRole('button', { name: 'Share screen', exact: true }).click();
  await jo.getByText('Sharing tab sound', { exact: true }).waitFor();
  const pickers = await jo.evaluate(() => window.pickers);
  assert.equal(pickers.length, 2);
  assert.equal(pickers[0].audio, false);
  assert.equal(pickers[1].audio, true);
  for (const key of ['selfBrowserSurface', 'surfaceSwitching', 'systemAudio']) assert.equal(pickers[1][key], 'exclude', key);
  const sound = await both('hears microphone and tab separately', (rows) =>
    rows.length === 2 && rows.some(mic) && rows.some(tab) && rows.every((row) => row.volume > 0 && row.returned < -55));
  await shot(jo, 'guest-tab-sound-1280');

  const volume = (value) => until('Mia sets both players to ' + value, () => read(mia),
    (rows) => rows.length === 2 && rows.every((row) => Math.abs(row.volume - value) < 0.001));
  const slider = mia.getByRole('slider', { name: 'Speaker volume' });
  // on a phone the speaker is in More, and a choice there closes it
  const speaker = async () => { if (!await slider.isVisible()) await mia.getByRole('button', { name: 'More', exact: true }).click(); };
  await speaker();
  await slider.fill('35');
  await volume(0.35);
  await mia.getByRole('button', { name: 'Turn speaker off' }).click();
  await volume(0);
  await speaker();
  await mia.getByRole('button', { name: 'Turn speaker on' }).click();
  await volume(0.35);

  await jo.getByRole('button', { name: 'Mute', exact: true }).click();
  await both('only hears the tab after Mute', (rows) => rows.some((row) => tab(row) && row.volume > 0) && rows.every((row) => row.mic < -55));
  await jo.getByRole('button', { name: 'Unmute' }).click();
  await both('hears both again', (rows) => rows.some(mic) && rows.some(tab));
  await jo.getByRole('button', { name: 'Stop sharing', exact: true }).first().click();
  await both('has only the mic player after Stop sharing', voiceOnly);
  assert.deepEqual(await jo.evaluate(() => window.sharedTab.getTracks().map((track) => track.readyState)), ['ended', 'ended']);
  assert.equal(await box.isChecked(), false, 'consent only lasts one share');
  return sound;
}
