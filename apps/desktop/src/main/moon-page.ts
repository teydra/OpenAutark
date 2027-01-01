// Moonwalk's panel on the PC. Owns: the microphone, the field and what is shown, no job logic. Only talks to moon-window.ts.
import { captureSource } from './float-bar-page.ts';
import { moonEar } from './moon-ear.ts';
import { moonLine } from './moon-line.ts';

export function moonPage(): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src wf-file://moon">
<title>Moonwalk</title>
<style>
:root{color-scheme:light dark;--paper:#fff;--ink:#21242b;--muted:#626976;--line:#d7dae2;--accent:#434eb7;--stop:#b42b39}
@media(prefers-color-scheme:dark){:root{--paper:#202126;--ink:#f7f7fa;--muted:#bcbfcb;--line:#454853;--accent:#a9b3ff;--stop:#ff9c9c}}
*{box-sizing:border-box} [hidden]{display:none!important}
body{margin:0;padding:8px 12px 12px;background:var(--paper);color:var(--ink);font:14px/1.45 system-ui,sans-serif;
 height:100vh;display:flex;flex-direction:column;gap:8px;border:1px solid var(--line)}
header,form,.row{display:flex;align-items:center;gap:4px}header{app-region:drag;font-weight:600;gap:2px}
svg{width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
header>svg{color:var(--accent);margin:0 6px 0 4px}button{app-region:no-drag;background:none;color:var(--accent);border:0;font:inherit;font-weight:600;
 cursor:pointer;border-radius:8px;padding:6px 9px;min-height:32px;min-width:32px;display:grid;place-items:center;white-space:nowrap}
button:hover{background:color-mix(in srgb,var(--accent) 10%,transparent)}
button:focus-visible{outline:2px solid var(--accent);outline-offset:-2px}
#stop,#mic[aria-pressed=true],#error{color:var(--stop)}.quiet{color:var(--muted);padding:4px}.quiet svg{width:16px}
#start{background:var(--accent);color:var(--paper)}button:disabled{opacity:.5;cursor:default}
#result{overflow:auto;flex:1;min-height:0;padding:0 4px;overflow-wrap:anywhere}
#list{display:flow-root}
.order{font-size:12px;color:var(--muted);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.say{font-size:15px;white-space:pre-wrap;user-select:text;margin:2px 0 12px}.say.stopped{color:var(--muted)}.say:last-child{margin-bottom:0}
#now{padding:0 4px;flex:none}#msg{font-size:15px;flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#now.asks #msg{white-space:pre-wrap;overflow:auto;max-height:110px}
#order{display:block;font-size:14px;max-height:61px;overflow:auto;overflow-wrap:anywhere}
#dot{width:8px;height:8px;border-radius:50%;background:var(--accent);margin-right:8px;flex:none;animation:pulse 1.4s ease-in-out infinite}
@keyframes pulse{50%{opacity:.25}}@media(prefers-reduced-motion:reduce){#dot{animation:none}}
#now .row{min-height:32px}
#small{gap:8px;flex:none;padding:0 4px;color:var(--muted)}#small span{flex:1}
#error{overflow:auto;max-height:42px;flex:none;padding:0 4px}
form{flex:none;padding:5px;border:1px solid var(--line);border-radius:11px;align-items:end}
form:focus-within{border-color:var(--accent)}
textarea{flex:1;min-width:0;max-height:112px;field-sizing:content;resize:none;background:none;border:0;outline:0;font:inherit;color:inherit;padding:6px 5px}
textarea::placeholder{color:var(--muted)}
</style></head>
<body>
<header><svg viewBox="0 0 24 24"><path d="M21 13A9 9 0 0 1 11 3a9 9 0 1 0 10 10Z"/></svg>Moonwalk
<span style="flex:1"></span><button id="fresh" title="Forget these orders and start afresh" hidden>New</button>
<button id="close" class="quiet" aria-label="Close" title="Close (Esc)"><svg viewBox="0 0 24 24"><path d="M5 5l14 14M19 5L5 19"/></svg></button></header>
<div id="result" hidden><div id="list" role="log"></div></div>
<div id="now" hidden><div class="order" id="order"></div>
<div class="row"><span id="dot"></span><div id="msg" role="status"></div><button id="stop">Stop</button></div></div>
<button id="show" style="align-self:start" hidden>Show tab</button>
<div id="small" class="row" role="status" hidden><span>Only the small model on this PC hears you, so words may be wrong.</span><button id="choose">Choose another</button></div>
<div id="error" role="alert" hidden></div>
<form><textarea rows="1" id="field" placeholder="What should I do?" aria-label="Job for Moonwalk" maxlength="3200" autofocus></textarea>
<button type="button" id="mic" aria-label="Speak" aria-pressed="false"><svg viewBox="0 0 24 24"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg></button>
<button type="submit" id="start" disabled>Start</button></form>
<script>
${captureSource()}
const moonEar = ${moonEar.toString()};
const moonLine = ${moonLine.toString()};
const $ = id => document.getElementById(id);
const field = $('field'), form = document.querySelector('form'), KEY = navigator.platform.startsWith('Mac') ? '⌘D' : 'Ctrl+D';
const QUIET_MS = 90000, ESC = 'Press Esc again to stop.';
let current, turns = [], order = '', starting = false, drawn = '', escaped = 0, tall = 0, trouble, back = 0;
// sent: a finished part, on its way into the order. live: what was said since, still changing.
let mic, wanted = false, live = '', sent = '', wordAt = 0;
const running = () => !!current && !current.end;
function error(text) { $('error').textContent = text || ''; $('error').hidden = !text; }
async function post(body) {
  const reply = await (await fetch('/act',{method:'POST',body:JSON.stringify(body)})).json();
  if (reply.error) throw Error(reply.error);
  return reply;
}
async function ask(act, extra = {}) {
  error('');
  try { return await post({act,id:current?.id,...extra}); } catch (e) { error(e.message); }
}
function controls() {
  const busy = running() || starting;
  $('mic').setAttribute('aria-pressed',String(wanted));
  $('mic').setAttribute('aria-label',wanted ? 'Stop listening' : 'Speak');
  $('mic').title = (wanted ? 'Stop listening (' : 'Speak (') + KEY + ')';
  $('start').disabled = !field.value.trim();
  $('start').textContent = busy ? 'Add' : 'Start';
  field.placeholder = busy ? (wanted ? (current?.ask ? 'Listening. Say your answer.' : 'Listening. Add something.') : 'Add something') : wanted ? 'Listening. Say what to do.' : turns.length ? 'What next?' : 'What should I do?';
}
// The panel is as tall as its words; moon-window.ts keeps it on the screen.
function size() {
  const height = Math.ceil(document.body.offsetHeight - $('result').clientHeight + $('list').offsetHeight + spare());
  if (height !== tall) { tall = height; post({act:'size',height}).catch(() => {}); }
}
// Without answers nothing in the column stretches: what is left over below the lowest row is not needed.
function spare() { return $('result').hidden ? bottom(form) : 0; }
const bottom = el => el.getBoundingClientRect().bottom + 13 - document.body.offsetHeight;
// Who hears: said only while it is nothing better than the small model.
function small(on) { $('small').hidden = !on; }
function row(cls, text) { const el = document.createElement('div'); el.className = cls; el.textContent = text; return el; }
// What was said, and what is being done about it.
function now() {
  const on = running(), question = on && current.ask?.text;
  $('now').hidden = !on && !starting && !live && !sent;
  $('now').classList.toggle('asks',!!question);
  const words = [order,sent,live].filter(Boolean).join(' ');
  if ($('order').textContent !== words) { $('order').textContent = words; $('order').scrollTop = 1e6; }
  const step = question || (on ? current.step : starting ? 'Starting' : 'Listening');
  if ($('msg').textContent !== step) $('msg').textContent = step;
  $('stop').hidden = !on && !starting;
  controls();
}
window.paint = state => {
  current = state.job; turns = state.turns; order = state.order; starting = state.starting;
  const on = running(), last = turns.at(-1);
  if (on) wordAt = Date.now();
  if (sent && order.endsWith(sent)) sent = '';
  const key = JSON.stringify(turns);
  if (key !== drawn) {
    drawn = key;
    $('list').replaceChildren(...turns.flatMap(t => [row('order',t.order),row('say '+t.kind,t.text)]));
    $('result').hidden = !turns.length;
    const answer = $('list').lastElementChild;
    if (answer) answer.previousElementSibling.scrollIntoView({block:'start'});
  }
  if (state.problem !== trouble) error(trouble = state.problem);
  if (state.back && state.back.n > back) { back = state.back.n; if (!field.value.trim()) field.value = state.back.words; }
  $('show').hidden = !current?.tab || !on && last?.id !== current.id;
  $('fresh').hidden = on || starting || !turns.length;
  now();
};
const line = moonLine({
  ask: step => post({act:'line',step}),
  heard: (piece, words) => { if (words) small(false); ear.heard(piece, words); },
  lost: () => ear.lost(),
});
setInterval(() => line.tick(),100);
const lags = []; // how late the line's last words came: the next ear goes on from there
const newEar = () => moonEar({
  line, lags,
  async hear(samples, before, live) {
    const bytes = pcm16Wav([pcm16Bytes(samples)],16000);
    let bin = '';
    for (let i=0;i<bytes.length;i+=8192) bin += String.fromCharCode(...bytes.subarray(i,i+8192));
    const heard = await post({act:'hear',wav:btoa(bin),before,live});
    if (heard.words) small(!!heard.small);
    return heard.words;
  },
  live(words) {
    wordAt = Date.now();
    if (words && words !== live) post({act:'partly',words:[sent,words].filter(Boolean).join(' ')}).catch(() => {});
    live = words; now();
  },
  part(words, how) {
    words = words.replace(/\\s+/g,' ').trim();
    sent = [sent,words].filter(Boolean).join(' '); live = ''; now();
    if (!words) return;
    wordAt = Date.now();
    ask('words',{text:words,how}).then(() => { if (sent.startsWith(words)) { sent = sent.slice(words.length).trim(); now(); } });
  },
  unheard() { live = ''; now(); error("I couldn't hear that. Please say it again."); },
});
let ear = newEar(), hush;
// The microphone is closed: silence at its own pace, so that the last words still on their way from the line come in and count.
function quiet() {
  const own = ear, from = Date.now();
  let fed = from;
  clearInterval(hush);
  hush = setInterval(() => {
    const now = Date.now();
    if (wanted || ear !== own || now - from > 3200 || (now - from > 1000 && !ear.speaking())) return clearInterval(hush);
    ear.sound(new Float32Array((now - fed) * 16)); fed = now;
  },100);
}
// Opens or closes the microphone. Closed by its button: what was said last still counts.
window.listen = async on => {
  if (on === wanted) return;
  wanted = on; wordAt = Date.now(); controls();
  post({act:'listen',on}).catch(() => {});
  line.want(on);
  if (!on) { mic?.close(); mic = null; quiet(); return; }
  error('');
  try {
    const opened = await openCapture({mediaDevices:navigator.mediaDevices,constraints:microphoneConstraints(),sampleRate:16000,
      blockMs:64,
      onSamples(samples, rate) { if (wanted) ear.sound(rate === 16000 ? new Float32Array(samples) : resample(new Float32Array(samples),rate,16000)); }});
    if (!wanted || mic) opened.close(); else mic = opened;
  } catch {
    if (!wanted) return;
    wanted = false; controls(); line.want(false);
    post({act:'listen',on:false}).catch(() => {});
    error('No microphone. Check its permission or type your job.');
  }
};
// Stopped: what is half said counts no more either.
window.halt = () => { window.listen(false); ear.close(); line.close(); ear = newEar(); live = sent = ''; now(); };
setInterval(() => { if (wanted && !running() && !starting && !ear.speaking() && Date.now() - wordAt > QUIET_MS) window.listen(false); },5000);
for (const act of ['show','close','fresh','choose']) $(act).onclick = () => ask(act);
$('stop').onclick = () => { window.halt(); ask('stop'); };
$('mic').onclick = () => { window.listen(!wanted); field.focus(); };
document.onkeydown = e => {
  if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'd') { e.preventDefault(); if (!e.repeat) $('mic').click(); return; }
  if (e.key !== 'Escape') { if (!ear.speaking()) ear.rest(); return; }
  if (e.repeat) return;
  if (!running() && !starting) ask('close');
  else if (Date.now() - escaped < 1000) { escaped = 0; $('stop').click(); }
  else { escaped = Date.now(); error(ESC); setTimeout(() => { if ($('error').textContent === ESC) error(''); },1500); }
};
field.oninput = controls;
field.onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); form.requestSubmit(); } };
form.onsubmit = e => {
  e.preventDefault();
  const text = field.value.trim();
  if (!text) return;
  field.value = ''; controls(); field.focus();
  ask('words',{text});
};
const sizes = new ResizeObserver(size);
for (const el of [$('list'),$('now'),$('error'),$('small'),$('show'),form]) sizes.observe(el);
controls(); field.focus();
</script></body></html>`;
}
