// The floating to-do button's page (float-bar.ts holds the state): self-contained HTML, no library, served at
// wf-file://float/ in the button's own session. It draws the view main sends back after every action – the dot, the
// panel or the edge tab – and posts the person's actions as JSON to wf-file://float/act. Dragging moves the window by
// pointer screen coordinates (one move in flight at a time, the newest wins); a press that does not travel is a tap.
// Einfach-Runde 29.11.2026: one recording path (lib/microphone.ts → shared/voice/wav.ts), WAV only, silence checked once: this
// page has no capture or WAV writer of its own – it carries shared/voice/capture.ts (openCapture, the app's one microphone
// graph) and shared/voice/wav.ts (pcm16Wav) as their own source, which is why those functions are self-contained.
// Dictation: the microphone's audio at 16 kHz, kept as PCM while the mic is on and posted as one WAV when it stops. While a
// take records or is heard the panel's × cancels it (the recording is thrown away, late words go nowhere – act 'unhear';
// the owner's + → × of feedback FCMWNSOZ 20.11.2026, this panel has no +) and Send takes its words along.
// Owner 18.11.2026: holding the dot (HOLD_MS without moving) is the quick task – the screen at the hold's start, the
// words while held, sent at the release (act 'hold' then 'quick'); without a microphone the hold opens the panel.
// CEO 15.12.2026: no pop-up menu – a right-click does nothing; the dot's × puts it away (act 'hide'). While the app's
// page holds a call the dot is the call pill – a live mark and who, Open (the app at that chat) and End (act 'hangup') –
// and a folded tab shows the call by its colour. CEO 15.12.2026: the panel is the phone's quick area – head [details arrow]
// [To: Your tasks] [call] [moon] [×], input [screenshot] [text] [mic] [send]; the arrow shows the same rows as the phone (float-quick.ts).
// 18.12.2026: every action has a limit (WAIT_MS), so no tap waits for ever; one without an answer says so and is never sent
// again by itself. The page tells main while it has a recording (act 'take'), so that it is not ended meanwhile.
// Owns: the look and the input of the button. Never: talks to anything but its own /act, keeps text or audio after a
// post, or loads anything from outside.

import { microphoneConstraints, openCapture } from '../shared/voice/capture.ts';
import { pcm16Bytes, pcm16Wav, resample } from '../shared/voice/wav.ts';
import { BUBBLE_BG, markSvg } from '../shared/brand/autark-mark.ts';
import { loaderHtml } from '../shared/brand/loader.ts';
import { QUICK_WORDS } from './float-quick.ts';

/** The longest take: hearing decodes 20 minutes of a file (AUDIO_DECODE_LIMITS.maxMs); the page ends one before that. */
export const TAKE_MS = 19 * 60_000;

/** The dot is the Autark mark on the phone's round colour, as on the phone (owner 15.12.2026: no box with a tick). */
const MARK = markSvg(22).replace('<svg ', '<svg class="mark" ');

/** In a line of the area, as lib/ui.tsx's inline Spinner. */
const LOADING = loaderHtml(14).replace('class="spinner"', 'class="spinner in-line"');

const ICONS: Record<string, string> = {
  shot: '<path d="M4 8a2 2 0 0 1 2-2h2l2-2h4l2 2h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z"/><circle cx="12" cy="12.5" r="3.5"/>',
  mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>',
  call: '<path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2"/>',
  send: '<path d="M12 19V5M5 12l7-7 7 7"/>',
  down: '<path d="M6 9l6 6 6-6"/>',
  up: '<path d="M6 15l6-6 6 6"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  moon: '<path d="M21 13A9 9 0 0 1 11 3a9 9 0 1 0 10 10Z"/>',
  app: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18"/>',
  end: '<path d="M3 15c5-4.5 13-4.5 18 0l-2.5 2.5-3.5-1.5v-2.5a10 10 0 0 0-6 0V16l-3.5 1.5z"/>',
};

// CEO 17.12.2026 ("immer noch dieses alte Design"): the app's own tokens (ui/styles/tokens.css, light and dark) – the
// panel and the pill are the composer's surface, line and round send button; the theme follows the app (nativeTheme).
const STYLE = `
:root { color-scheme: light; --surface: #fff; --text: #1a1c1f; --muted: #72767c; --line: #dadcde; --hover: #e9eaec; --field: #f3f3f3; --danger: #c94a4a; --success: #2f9e5f; --signal: #ff4f00; }
@media (prefers-color-scheme: dark) { :root { color-scheme: dark; --surface: #2b2b2b; --text: #ececec; --muted: #aaa; --line: #454545; --hover: #343434; --field: #343434; --danger: #e07a7a; --success: #6cc08f; } }
* { box-sizing: border-box; }
html, body { margin: 0; height: 100%; background: transparent; overflow: hidden; font: 13px/1.3 "Segoe UI", -apple-system, system-ui, sans-serif; color: var(--text); user-select: none; }
svg { width: 18px; height: 18px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; pointer-events: none; }
button { all: unset; display: grid; place-items: center; width: 30px; height: 30px; border-radius: 50%; color: var(--muted); cursor: pointer; flex: none; }
button:hover { background: var(--hover); color: var(--text); }
button:focus-visible { outline: 2px solid var(--muted); }
button.on { color: var(--danger); }
button.go { background: var(--text); color: var(--surface); }
button.go:hover { background: var(--text); opacity: .86; }
#dot { position: fixed; inset: 0; border-radius: 50%; background: ${BUBBLE_BG}; display: grid; place-items: center; cursor: grab; touch-action: none; }
svg.mark { width: 22px; height: 22px; stroke: none; }
#dot.done { background: var(--success); }
#dot.rec { background: var(--danger); }
#dot.busy { opacity: .6; }
#dot.ear::after, #tab.ear::after { content: ""; position: absolute; left: 1px; bottom: 1px; width: 10px; height: 10px; border-radius: 50%; background: var(--signal); border: 2px solid var(--surface); pointer-events: none; }
#tab.ear::after { left: 0; width: 6px; height: 6px; border: 0; }
#note.ear::before { content: ""; display: inline-block; width: 8px; height: 8px; margin-right: 6px; border-radius: 50%; background: var(--signal); }
#hide { position: absolute; top: 0; right: 0; width: 18px; height: 18px; border-radius: 50%; background: var(--surface); color: var(--text); border: 1px solid var(--line); font-size: 13px; line-height: 15px; text-align: center; cursor: pointer; opacity: 0; transition: opacity .12s; }
#dot:hover #hide { opacity: 1; }
#tab { position: fixed; inset: 0; border-radius: 6px; background: ${BUBBLE_BG}; cursor: pointer; touch-action: none; }
#tab.live { background: var(--success); }
#pill, #panel { position: fixed; inset: 0; background: var(--surface); border: 1px solid var(--line); cursor: grab; touch-action: none; }
#pill { border-radius: 22px; display: flex; align-items: center; gap: 2px; padding: 0 6px 0 12px; }
#who { flex: 1; min-width: 0; display: flex; align-items: center; gap: 8px; height: 100%; }
#who span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.pulse { flex: none; width: 8px; height: 8px; border-radius: 50%; background: var(--success); animation: pulse 1.6s ease-in-out infinite; }
@keyframes pulse { 50% { opacity: .35; } }
.here { animation: here .5s ease-in-out 3; }
@keyframes here { 50% { transform: scale(.7); } }
button.end { background: var(--danger); color: #fff; }
button.end:hover { background: var(--danger); opacity: .86; }
#panel { border-radius: 20px; padding: 6px 8px; display: flex; flex-direction: column; gap: 6px; }
.row { display: flex; align-items: center; gap: 2px; }
#quick { flex: 1; min-height: 0; overflow-y: auto; font-size: 12px; cursor: default; }
#quick > div { padding: 1px 6px; border-radius: 6px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
#quick .q-head { font-size: 11px; color: var(--muted); }
#quick .q-wait { color: var(--text); }
.spinner svg { stroke: none; }
@media (prefers-reduced-motion: reduce) { .spinner * { animation: none !important; } }
#quick [data-go] { cursor: pointer; }
#quick [data-go]:hover { background: var(--hover); }
textarea { all: unset; flex: 1; height: 34px; padding: 7px 10px; border-radius: 17px; background: var(--field); white-space: pre-wrap; overflow-y: auto; user-select: text; font: inherit; cursor: text; }
textarea::placeholder { color: var(--muted); }
#shots { display: flex; gap: 4px; height: 34px; overflow: hidden; align-items: center; }
#shots img { height: 32px; width: 52px; object-fit: cover; border-radius: 6px; border: 1px solid var(--line); cursor: pointer; }
#note { font-size: 12px; color: var(--muted); padding: 0 4px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; flex: 1; }
#note.said { color: var(--danger); }
[hidden] { display: none !important; }
`;

const SCRIPT = `
const icon = (name) => '<svg viewBox="0 0 24 24">' + ICONS[name] + '</svg>';
const $ = (id) => document.getElementById(id);
let view = { look: 'dot', shots: [], text: '' };
let busy = false;
const say = (text) => { const note = $('note'); note.textContent = text || WORDS.to; note.classList.toggle('said', !!text); };

// How long an action may take. Above main's own limits (a shot 10 s, a take's upload and words 180 s, a post with its shots
// and recordings a minute each), so main still works on nothing the person is told to try again. A move: one whose answer
// never came kept the dot where it was for good.
const WAIT_MS = { move: 2000, open: 15000, shot: 15000, hold: 15000, details: 20000, hear: 190000, send: 900000, quick: 900000 };

async function ask(action) {
  const answer = await fetch('wf-file://float/act', { method: 'POST', body: JSON.stringify(action), signal: AbortSignal.timeout(WAIT_MS[action.act] || 5000) });
  if (!answer.ok) throw new Error('refused');
  return answer.json();
}

async function act(action) { // whether main answered; it never throws
  try { render(await ask(action)); return true; } catch { say('No answer. Try again.'); return false; }
}

function render(next) {
  view = next;
  earSync();
  $('dot').hidden = view.look !== 'dot';
  $('tab').hidden = view.look !== 'tab';
  $('panel').hidden = view.look !== 'panel';
  $('pill').hidden = view.look !== 'call';
  $('tab').classList.toggle('live', !!view.call);
  $('name').textContent = view.call ? view.call.title : '';
  $('who').title = view.call ? 'Call with ' + view.call.title + ' · tap: open in the app · drag: move' : '';
  $('dot').classList.toggle('done', !!view.done);
  if (view.done) setTimeout(() => $('dot').classList.remove('done'), 1200);
  if (view.here) {
    const shown = $(view.look === 'call' ? 'pill' : view.look);
    shown.classList.remove('here');
    void shown.offsetWidth; // a second click starts it anew
    shown.classList.add('here');
  }
  const field = $('text');
  if (view.done) { clearTimeout(typed); field.value = view.text || ''; } // sent, also by voice: what went out does not come back
  field.readOnly = !!view.sending;
  if (document.activeElement !== field || field.value === '') field.value = view.text || '';
  if (view.look !== 'panel' && document.activeElement !== field) field.value = view.text || '';
  if (view.add && view.add.n !== added) {
    added = view.add.n;
    if (document.activeElement === field && field.value !== '' && field.value !== view.text) { field.value = [field.value.trim(), view.add.words].filter(Boolean).join(' '); keepText(); }
  }
  $('shots').innerHTML = '';
  view.shots.forEach((src, index) => {
    const img = document.createElement('img');
    img.src = src; img.title = 'Remove this screenshot'; img.alt = 'Screenshot ' + (index + 1);
    img.onclick = () => act({ act: 'drop', index });
    $('shots').append(img);
  });
  say(view.note);
  $('moon').hidden = !view.moon;
  const quick = view.look === 'panel' && view.quick ? view.quick : null; // the arrow's rows, as on the phone
  $('quick').hidden = !quick; $('input').hidden = !!quick; $('shots').hidden = !!quick;
  const details = $('details'); details.innerHTML = icon(quick ? 'down' : 'up'); // as on the phone: up while closed
  details.title = quick ? WORDS.hide : WORDS.show; details.setAttribute('aria-label', details.title);
  $('quick').innerHTML = '';
  for (const line of quick || []) {
    const row = document.createElement('div');
    row.className = 'q-' + line.kind; row.textContent = line.text;
    if (line.kind === 'wait') { row.innerHTML = LOADER; row.setAttribute('role', 'status'); row.setAttribute('aria-label', line.text); } // the app's one loading sign
    if (line.go) { row.dataset.go = line.go; row.setAttribute('role', 'button'); row.onclick = () => act({ act: 'go', to: line.go }); }
    $('quick').append(row);
  }
  if (view.look === 'panel' && !quick) setTimeout(() => field.focus(), 0);
}
window.render = render;

// Drag by screen coordinates: one move in flight, the newest position wins. Anything but a control drags (CEO 17.12.2026:
// "manchmal nicht bewegen" – a press that rested HOLD_MS became the hold and every move after it was dropped; now moving
// ends the hold and drags, and the panel and the pill drag from all of their free space, not only from a label).
function draggable(el, onTap, onHold) {
  let start = null, moving = false, flight = false, next = null, holding = false, timer = 0;
  const pump = async () => {
    if (flight || !next) return;
    flight = true; const at = next; next = null;
    try { await ask({ act: 'move', x: at.x, y: at.y }); } catch {} finally { flight = false; }
    pump();
  };
  el.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || e.target.closest('button, textarea, img, #quick, #hide')) return;
    el.setPointerCapture(e.pointerId);
    start = { sx: e.screenX, sy: e.screenY, ox: e.screenX - window.screenX, oy: e.screenY - window.screenY };
    moving = false; holding = false;
    if (onHold) timer = setTimeout(() => { if (start && !moving) { holding = true; onHold.down(); } }, HOLD_MS);
  });
  el.addEventListener('pointermove', (e) => {
    if (!start || (!moving && Math.hypot(e.screenX - start.sx, e.screenY - start.sy) < 5)) return;
    if (holding) { holding = false; onHold.cancel(); } // it rested, then moved: a drag, not a quick task
    moving = true; clearTimeout(timer);
    next = { x: e.screenX - start.ox, y: e.screenY - start.oy }; pump();
  });
  const end = async (tap) => {
    if (!start) return;
    clearTimeout(timer);
    const was = moving; start = null; moving = false;
    if (holding) { holding = false; if (tap) onHold.up(); else onHold.cancel(); return; }
    if (was) { while (flight || next) await new Promise((r) => setTimeout(r, 16)); act({ act: 'moved' }); }
    else if (tap) onTap();
  };
  el.addEventListener('pointerup', () => end(true));
  el.addEventListener('pointercancel', () => end(false)); // the system took the pointer
  el.addEventListener('lostpointercapture', () => end(false)); // capture lost without a release: the drag still ends
}

// Dictation: 16 kHz mono PCM while the mic is on (the app's one capture, openCapture, and its one WAV writer, pcm16Wav – both
// carried into this page as source by floatPage); stop() gives one WAV (base64).
async function record() {
  const parts = [];
  let heardRate = 16000;
  const mic = await openCapture({
    mediaDevices: navigator.mediaDevices, constraints: microphoneConstraints(true), sampleRate: 16000,
    onSamples: (samples, rate) => { heardRate = rate; parts.push(new Float32Array(samples)); }, // a copy: the block's buffer is reused
  });
  return { stop: async () => {
    mic.close();
    return wav(parts, heardRate);
  } };
}
let live = 0; // takes main has not heard yet: each counts from its opening until it is heard, sent or thrown away
const inHand = (by) => { live += by; ask({ act: 'take', on: live > 0 }).catch(() => {}); earSync(); };
const MIC_MS = 20000;
function openMic() { // one that does not open in time is given up, and closed again should it open later
  let late = false, timer = 0;
  inHand(1);
  const mic = record();
  mic.then((take) => { clearTimeout(timer); if (late) take.stop().catch(() => {}); }, () => clearTimeout(timer));
  return Promise.race([mic, new Promise((_, fail) => { timer = setTimeout(() => { late = true; fail(new Error('no microphone')); }, MIC_MS); })]).catch((error) => { inHand(-1); throw error; });
}
const TAKE_MS = ${TAKE_MS};
function limited(take, end) { // the take ends by itself at TAKE_MS, as with a tap or a release
  const timer = setTimeout(end, TAKE_MS);
  return { stop: () => { clearTimeout(timer); return take.stop(); } };
}
let rec = null, hearing = null, takes = 0; // hearing: the stopped take's words on their way ({ n, done })
function takeState() { // while a take runs the × cancels it
  const on = !!rec || !!hearing, close = $('close');
  close.title = on ? 'Cancel dictation' : 'Close'; close.setAttribute('aria-label', close.title);
}
async function micToggle() {
  if (rec) {
    const current = rec, n = ++takes; rec = null; $('mic').classList.remove('on');
    say('Listening back…');
    let done; hearing = { n, done: new Promise((r) => { done = r; }) }; takeState();
    const audio = await current.stop().catch(() => '');
    if (hearing && hearing.n === n) {
      await act({ act: 'text', text: $('text').value });
      const heard = hearing && hearing.n === n && await act({ act: 'hear', wav: audio });
      if (heard && hearing && hearing.n === n) $('text').value = view.text || ''; // the field holds the words, focused or not
    }
    if (hearing && hearing.n === n) { hearing = null; takeState(); }
    inHand(-1);
    done();
    return;
  }
  try { rec = limited(await openMic(), micToggle); $('mic').classList.add('on'); takeState(); } catch { say('No microphone.'); }
}
/** Throws the running take away, or drops the words still being heard; true when there was one. */
function cancelTake() {
  if (!rec && !hearing) return false;
  if (rec) { const current = rec; rec = null; $('mic').classList.remove('on'); current.stop().catch(() => {}); inHand(-1); }
  if (hearing) { hearing = null; act({ act: 'unhear' }); }
  say(''); takeState();
  return true;
}
const join = (parts) => {
  const all = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { all.set(p, at); at += p.length; }
  return all;
};
function base64(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
function wav(parts, rate) { // always 16 kHz mono PCM16 (a device that refused the rate is resampled), as base64
  return base64(pcm16Wav([pcm16Bytes(resample(join(parts), rate, 16000))], 16000));
}

// "Hey Autark" (float-hey.ts): while main says so and nothing is being dictated, the microphone is open, marked on the
// bubble, and its audio goes to main in pieces of 0.2 s. A microphone that fails is tried again after half a minute.
let ear = null, earParts = [], earCount = 0, earQueue = [], earBusy = false, earRetry = 0;
function earSync() {
  const want = !!view.ear && live === 0;
  for (const id of ['dot', 'tab', 'note']) $(id).classList.toggle('ear', want);
  $('note').title = want ? 'Listening for “Hey Autark”' : '';
  if (!want && ear) { const on = ear; ear = null; earParts = []; earCount = 0; earQueue = []; on.then((mic) => mic && mic.close()); }
  if (!want || ear || Date.now() < earRetry) return;
  const mine = openCapture({
    mediaDevices: navigator.mediaDevices, constraints: microphoneConstraints(true), sampleRate: 16000,
    onSamples: (samples, rate) => { if (ear === mine) earTake(samples, rate); },
  }).catch(() => {
    if (ear === mine) { ear = null; earRetry = Date.now() + 30000; setTimeout(earSync, 30100); say('"Hey Autark": no microphone.'); }
    return null;
  });
  ear = mine;
}
function earTake(samples, rate) {
  earParts.push(new Float32Array(samples)); earCount += samples.length;
  if (earCount < rate / 5) return;
  const piece = base64(pcm16Bytes(resample(join(earParts), rate, 16000)));
  earParts = []; earCount = 0;
  if (earQueue.length < 50) earQueue.push(piece);
  earPump();
}
async function earPump() { // one piece on the way at a time, in order
  if (earBusy) return;
  earBusy = true;
  try {
    while (earQueue.length) {
      const reply = await ask({ act: 'ear', pcm: earQueue.shift() });
      if (!reply.ear) { view.ear = false; earSync(); }
    }
  } catch { earQueue = []; } finally { earBusy = false; }
}

// Hold the dot: the screen is taken at once, the words are heard while held and sent at the release.
const HOLD_MS = 350;
let taking = null, shooting = null; // promises: the release may come before the microphone is open or the shot is in
function holdDown() {
  $('dot').classList.add('rec');
  shooting = act({ act: 'hold' });
  taking = openMic().then((take) => limited(take, holdUp)).catch(() => null); // at once, beside the shot: the first words count
}
async function holdUp() {
  const pending = taking; taking = null;
  if (!pending) return; // it ended at TAKE_MS
  const take = await pending;
  await shooting;
  $('dot').classList.remove('rec');
  if (!take) { act({ act: 'open' }); return; }
  $('dot').classList.add('busy');
  await act({ act: 'quick', wav: await take.stop().catch(() => '') });
  inHand(-1);
  $('dot').classList.remove('busy');
}
async function holdCancel() { // the hold turned into a drag: its take is thrown away
  const pending = taking; taking = null;
  $('dot').classList.remove('rec');
  const take = pending ? await pending : null;
  if (take) { take.stop().catch(() => {}); inHand(-1); }
}

let added = 0; // the last spoken words taken into the field
let typed = 0; // main has the words while they are typed, so a page that dies does not take them along
function keepText() {
  clearTimeout(typed);
  typed = setTimeout(() => { if (!busy && !hearing && !view.sending) ask({ act: 'text', text: $('text').value }).catch(() => {}); }, 400);
}

async function post(call) {
  if (busy) return;
  clearTimeout(typed);
  if (rec) await micToggle(); else if (hearing) await hearing.done; // the take's words go along
  if (busy) return; // a second tap waited for the same words
  busy = true; say(call ? 'Calling…' : 'Sending…');
  const field = $('text');
  field.readOnly = true; // what would be typed now is neither sent nor kept
  await act({ act: 'send', text: field.value, call });
  field.readOnly = !!view.sending;
  busy = false;
}

document.addEventListener('DOMContentLoaded', () => {
  for (const b of document.querySelectorAll('[data-icon]')) b.innerHTML = icon(b.dataset.icon);
  draggable($('dot'), () => act({ act: 'open' }), { down: holdDown, up: holdUp, cancel: holdCancel });
  $('hide').onclick = (e) => { e.stopPropagation(); act({ act: 'hide' }); };
  draggable($('panel'), () => {});
  $('details').onclick = () => act({ act: 'details' });
  $('tab').addEventListener('click', () => act({ act: 'unfold' }));
  draggable($('pill'), () => act({ act: 'app' }));
  $('app').onclick = (e) => { e.stopPropagation(); act({ act: 'app' }); };
  $('end').onclick = (e) => { e.stopPropagation(); act({ act: 'hangup' }); };
  document.addEventListener('contextmenu', (e) => { if (e.target !== $('text')) e.preventDefault(); }); // no pop-up menu: the × and the panel
  $('shot').onclick = () => act({ act: 'shot' });
  $('mic').onclick = micToggle;
  $('call').onclick = () => post(true);
  $('moon').onclick = async () => {
    if (rec) await micToggle(); else if (hearing) await hearing.done; // words being dictated stay in the draft
    act({ act: 'moon' });
  };
  $('send').onclick = () => post(false);
  $('close').onclick = () => { if (!cancelTake()) act({ act: 'close' }); }; // CEO 18.12.2026: the panel's × closes only the panel, like Escape and like the phone; the dot's × puts the bubble away
  $('text').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); post(false); }
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !cancelTake()) act({ act: 'close' }); });
  $('text').addEventListener('input', keepText);
  $('text').addEventListener('change', () => act({ act: 'text', text: $('text').value }));
  act({ act: 'view' });
});
`;

const BODY = `
<div id="dot" role="button" aria-label="To-do: tap to open, hold to talk and send, drag to move" title="To-do · tap: open · hold: talk and send · drag: move · ×, or drop it on its icon in the app: put away (Ctrl+Alt+N)">${MARK}<span id="hide" role="button" aria-label="Put the bubble away" title="Put away (Ctrl+Alt+N brings it back)">×</span></div>
<div id="tab" role="button" aria-label="Show the to-do button" title="To-do" hidden></div>
<div id="pill" hidden>
  <div id="who" role="button" aria-label="Open the call in the app"><i class="pulse"></i><span id="name"></span></div>
  <button id="app" data-icon="app" title="Open in the app" aria-label="Open in the app"></button>
  <button id="end" class="end" data-icon="end" title="End the call" aria-label="End the call"></button>
</div>
<div id="panel" hidden>
  <div class="row">
    <button id="details" data-icon="up" title="${QUICK_WORDS.show}" aria-label="${QUICK_WORDS.show}"></button>
    <span id="note" role="status">${QUICK_WORDS.to}</span>
    <button id="call" data-icon="call" title="Call" aria-label="Call"></button>
    <button id="moon" data-icon="moon" title="Moonwalk" aria-label="Moonwalk" hidden></button>
    <button id="close" data-icon="close" title="Close" aria-label="Close"></button>
  </div>
  <div class="row" id="input">
    <button id="shot" data-icon="shot" title="Attach a screenshot" aria-label="Attach a screenshot"></button>
    <textarea id="text" placeholder="What should be done?" aria-label="What should be done?"></textarea>
    <button id="mic" data-icon="mic" title="Dictate" aria-label="Dictate"></button>
    <button id="send" class="go" data-icon="send" title="Send task (Enter)" aria-label="Send task"></button>
  </div>
  <div id="shots"></div>
  <div id="quick" role="list" hidden></div>
</div>`;

/** Shared with Moonwalk's quick start. No preload in either window. */
export function captureSource(): string {
  const shared = [['openCapture', openCapture], ['microphoneConstraints', microphoneConstraints], ['resample', resample], ['pcm16Bytes', pcm16Bytes], ['pcm16Wav', pcm16Wav]] as const;
  return shared.map(([name, fn]) => `const ${name} = ${fn.toString()};`).join('\n');
}

/** The whole page (CSP: only its own inline style and script, fetches to its own origin, images from data: URLs).
 *  `loaderCss`: the app's loader.css, so that the loader moves here as everywhere (scripts/build.mjs puts it beside main). */
export function floatPage(loaderCss = ''): string {
  const csp = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; connect-src wf-file://float";
  const carried = captureSource();
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}"><title>To-do</title><style>${loaderCss}${STYLE}</style></head><body>${BODY}<script>const ICONS = ${JSON.stringify(ICONS)};\nconst WORDS = ${JSON.stringify(QUICK_WORDS)};\nconst LOADER = ${JSON.stringify(LOADING)};\n${carried}\n${SCRIPT}</script></body></html>`;
}
