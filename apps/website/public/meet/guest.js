import { guestLink } from './ui/meeting/guest-link.js';

const el = (id) => document.getElementById(id);
const status = (message) => { el('status').textContent = message; };
const fragment = location.hash.slice(1);
history.replaceState(null, '', location.pathname);
let session;
let talking = false;
if (!fragment) {
  status('Open the full invitation link from the host.');
  el('join').hidden = true;
}

el('join').onsubmit = async (e) => {
  e.preventDefault();
  el('join').hidden = true;
  status('Connecting…');
  try {
    session = await guestLink({
      ready() {
        status('Connected · Messages are visible to the host and guests.');
        el('room').hidden = false;
      },
      line({ name, text }) {
        const log = el('log');
        const line = document.createElement('p');
        const author = document.createElement('strong');
        author.textContent = name + ': ';
        line.append(author, text);
        log.append(line);
        if (log.childElementCount > 100) log.firstChild.remove();
        log.scrollTop = log.scrollHeight;
      },
      count() {},
      ended() {
        status(el('room').hidden ? 'Cannot join. Check the link or ask the host for a new one.' : 'Disconnected from the meeting.');
        el('room').hidden = true;
        el('log').replaceChildren();
        el('join').hidden = false;
        el('text').value = '';
        talking = false;
        el('voice').textContent = 'Talk to host';
        session = undefined;
      },
    }, { fragment, name: el('name').value });
  } catch {
    el('join').hidden = false;
    status('Check your name and invitation, or try a newer browser.');
  }
};
el('message').onsubmit = (e) => {
  e.preventDefault();
  if (session?.send(el('text').value)) el('text').value = '';
};
el('voice').onclick = async () => {
  const room = session;
  el('voice').disabled = true;
  try {
    const mic = talking ? undefined : await navigator.mediaDevices.getUserMedia({ audio: true });
    if (room !== session) return mic?.getTracks().forEach((track) => track.stop());
    room.voice(mic);
    talking = !!mic;
    el('voice').textContent = talking ? 'Stop audio' : 'Talk to host';
    status(talking ? 'Microphone on · Direct audio with the host only' : 'Microphone off');
  } catch { status('Microphone unavailable. You can still chat.'); }
  finally { el('voice').disabled = false; }
};
el('leave').onclick = () => session?.close();
window.addEventListener('pagehide', () => session?.close());
