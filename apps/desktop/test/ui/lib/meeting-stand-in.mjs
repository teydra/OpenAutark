// A stand-in for Google Meet's page, answered for https://meet.google.com/… inside the test's own app: no request leaves the PC.
// It asks for a name, lets a guest wait at its door, and then connects them with one person outside: a second connection in the
// same page that says a tone, measures what it hears, shows the guest's camera and, on `filmOutside`, films itself in orange. Codes choose how it ends: "rob-…" asks
// whether a person is joining, "den-…" turns the guest away.
// Owns: that page and reading it through the app's main process. Never: the real service.

/** Runs in the stand-in page. */
function meet(tone) {
  const Outside = RTCPeerConnection.prototype.constructor; // not the seat's: what it hears never counts as the meeting's sound
  const say = (text, ...labels) => {
    document.querySelector('#say').textContent = text;
    document.querySelector('#bar').replaceChildren(...labels.map(([label, press]) => {
      const button = Object.assign(document.createElement('button'), { textContent: label, onclick: press });
      button.setAttribute('aria-label', label);
      return button;
    }));
  };
  const me = window.standIn = { name: '', spectrum: null, presses: 0 };
  const video = document.querySelector('video');
  async function enter() {
    const ctx = new AudioContext();
    await ctx.resume();
    const mine = await navigator.mediaDevices.getUserMedia({ audio: true });
    const client = new RTCPeerConnection();
    const person = new Outside();
    Object.assign(me, { client, person });
    client.onicecandidate = ({ candidate }) => person.addIceCandidate(candidate ?? undefined);
    person.onicecandidate = ({ candidate }) => client.addIceCandidate(candidate ?? undefined);
    client.addTrack(mine.getAudioTracks()[0], mine);
    const camera = client.addTransceiver('video', { direction: 'sendrecv' });
    const voice = ctx.createOscillator();
    const loud = ctx.createGain();
    const out = ctx.createMediaStreamDestination();
    voice.frequency.value = tone;
    loud.gain.value = 0.2;
    voice.connect(loud).connect(out);
    voice.start();
    setInterval(() => { loud.gain.value = loud.gain.value ? 0 : 0.2; }, 400);
    person.addTrack(out.stream.getAudioTracks()[0], out.stream);
    person.ontrack = ({ track }) => {
      const stream = new MediaStream([track]);
      if (track.kind === 'video') { video.srcObject = stream; void video.play(); return; }
      const element = Object.assign(new Audio(), { srcObject: stream, volume: 0 });
      void element.play();
      const spectrum = ctx.createAnalyser();
      spectrum.fftSize = 4096;
      ctx.createMediaStreamSource(stream).connect(spectrum);
      Object.assign(me, { spectrum, element });
    };
    await client.setLocalDescription(await client.createOffer());
    await person.setRemoteDescription(client.localDescription);
    const theirs = person.getTransceivers().find(({ receiver }) => receiver.track.kind === 'video');
    theirs.direction = 'sendrecv';
    me.film = async () => {
      const canvas = Object.assign(document.createElement('canvas'), { width: 640, height: 360 });
      const pen = canvas.getContext('2d');
      setInterval(() => { pen.fillStyle = '#e07000'; pen.fillRect(0, 0, 640, 360); }, 100);
      await theirs.sender.replaceTrack(canvas.captureStream(10).getVideoTracks()[0]);
    };
    await person.setLocalDescription(await person.createAnswer());
    await client.setRemoteDescription(person.localDescription);
    const bye = () => { client.close(); person.close(); say("You've left the meeting"); };
    say('', ['Leave call', bye], ['Turn on camera', async () => {
      me.presses++;
      const film = await navigator.mediaDevices.getUserMedia({ video: true });
      await camera.sender.replaceTrack(film.getVideoTracks()[0]);
      say('', ['Leave call', bye], ['Turn off camera', () => undefined]);
    }]);
  }
  const field = document.querySelector('input');
  say('', ['Ask to join', () => {
    me.name = field.value;
    if (!me.name) return;
    field.remove();
    if (location.pathname.startsWith('/rob')) return say('Please verify you are human to go on');
    if (location.pathname.startsWith('/den')) return say('Your request to join was denied');
    say('Asking to be let in');
    setTimeout(() => void enter(), 2_500);
  }]);
}

const html = (tone) => `<!doctype html><html><head><meta charset="utf-8"><title>Meet</title></head><body>
<input type="text" aria-label="Your name"><p id="say"></p><div id="bar"></div><video muted width="1280" height="720"></video><script>(${meet})(${tone})</script></body></html>`;

/** From now on every new window session of `app` gets the stand-in for the service. */
export const standIn = (app, tone) => app.evaluate(({ app: electron }, body) => {
  electron.on('session-created', (session) => session.protocol.handle('https', () => new Response(body, { headers: { 'content-type': 'text/html; charset=utf-8' } })));
}, html(tone));

/** The open stand-in pages: path, the guest's name, how often the camera button was pressed, and whether the window is heard here. */
export const meetings = (app) => app.evaluate(async ({ BrowserWindow }) => {
  const open = BrowserWindow.getAllWindows().filter((one) => one.webContents.getURL().startsWith('https://meet.google.com/'));
  return Promise.all(open.map(async (one) => ({ path: new URL(one.webContents.getURL()).pathname, muted: one.webContents.isAudioMuted(), visible: one.isVisible(), ...await one.webContents.executeJavaScript('({ name: standIn.name, presses: standIn.presses, connected: !!standIn.spectrum, film: document.querySelector("video").videoWidth, seat: window.autarkSeat.state() })') })));
});

/** The loudest of each tone (dB) the person outside heard in `ms`. */
export const heardOutside = (app, tones, ms = 3_000) => app.evaluate(({ BrowserWindow }, [code]) => BrowserWindow.getAllWindows().find((one) => one.webContents.getURL().startsWith('https://meet.google.com/')).webContents.executeJavaScript(code, true),
  [`(${listen})(standIn.spectrum, ${JSON.stringify(tones)}, ${ms})`]);

/** The person outside switches a camera on: an orange picture. */
export const filmOutside = (app) => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((one) => one.webContents.getURL().startsWith('https://meet.google.com/')).webContents.executeJavaScript('standIn.film()', true));

/** The guest's camera as the person outside sees it: a PNG. */
export const pictureOutside = async (app) => Buffer.from((await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((one) => one.webContents.getURL().startsWith('https://meet.google.com/')).webContents.executeJavaScript(`(() => {
  const video = document.querySelector('video');
  const canvas = Object.assign(document.createElement('canvas'), { width: video.videoWidth, height: video.videoHeight });
  canvas.getContext('2d').drawImage(video, 0, 0);
  return canvas.toDataURL('image/png');
})()`, true))).split(',')[1], 'base64');

/** Runs in a page: the loudest of each tone in dB. */
export async function listen(spectrum, tones, ms) {
  const data = new Float32Array(spectrum.frequencyBinCount);
  const width = spectrum.context.sampleRate / spectrum.fftSize;
  const loudest = tones.map(() => -200);
  for (const end = performance.now() + ms; performance.now() < end; await new Promise((done) => setTimeout(done, 50))) {
    spectrum.getFloatFrequencyData(data);
    tones.forEach((tone, at) => { for (let bin = Math.round((tone - 25) / width); bin <= (tone + 25) / width; bin++) loudest[at] = Math.max(loudest[at], data[bin]); });
  }
  return loudest.map(Math.round);
}
