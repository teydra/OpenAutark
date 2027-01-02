// A stand-in for Google Meet that several browsers can be in at once: a small https server hands out the page and passes the
// browsers' offers on; sound and pictures run directly between them. Served as https://meet.google.com through Chrome's own
// host rule, so no request leaves the machine. The page opened with #host is the person outside: a 1000 Hz beep and an orange picture.
//   const room = await roomServer({ key, cert }); room.port; room.log; room.close()
// Owns: that page and its server. Never: the real service, anything of Autark.
import { createServer } from 'node:https';
import { networkInterfaces } from 'node:os';

/** Runs in the page. */
function meet() {
  const post = (path, body) => fetch(path, { method: 'POST', body: JSON.stringify(body), keepalive: path === '/io/leave' }).then((answer) => answer.json());
  const say = (text, ...labels) => {
    document.querySelector('#say').textContent = text;
    document.querySelector('#bar').replaceChildren(...labels.map(([label, press]) => {
      const button = Object.assign(document.createElement('button'), { textContent: label, onclick: press });
      button.setAttribute('aria-label', label);
      return button;
    }));
  };
  const host = location.hash === '#host';
  const me = window.room = { id: '', name: '', peers: new Map(), presses: 0 };
  let sound, film = null, ctx;

  function made() {
    const out = ctx.createMediaStreamDestination();
    const loud = ctx.createGain();
    loud.gain.value = 0;
    loud.connect(out);
    const voice = ctx.createOscillator();
    voice.frequency.value = 1000;
    voice.connect(loud);
    voice.start();
    setInterval(() => { loud.gain.setValueAtTime(0.25, ctx.currentTime); loud.gain.setValueAtTime(0, ctx.currentTime + 0.3); }, 2000);
    const canvas = Object.assign(document.createElement('canvas'), { width: 640, height: 360 });
    const pen = canvas.getContext('2d');
    setInterval(() => { pen.fillStyle = '#e07000'; pen.fillRect(0, 0, 640, 360); }, 100);
    return [out.stream.getAudioTracks()[0], canvas.captureStream(10).getVideoTracks()[0]];
  }

  function peer(id, name) {
    const pc = new RTCPeerConnection();
    const one = { id, name, pc, spectrum: null, video: null, track: {} };
    me.peers.set(id, one);
    pc.ontrack = ({ track }) => {
      const stream = new MediaStream([track]);
      one.track[track.kind] = track;
      if (track.kind === 'video') {
        one.video = Object.assign(document.createElement('video'), { srcObject: stream, muted: true, width: 480, height: 270 });
        one.video.dataset.name = name;
        document.body.append(one.video);
        void one.video.play();
        return;
      }
      one.element = Object.assign(new Audio(), { srcObject: stream });
      void one.element.play();
      one.spectrum = ctx.createAnalyser();
      one.spectrum.fftSize = 4096;
      one.spectrum.smoothingTimeConstant = 0;
      ctx.createMediaStreamSource(stream).connect(one.spectrum);
    };
    return one;
  }
  const gathered = (pc) => new Promise((done) => {
    if (pc.iceGatheringState === 'complete') done();
    else pc.addEventListener('icegatheringstatechange', () => { if (pc.iceGatheringState === 'complete') done(); });
  });
  const gone = (id) => { const one = me.peers.get(id); one?.pc.close(); one?.video?.remove(); me.peers.delete(id); };

  async function take({ from, name, kind, sdp }) {
    if (kind === 'left') return gone(from);
    if (kind === 'answer') return me.peers.get(from)?.pc.setRemoteDescription({ type: 'answer', sdp });
    const one = peer(from, name);
    one.pc.addTrack(sound, new MediaStream([sound]));
    await one.pc.setRemoteDescription({ type: 'offer', sdp });
    const video = one.pc.getTransceivers().find(({ receiver }) => receiver.track.kind === 'video');
    video.direction = 'sendrecv';
    one.camera = video.sender;
    if (film) await video.sender.replaceTrack(film);
    await one.pc.setLocalDescription(await one.pc.createAnswer());
    await gathered(one.pc);
    await post('/io/send', { to: from, from: me.id, name: me.name, kind: 'answer', sdp: one.pc.localDescription.sdp });
  }

  async function enter() {
    ctx = new AudioContext();
    await ctx.resume();
    if (host) [sound, film] = made();
    else sound = (await navigator.mediaDevices.getUserMedia({ audio: true })).getAudioTracks()[0];
    const { id, others } = await post('/io/join', { name: me.name, host });
    me.id = id;
    for (const other of others) {
      const one = peer(other.id, other.name);
      one.pc.addTrack(sound, new MediaStream([sound]));
      one.camera = one.pc.addTransceiver('video', { direction: 'sendrecv' }).sender;
      if (film) await one.camera.replaceTrack(film);
      await one.pc.setLocalDescription(await one.pc.createOffer());
      await gathered(one.pc);
      await post('/io/send', { to: other.id, from: id, name: me.name, kind: 'offer', sdp: one.pc.localDescription.sdp });
    }
    setInterval(async () => { if (me.id) for (const note of await post('/io/inbox', { id: me.id })) void take(note); }, 200);
    const bye = () => { void post('/io/leave', { id: me.id }); me.id = ''; for (const key of [...me.peers.keys()]) gone(key); say("You've left the meeting"); };
    addEventListener('pagehide', () => { if (me.id) void post('/io/leave', { id: me.id }); });
    say('', ['Leave call', bye], ['Turn on camera', async () => {
      me.presses++;
      film = (await navigator.mediaDevices.getUserMedia({ video: true })).getVideoTracks()[0];
      for (const one of me.peers.values()) await one.camera?.replaceTrack(film);
      say('', ['Leave call', bye], ['Turn off camera', () => undefined]);
    }]);
  }

  /** What arrives from each person in `ms`: the loudest of each tone in dB, size and middle colour of the picture. */
  me.look = async (tones, ms) => {
    const all = [...me.peers.values()].map((one) => ({ one, loud: tones.map(() => -200) }));
    for (const end = performance.now() + ms; performance.now() < end; await new Promise((done) => setTimeout(done, 50))) {
      for (const { one, loud } of all) {
        if (!one.spectrum) continue;
        const data = new Float32Array(one.spectrum.frequencyBinCount);
        one.spectrum.getFloatFrequencyData(data);
        const width = ctx.sampleRate / one.spectrum.fftSize;
        tones.forEach((tone, at) => { for (let bin = Math.round((tone - 20) / width); bin <= (tone + 20) / width; bin++) loud[at] = Math.max(loud[at], data[bin]); });
      }
    }
    return all.map(({ one, loud }) => {
      let colour = null;
      if (one.video?.videoWidth) {
        const canvas = Object.assign(document.createElement('canvas'), { width: 16, height: 9 });
        const pen = canvas.getContext('2d');
        pen.drawImage(one.video, 0, 0, 16, 9);
        colour = [...pen.getImageData(8, 4, 1, 1).data.slice(0, 3)];
      }
      return { name: one.name, state: one.pc.connectionState, loud: loud.map(Math.round), size: one.video ? `${one.video.videoWidth}x${one.video.videoHeight}` : '', colour };
    });
  };

  if (host) { me.name = 'Person outside'; document.querySelector('input').remove(); return void enter(); }
  const field = document.querySelector('input');
  say('', ['Ask to join', () => {
    me.name = field.value;
    if (!me.name) return;
    field.remove();
    say('Asking to be let in');
    setTimeout(() => void enter(), 2_500);
  }]);
}

const html = `<!doctype html><html><head><meta charset="utf-8"><title>Meet</title></head><body style="background:#202124;color:#fff">
<input type="text" aria-label="Your name"><p id="say"></p><div id="bar"></div><script>(${meet})()</script></body></html>`;

export async function roomServer({ key, cert }) {
  const people = new Map(); // id → { name, host, inbox }
  const log = [];
  let count = 0;
  // The browsers hide their addresses behind names of the local network; here all of them are this machine.
  const here = Object.values(networkInterfaces()).flat().find((one) => one.family === 'IPv4' && !one.internal)?.address ?? '127.0.0.1';
  const note = (what, name) => log.push({ at: Date.now(), what, name, inside: [...people.values()].map((one) => one.name) });
  const leave = (id) => {
    const one = people.get(id);
    if (!one) return;
    people.delete(id);
    for (const other of people.values()) other.inbox.push({ kind: 'left', from: id });
    note('left', one.name);
  };
  const answers = {
    '/io/join': ({ name, host }) => {
      const id = String(++count);
      const others = [...people].map(([other, { name: known }]) => ({ id: other, name: known }));
      people.set(id, { name, host: host === true, inbox: [], seen: Date.now() });
      note('joined', name);
      return { id, others };
    },
    '/io/send': ({ to, ...rest }) => {
      if (rest.sdp) rest.sdp = rest.sdp.replace(/[0-9a-f-]{36}\.local/g, here);
      people.get(to)?.inbox.push(rest);
      return {};
    },
    '/io/inbox': ({ id }) => { const one = people.get(id); if (one) one.seen = Date.now(); return one ? one.inbox.splice(0) : []; },
    '/io/leave': ({ id }) => { leave(id); return {}; },
  };
  const silent = setInterval(() => { for (const [id, one] of people) if (Date.now() - one.seen > 8_000) leave(id); }, 1_000); // its browser is gone
  const server = createServer({ key, cert }, async (request, response) => {
    const act = answers[request.url];
    if (!act) { response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); return response.end(html); }
    let body = '';
    for await (const part of request) body += part;
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(JSON.stringify(act(JSON.parse(body || '{}'))));
  });
  await new Promise((done) => { server.listen(0, '127.0.0.1', done); });
  return { port: server.address().port, log, inside: () => [...people.values()].map((one) => one.name), close: () => { clearInterval(silent); server.closeAllConnections(); server.close(); } };
}
