// The hidden fixture page. WebCodecs timestamps, not the speed of a screen recorder, set the events.
import {
  ALL_FORMATS, AudioBufferSink, AudioBufferSource, BufferSource, BufferTarget, CanvasSink, CanvasSource,
  Input, Output, WebMOutputFormat,
} from 'mediabunny';

export async function make(): Promise<string> {
  const canvas = new OffscreenCanvas(768, 432);
  const g = canvas.getContext('2d')!;
  const target = new BufferTarget();
  const output = new Output({ format: new WebMOutputFormat(), target });
  const video = new CanvasSource(canvas, { codec: 'vp8', bitrate: 800_000 });
  const audio = new AudioBufferSource({ codec: 'opus', bitrate: 64_000 });
  output.addVideoTrack(video);
  output.addAudioTrack(audio);
  await output.start();
  for (let i = 0; i < 64; i++) {
    // Two seconds of still blue, then a white marker moving across green at 320 px/s.
    const time = i / 16;
    g.fillStyle = time < 2 ? '#203090' : '#00c020';
    g.fillRect(0, 0, canvas.width, canvas.height);
    g.fillStyle = 'white';
    if (time >= 2) g.fillRect((time - 2) * 320, 104, 112, 224);
    const sound = new AudioBuffer({ numberOfChannels: 1, length: 3000, sampleRate: 48_000 });
    if (time >= 2.25 && time < 3.25) { // only the requested second has sound
      const samples = sound.getChannelData(0);
      for (let j = 0; j < samples.length; j++) samples[j] = 0.4 * Math.sin(2 * Math.PI * j / 100);
    }
    await video.add(time, 1 / 16);
    await audio.add(sound);
  }
  await output.finalize();
  let binary = '';
  for (const byte of new Uint8Array(target.buffer!)) binary += String.fromCharCode(byte);
  return btoa(binary);
}

const bytes = (base64: string) => Uint8Array.from(atob(base64), (ch) => ch.charCodeAt(0));

/** Measure the left edge of the white marker across the middle row, in original pixels. */
function picture(image: CanvasImageSource) {
  const g = new OffscreenCanvas(96, 54).getContext('2d')!;
  g.drawImage(image, 0, 0, 96, 54);
  const row = g.getImageData(0, 27, 96, 1).data;
  const offset = row.findIndex((value, i) => i % 4 === 0 && value > 200);
  return { green: row[1], blue: row[2], x: offset < 0 ? -1 : (offset / 4) * 8 };
}

export async function inspect(cut: string, frames: string[]) {
  const input = new Input({ formats: ALL_FORMATS, source: new BufferSource(bytes(cut)) });
  const video = await input.getPrimaryVideoTrack();
  const audio = await input.getPrimaryAudioTrack();
  if (!video || !audio) throw new Error('Cut must have both picture and sound');
  const sink = new CanvasSink(video);
  const pictures = [];
  for (const time of [0.25, 0.75]) {
    const frame = await sink.getCanvas(time);
    if (!frame) throw new Error('No picture at ' + time);
    pictures.push(picture(frame.canvas));
  }
  const sample = await new AudioBufferSink(audio).getBuffer(0.5);
  const peak = sample?.buffer.getChannelData(0).reduce((max, v) => Math.max(max, Math.abs(v)), 0) ?? 0;
  const duration = await input.computeDuration();
  input.dispose();
  const images = [];
  for (const frame of frames) {
    const bitmap = await createImageBitmap(new Blob([bytes(frame)], { type: 'image/jpeg' }));
    images.push({ width: bitmap.width, height: bitmap.height, ...picture(bitmap) });
    bitmap.close();
  }
  return { pictures, peak, duration, images };
}
