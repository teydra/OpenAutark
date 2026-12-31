// The browser's own FFT and notch in a closed speaker-to-mic loop. No hardware or recordings.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { guestModule } from '../../../website/src/guest-assets.mjs';
import test from 'node:test';
import { channel, guestBrowser } from './lib/guest-rig.mjs';

test('a growing room resonance dies away; speech, singing, music and a ringtone stay on the direct path', { skip: !channel }, async () => {
  const browser = await guestBrowser();
  try {
    const page = await browser.newPage();
    const source = await readFile(new URL('../../src/ui/chat/call/howl.ts', import.meta.url), 'utf8');
    const data = await page.evaluate(async (code) => {
      const { risingTone, notch } = await import('data:text/javascript,' + encodeURIComponent(code));
      const rate = 48000;
      async function run(kind, guard) {
        const c = new OfflineAudioContext(1, rate * 3, rate);
        const input = c.createBufferSource();
        input.buffer = c.createBuffer(1, c.length, rate);
        const samples = input.buffer.getChannelData(0);
        const wave = (cycles) => Math.sin(2 * Math.PI * cycles);
        for (let i = 0; i < samples.length; i++) {
          const t = i / rate;
          const pitch = 145 * t + 2 * wave(t);
          const voice = (.04 + .03 * wave(4 * t)) * (wave(pitch) + .5 * wave(2 * pitch) + .4 * wave(5 * pitch));
          samples[i] = kind === 'note' ? .3 * wave(880 * t)
            : kind === 'sung' ? .15 * (wave(440 * t) + .25 * wave(880 * t) + .12 * wave(1320 * t))
            : kind === 'ring' ? (t % 1 < .6 ? .2 * (wave(440 * t) + wave(480 * t)) : 0)
            : kind === 'chord' ? .1 * (wave(440 * t) + wave(550 * t) + wave(660 * t)) : voice;
        }
        const mic = c.createAnalyser();
        mic.fftSize = 2048;
        mic.smoothingTimeConstant = 0;
        input.connect(mic);
        const speaker = c.createGain();
        mic.connect(speaker).connect(c.destination);
        if (kind === 'room') {
          const delay = c.createDelay(), room = c.createBiquadFilter(), gain = c.createGain();
          delay.delayTime.value = .06;
          room.type = 'bandpass';
          room.frequency.value = 1000;
          room.Q.value = 50;
          gain.gain.value = 1.65;
          const limit = c.createWaveShaper();
          limit.curve = new Float32Array([-1, 0, 1]);
          speaker.connect(delay).connect(room).connect(gain).connect(limit).connect(mic);
        }
        const detect = risingTone(), bins = new Float32Array(mic.frequencyBinCount);
        let hit;
        for (let i = 1; i < 60; i++) {
          void c.suspend(i / 20).then(() => {
            mic.getFloatFrequencyData(bins);
            const hz = detect(bins, rate / mic.fftSize, c.currentTime);
            if (guard && hz && !hit) {
              hit = { hz, at: c.currentTime };
              mic.disconnect(speaker);
              mic.connect(notch(c, hz)).connect(speaker);
            }
            return c.resume();
          });
        }
        input.start();
        const out = (await c.startRendering()).getChannelData(0);
        let error = 0;
        for (let i = rate * 2; i < out.length; i++) error += (out[i] - samples[i]) ** 2;
        return { hit, rms: Math.sqrt(error / rate), exact: out.every((v, i) => v === samples[i]) };
      }
      return [await run('room', false), await run('room', true), await run('voice', true), await run('note', true), await run('sung', true), await run('chord', true), await run('ring', true)];
    }, guestModule(source, 'ui/chat/call/howl'));
    const [before, after, ...clean] = data;
    assert.ok(before.rms > .4 && after.rms < .03 && after.hit?.at < 1.5, JSON.stringify(data));
    for (const one of clean) assert.ok(one.exact && !one.hit, JSON.stringify(one));
  } finally { await browser.close(); }
});
