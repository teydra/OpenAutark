// What an agent's hidden meeting window runs in the page before the meeting service's own code (19.12.2026). The page gets
// an invented microphone and screen instead of this PC's, and the window itself is the other end of the agent's voice call:
// what the meeting says goes to the voice, what the voice says goes to the meeting, and neither ever comes back (no echo).
// A whole call's seat (`camera`) also has an invented camera: the names of who is in that call. An agent's own seat with a
// portrait has the same camera showing that portrait and its name (`face`).
// Frames of the same origin share one seat (Zoom joins inside a frame).
// Owns: the seat object main talks to (window.autarkSeat), the two sound paths, the shared picture and its crop.
// Never: reads anything outside itself – Electron sends this one function into the page as text (preload/meeting.ts) –,
// hands the page a real device, or decides anything: main calls it (main/meeting-window.ts).

import type { MeetingCrop, MeetingPage } from '../shared/model/outside-meeting.ts';

/** What main calls, and what the page's other frames need. */
export interface Seat extends MeetingPage {
  hear(track: MediaStreamTrack): void;
  mic(): MediaStream;
  screen(): MediaStream | null;
  camera(): MediaStreamTrack;
}

export function meetingPage(camera = false): void {
  type Frame = VideoFrame;
  interface Pipe {
    MediaStreamTrackProcessor: new (init: { track: MediaStreamTrack }) => { readable: ReadableStream<Frame> };
    MediaStreamTrackGenerator: new (init: { kind: 'video' }) => MediaStreamTrack & { writable: WritableStream<Frame> };
  }
  type SeatWindow = Window & typeof globalThis & { autarkSeat?: Seat };
  const here = window as SeatWindow;
  const devices = navigator.mediaDevices;
  if (!devices || typeof RTCPeerConnection !== 'function') return; // no secure page: nothing to join with
  const NativePeer = RTCPeerConnection;
  const nativeUserMedia = devices.getUserMedia.bind(devices);
  const nativeDisplay = devices.getDisplayMedia.bind(devices);

  const make = (): Seat => {
    const ctx = new AudioContext();
    const toMeeting = ctx.createMediaStreamDestination(); // the page's microphone
    const toVoice = ctx.createMediaStreamDestination(); // what the agent hears
    const said = ctx.createGain(); // the voice alone, so it can be cut while shared sound goes on
    said.connect(toMeeting);
    const heard = ctx.createGain();
    heard.connect(toVoice);
    const meter = (node: AudioNode): (() => number) => {
      const analyser = ctx.createAnalyser();
      const data = new Float32Array(analyser.fftSize);
      node.connect(analyser);
      return () => { analyser.getFloatTimeDomainData(data); return Math.min(1, Math.hypot(...data) / Math.sqrt(data.length)); };
    };
    const heardLevel = meter(heard);
    const saidLevel = meter(said);
    const voices = new Set<MediaStreamTrack>();
    const playing = new Set<HTMLAudioElement>();

    /** A remote track reaches Web Audio only while an element plays it; the window is muted, so nobody hears that. */
    const join = (track: MediaStreamTrack, into: AudioNode, gone?: () => void): void => {
      const stream = new MediaStream([track]);
      const element = new Audio();
      element.srcObject = stream;
      element.volume = 0;
      void element.play().catch(() => undefined);
      playing.add(element);
      const source = ctx.createMediaStreamSource(stream);
      source.connect(into);
      track.addEventListener('ended', () => { source.disconnect(); element.srcObject = null; playing.delete(element); gone?.(); });
    };

    let leg: RTCPeerConnection | null = null;
    let shared: { stream: MediaStream; take(): void; stop(): void } | null = null;
    let taken = false;
    let round = 0; // a share that is still starting when it is stopped ends itself
    const unshare = (): void => { round++; const last = shared; shared = null; taken = false; last?.stop(); };

    /** The same picture cut to `crop`. A still screen sends no frames, so the last one is repeated. */
    const cropped = (track: MediaStreamTrack, crop: MeetingCrop): { track: MediaStreamTrack; stop(): void } => {
      const { MediaStreamTrackProcessor: Processor, MediaStreamTrackGenerator: Generator } = window as unknown as Pipe;
      const out = new Generator({ kind: 'video' });
      const reader = new Processor({ track }).readable.getReader();
      const writer = out.writable.getWriter();
      const even = (value: number): number => Math.max(0, Math.floor(value / 2) * 2);
      const now = (): number => Math.round(performance.now() * 1000);
      let last: Frame | null = null;
      let on = true;
      let at = 0;
      const send = (frame: Frame): void => { at = performance.now(); writer.write(frame).catch(() => frame.close()); };
      const again = setInterval(() => { if (last && performance.now() - at > 450) send(new VideoFrame(last, { timestamp: now() })); }, 500);
      void (async () => {
        while (on) {
          const { value: frame, done } = await reader.read();
          if (done || !frame) break;
          const { displayWidth: full, displayHeight: high } = frame;
          const x = even(crop.x * full);
          const y = even(crop.y * high);
          const width = Math.max(2, even(Math.min(crop.width * full, full - x)));
          const height = Math.max(2, even(Math.min(crop.height * high, high - y)));
          const part = new VideoFrame(frame, { visibleRect: { x, y, width, height }, displayWidth: width, displayHeight: height, timestamp: now() });
          frame.close();
          last?.close();
          last = part.clone();
          send(part);
        }
      })().catch(() => undefined);
      return { track: out, stop: () => { on = false; clearInterval(again); void reader.cancel().catch(() => undefined); last?.close(); last = null; out.stop(); } };
    };

    let names: string[] = [];
    /** An agent's own seat: its portrait, once the image has loaded, and its name under it. */
    let face: { picture: HTMLImageElement; name: string } | null = null;
    let film: MediaStreamTrack | null = null;
    let films: MediaStreamTrack[] = [];
    /** A card with the names. It is sent again and again, as a camera would: who joins later gets a picture too. */
    const filmed = (): MediaStreamTrack => {
      const { MediaStreamTrackGenerator: Generator } = window as unknown as Pipe;
      const out = new Generator({ kind: 'video' });
      const writer = out.writable.getWriter();
      const canvas = document.createElement('canvas');
      canvas.width = 1280;
      canvas.height = 720;
      const pen = canvas.getContext('2d')!;
      let drawn = '';
      const key = (): string => (face ? `face:${face.name}` : names.join('\n'));
      const draw = (): void => {
        drawn = key();
        pen.fillStyle = '#16181d';
        pen.fillRect(0, 0, 1280, 720);
        if (face) { // the portrait fills the height, cut to a square from its middle; the name stands on it, as a camera tile would show it
          const { picture, name } = face;
          const side = Math.min(picture.naturalWidth, picture.naturalHeight) || 1;
          pen.drawImage(picture, (picture.naturalWidth - side) / 2, (picture.naturalHeight - side) / 2, side, side, 280, 0, 720, 720);
          pen.fillStyle = 'rgba(0, 0, 0, 0.55)';
          pen.fillRect(280, 640, 720, 80);
          pen.textAlign = 'center';
          pen.textBaseline = 'middle';
          pen.fillStyle = '#ffffff';
          pen.font = '600 40px system-ui, sans-serif';
          pen.fillText(name, 640, 680, 680);
          return;
        }
        pen.textAlign = 'center';
        pen.textBaseline = 'middle';
        pen.fillStyle = '#9aa3b2';
        pen.font = '34px system-ui, sans-serif';
        pen.fillText('In this call on Autark', 640, 80);
        const rows = names.length > 16 ? [...names.slice(0, 15), `and ${names.length - 15} more`] : names;
        const columns = rows.length > 6 ? 2 : 1;
        const lines = Math.ceil(rows.length / columns);
        const step = Math.min(110, 560 / Math.max(1, lines));
        pen.fillStyle = '#ffffff';
        pen.font = `600 ${Math.round(step * 0.58)}px system-ui, sans-serif`;
        for (const [at, name] of rows.entries()) pen.fillText(name, columns === 1 ? 640 : at % 2 ? 950 : 330, 400 + (Math.floor(at / columns) - (lines - 1) / 2) * step, columns === 1 ? 1200 : 580);
      };
      draw();
      setInterval(() => {
        if (drawn !== key()) draw();
        const frame = new VideoFrame(canvas, { timestamp: Math.round(performance.now() * 1000) });
        writer.write(frame).catch(() => frame.close());
      }, 200);
      return out;
    };

    return {
      roster: (next) => { names = next; },
      face: (image, name) => new Promise<void>((done, fail) => {
        if (!image.startsWith('data:image/')) { fail(new Error('a portrait is a data:image URL')); return; }
        const picture = new Image();
        picture.onload = () => { face = { picture, name }; done(); };
        picture.onerror = () => fail(new Error('the portrait did not load'));
        picture.src = image;
      }),
      camera: () => { film ??= filmed(); const mine = film.clone(); films.push(mine); return mine; },
      hear: (track) => {
        if (track.kind !== 'audio' || voices.has(track)) return;
        voices.add(track);
        join(track, heard, () => voices.delete(track));
      },
      mic: () => toMeeting.stream.clone(),
      screen: () => { shared?.take(); taken = shared !== null; return shared?.stream ?? null; },
      voice: (on) => { said.gain.value = on ? 1 : 0; },
      offer: async () => {
        await ctx.resume();
        const last = leg;
        const pc = leg = new NativePeer();
        pc.addTrack(toVoice.stream.getAudioTracks()[0], toVoice.stream);
        pc.ontrack = ({ track }) => join(track, said);
        pc.createDataChannel('oai-events', { ordered: true }); // Live expects it
        await pc.setLocalDescription(await pc.createOffer());
        last?.close();
        if (pc.iceGatheringState !== 'complete') await new Promise<void>((done) => {
          setTimeout(done, 2000);
          pc.addEventListener('icegatheringstatechange', () => { if (pc.iceGatheringState === 'complete') done(); });
        });
        return pc.localDescription!.sdp;
      },
      answer: async (sdp) => { await leg?.setRemoteDescription({ type: 'answer', sdp }); },
      share: async (crop, sound) => {
        unshare();
        const mine = round;
        const stream = await nativeDisplay({ video: { frameRate: 15 }, audio: sound.pc });
        const [picture] = stream.getVideoTracks();
        const own = sound.mic ? await nativeUserMedia({ audio: true }).catch((error: unknown) => { for (const track of stream.getTracks()) track.stop(); throw error; }) : null;
        if (mine !== round) { for (const track of [...stream.getTracks(), ...own?.getTracks() ?? []]) track.stop(); throw new Error('stopped before it started'); }
        const extra = [stream, own].filter((one) => one?.getAudioTracks().length).map((one) => ctx.createMediaStreamSource(one!));
        const cut = crop ? cropped(picture, crop) : null;
        const shown = new MediaStream([cut?.track ?? picture]);
        // The sound goes out only with the picture: a service that never takes it must not hear this PC meanwhile.
        shared = { stream: shown, take: () => { for (const source of extra) source.connect(toMeeting); }, stop: () => {
          for (const source of extra) source.disconnect();
          cut?.stop();
          for (const track of [...stream.getTracks(), ...own?.getTracks() ?? []]) track.stop();
          for (const track of shown.getTracks()) track.dispatchEvent(new Event('ended')); // a track stopped here does not say so itself
        } };
        const over = (): void => { if (shared?.stream === shown) unshare(); }; // the sound goes with the picture
        picture.addEventListener('ended', over); // the shown window was closed
        for (const track of shown.getTracks()) { const stop = track.stop.bind(track); track.stop = () => { stop(); over(); }; } // the service stopped it
        const { width = 0, height = 0 } = picture.getSettings();
        return { width: Math.round(width * (crop?.width ?? 1)), height: Math.round(height * (crop?.height ?? 1)) };
      },
      unshare,
      state: () => ({ heard: heardLevel(), spoken: saidLevel(), voices: voices.size, leg: leg?.connectionState ?? 'none', sharing: shared !== null, taken, filmed: (films = films.filter((track) => track.readyState === 'live')).some((track) => track.enabled), faced: face !== null }),
    };
  };

  let top: SeatWindow | null = null;
  try { top = window.top as SeatWindow; void top.location.href; } catch { top = null; } // a frame of another site has no seat
  const seat = top === here ? here.autarkSeat ??= make() : top?.autarkSeat;
  if (!seat) return;

  const about = { deviceId: 'default', groupId: 'autark', kind: 'audioinput' as const, label: 'Autark' };
  const refuse = (name: string, text: string): Promise<never> => Promise.reject(new DOMException(text, name));
  const all = camera ? [about, { ...about, deviceId: 'autark-names', kind: 'videoinput' as const }] : [about];
  devices.enumerateDevices = async () => all.map((one) => ({ ...one, toJSON: () => one }));
  devices.getUserMedia = async (wanted) => {
    const tracks = [...(wanted?.audio ? seat.mic().getTracks() : []), ...(wanted?.video && camera ? [seat.camera()] : [])];
    return tracks.length ? new MediaStream(tracks) : refuse('NotFoundError', 'Requested device not found');
  };
  devices.getDisplayMedia = async () => seat.screen() ?? refuse('NotAllowedError', 'Permission denied');
  here.RTCPeerConnection = new Proxy(NativePeer, {
    construct(target, args, self) {
      const pc = Reflect.construct(target, args, self) as RTCPeerConnection;
      pc.addEventListener('track', ({ track }) => seat.hear(track));
      return pc;
    },
  });
}
