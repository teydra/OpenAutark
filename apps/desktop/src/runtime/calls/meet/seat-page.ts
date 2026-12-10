// F4 (meetings, PR 1): the script that runs in the seat's page BEFORE Meet's own code (CDP `Page.addScriptToEvaluateOnNewDocument`).
//   · microphone: `getUserMedia` / `enumerateDevices` are replaced, so Meet gets a mic called "Autark seat microphone" whose sound is OUR
//     PCM16 24 kHz, queued by `push` and played as scheduled AudioBuffers (no worklet, so no CSP question). No camera is offered.
//   · hearing: `RTCPeerConnection` is wrapped so every remote audio track is seen; the tracks are mixed in one AudioContext and sampled
//     (ScriptProcessor: no worklet either) to a ring of PCM16 24 kHz that `pull` hands out.
// Owns: the page script and the pure sample helpers (unit-tested, and put into the script with `toString()`).
// Never: talks CDP (seat-audio.ts is the pump), clicks Meet's buttons (PR 2: meet-dom.ts) or sends audio to a screen/speaker.

import { AUDIO_PORT_RATE } from '../../../shared/model/call-live.ts';

export const SEAT_MIC_LABEL = 'Autark seat microphone';
/** Samples kept in the page between two pulls: 10 s. The pump pulls every 100 ms, so this only fills when it stops. */
export const SEAT_RING_SAMPLES = AUDIO_PORT_RATE * 10;

// The helpers below are copied into the page as text: each one stands alone (no import, no call to another helper).

/** Float samples (-1…1) → PCM16. */
export function floatToPcm16(input: Float32Array): Int16Array {
  const out = new Int16Array(input.length);
  for (let i = 0; i < input.length; i += 1) {
    const s = Math.max(-1, Math.min(1, input[i]!));
    out[i] = s < 0 ? Math.round(s * 32768) : Math.round(s * 32767);
  }
  return out;
}

/** PCM16 → float samples (-1…1). */
export function pcm16ToFloat(input: Int16Array): Float32Array {
  const out = new Float32Array(input.length);
  for (let i = 0; i < input.length; i += 1) out[i] = input[i]! / (input[i]! < 0 ? 32768 : 32767);
  return out;
}

/** 48 kHz → 24 kHz: the mean of each pair (a one-pole low-pass, enough for the voice band; the leg to the voice goes down to 8 kHz anyway). */
export function downsample2(input: Float32Array): Float32Array {
  const out = new Float32Array(input.length >> 1);
  for (let i = 0; i < out.length; i += 1) out[i] = (input[2 * i]! + input[2 * i + 1]!) / 2;
  return out;
}

/** The script text. */
export function seatPageScript(): string {
  return `(() => {
  if (window.__autarkSeat) return;
  const floatToPcm16 = ${floatToPcm16.toString()};
  const pcm16ToFloat = ${pcm16ToFloat.toString()};
  const downsample2 = ${downsample2.toString()};
  const RATE = ${AUDIO_PORT_RATE}, RING = ${SEAT_RING_SAMPLES}, LEAD = 0.2;
  const md = navigator.mediaDevices;
  if (!md) return;
  const origEnum = md.enumerateDevices.bind(md);
  let ctx, dest, mix, started = 0;
  const stat = { under: 0, maxGap: 0, dropped: 0, stalls: 0, maxStall: 0, tracks: 0, frames: 0 };
  const ring = []; let ringLen = 0, t0 = 0, lastProcess = 0, nextAt = 0, played = false;
  function audio() {
    if (ctx) return ctx;
    ctx = new AudioContext({ sampleRate: 48000 });
    dest = ctx.createMediaStreamDestination();
    const keep = ctx.createConstantSource(); keep.offset.value = 0; keep.connect(dest); keep.start();
    mix = ctx.createGain();
    const proc = ctx.createScriptProcessor(4096, 1, 1), quiet = ctx.createGain(); quiet.gain.value = 0;
    mix.connect(proc); proc.connect(quiet); quiet.connect(ctx.destination);
    proc.onaudioprocess = (e) => {
      const now = Date.now();
      if (!t0) t0 = now - Math.round(1000 * e.inputBuffer.length / ctx.sampleRate);
      if (lastProcess) { const gap = now - lastProcess - Math.round(1000 * e.inputBuffer.length / ctx.sampleRate); if (gap > 400) { stat.stalls += 1; stat.maxStall = Math.max(stat.maxStall, gap); } }
      lastProcess = now;
      const pcm = floatToPcm16(downsample2(e.inputBuffer.getChannelData(0)));
      ring.push(pcm); ringLen += pcm.length; stat.frames += 1;
      while (ringLen > RING && ring.length > 1) { const old = ring.shift(); ringLen -= old.length; stat.dropped += old.length; }
    };
    return ctx;
  }
  const bytesToB64 = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); };
  const b64ToBytes = (b64) => { const s = atob(b64), u8 = new Uint8Array(s.length); for (let i = 0; i < s.length; i += 1) u8[i] = s.charCodeAt(i); return u8; };

  md.getUserMedia = async (c) => {
    if (c && c.audio) { audio(); if (ctx.state !== 'running') await ctx.resume(); return new MediaStream([dest.stream.getAudioTracks()[0].clone()]); }
    throw new DOMException('Requested device not found', 'NotFoundError');
  };
  md.enumerateDevices = async () => {
    const list = (await origEnum().catch(() => [])).filter((d) => d.kind === 'audiooutput');
    list.unshift({ deviceId: 'autark-seat-mic', groupId: 'autark', kind: 'audioinput', label: ${JSON.stringify(SEAT_MIC_LABEL)}, toJSON() { return this; } });
    return list;
  };

  const seen = new Set();
  function tap(track) {
    if (track.kind !== 'audio' || seen.has(track.id)) return;
    seen.add(track.id); stat.tracks += 1;
    const stream = new MediaStream([track]);
    audio().createMediaStreamSource(stream).connect(mix);
    // Chrome gives a remote WebRTC stream to Web Audio only while a media element plays it too
    const el = new Audio(); el.srcObject = stream; el.volume = 0; el.play().catch(() => {});
    if (ctx.state !== 'running') ctx.resume().catch(() => {});
  }
  const Native = window.RTCPeerConnection;
  if (Native) {
    const Wrapped = new Proxy(Native, { construct(target, args, newTarget) {
      const pc = Reflect.construct(target, args, newTarget);
      pc.addEventListener('track', (e) => { try { tap(e.track); } catch (err) { /* hearing is lost, the call goes on */ } });
      return pc;
    } });
    window.RTCPeerConnection = Wrapped;
    if (window.webkitRTCPeerConnection) window.webkitRTCPeerConnection = Wrapped;
  }

  const api = {
    /** Our voice, base64 PCM16 24 kHz: queued behind what plays now. */
    push(b64) {
      audio(); if (ctx.state !== 'running') ctx.resume().catch(() => {});
      const f = pcm16ToFloat(new Int16Array(b64ToBytes(b64).buffer));
      const buffer = ctx.createBuffer(1, f.length, RATE); buffer.copyToChannel(f, 0);
      const src = ctx.createBufferSource(); src.buffer = buffer; src.connect(dest);
      const now = ctx.currentTime;
      if (nextAt < now) { const gap = now - nextAt; if (played && gap < 0.5) { stat.under += 1; stat.maxGap = Math.max(stat.maxGap, Math.round(gap * 1000)); } nextAt = now + LEAD; }
      src.start(nextAt); nextAt += buffer.duration; played = true;
    },
    /** What the meeting said since the last pull: base64 PCM16 24 kHz, when its first sample was taken (ms) and the counters. */
    pull() {
      const all = new Int16Array(ringLen); let at = 0;
      for (const part of ring) { all.set(part, at); at += part.length; }
      ring.length = 0; ringLen = 0;
      const first = t0; t0 = 0;
      return { b64: bytesToB64(new Uint8Array(all.buffer)), t0: first, ...stat };
    },
  };
  Object.defineProperty(window, '__autarkSeat', { value: api, enumerable: false });
})();`;
}
