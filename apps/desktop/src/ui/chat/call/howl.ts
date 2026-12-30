// Break the short loop from another device's mic to this speaker in the same room. Listen on the
// existing speaking meter. Only a growing whistle takes the detour through Web Audio: keep the
// element (sink, volume, mute), never change a mic, a recording, or a shared tab's sound.
// Owns: detecting and cutting one rising tone on playback. Never: opening devices or picking their volume.

interface Peak { hz: number; db: number; time: number }

/** Blackman spectrum in dB. Require a single dominant line, not just a loud voice.
 *  Interpolate its centre between bins so the cut can be narrow. */
function peak(bins: Float32Array, step: number, time: number): Peak | undefined {
  let i = 0;
  for (let j = 1; j < bins.length; j++) if (bins[j] > bins[i]) i = j;
  const db = bins[i];
  if (db < -55 || i < 3 || i * step < 300 || i * step > 8000 || i + 2 >= bins.length) return;
  let rest = 0;
  for (let j = 0; j < bins.length; j++) {
    if (Math.abs(j - i) <= 2 || bins[j] < db - 45) continue;
    rest += 10 ** ((bins[j] - db) / 10);
    if (rest > 0.5) return;
  }
  const left = db - bins[i - 1], right = db - bins[i + 1];
  const offset = (left - right) / (2 * (left + right)) || 0;
  return { hz: (i + offset) * step, db, time };
}

/** One reading every 50 ms. A held note, a moving pitch and an abrupt attack aren't feedback. */
export function risingTone() {
  const trail: Peak[] = [];
  return (bins: Float32Array, step: number, time: number): number | undefined => {
    const next = peak(bins, step, time);
    const last = trail.at(-1);
    if (!next || (last && (time - last.time > 0.12 || next.db < last.db - 1 || Math.abs(next.hz - trail[0].hz) > 5))) trail.length = 0;
    if (!next) return;
    trail.push(next);
    if (trail.length > 6) trail.shift();
    if (trail.length < 5 || time - trail[0].time < 0.17 || next.db < -30 || next.db - trail[0].db < 6) return;
    if (trail.filter((one, i) => i && one.db > trail[i - 1].db + 0.7).length < 3) return;
    trail.length = 0;
    return next.hz;
  };
}

export function notch(context: BaseAudioContext, hz: number): BiquadFilterNode {
  const filter = context.createBiquadFilter();
  filter.type = 'notch';
  filter.frequency.value = hz;
  filter.Q.value = 25;
  return filter;
}

/** Shares the meter's clock and cleanup. The direct stream is also the fallback if a phone suspends Web Audio. */
export function guardSpeaker(context: AudioContext, analyser: AnalyserNode, player: HTMLAudioElement, stream: MediaStream) {
  analyser.fftSize = 2048;
  analyser.smoothingTimeConstant = 0;
  const bins = new Float32Array(analyser.frequencyBinCount);
  const detect = risingTone();
  let active: { filter: BiquadFilterNode; decoder: HTMLAudioElement; track: MediaStream; until: number } | undefined;
  const clear = () => {
    if (!active) return;
    if (player.srcObject === active.track) {
      player.srcObject = stream;
      void player.play().catch(() => undefined);
    }
    active.decoder.srcObject = null;
    analyser.disconnect(active.filter);
    active.filter.disconnect();
    for (const track of active.track.getTracks()) track.stop();
    active = undefined;
  };
  const read = () => {
    if (context.state !== 'running') return clear();
    const now = context.currentTime;
    if (active) {
      if (now >= active.until) clear();
      return;
    }
    if (player.srcObject !== stream || player.muted || !player.volume || player.paused) return;
    analyser.getFloatFrequencyData(bins);
    const hz = detect(bins, context.sampleRate / analyser.fftSize, now);
    if (!hz) return;
    try {
      const filter = notch(context, hz);
      const output = context.createMediaStreamDestination();
      analyser.connect(filter).connect(output);
      const track = output.stream;
      // Chromium stops decoding remote audio as soon as the last element lets go of it.
      const decoder = new Audio();
      active = { filter, decoder, track, until: now + 8 };
      decoder.muted = true;
      decoder.srcObject = stream;
      void decoder.play().catch(() => { if (active?.track === track) clear(); });
      player.srcObject = track;
      void player.play().catch(() => { if (active?.track === track) clear(); });
    } catch { clear(); }
  };
  return { read, clear };
}
