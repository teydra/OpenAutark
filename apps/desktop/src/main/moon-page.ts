// Moonwalk's panel on the PC. Owns: input, dictation and display, no job logic. Only talks to moon-window.ts.
import { captureSource } from './float-bar-page.ts';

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
#start,#go{background:var(--accent);color:var(--paper)}button:disabled{opacity:.5;cursor:default}
#result{overflow:auto;flex:1;min-height:0;padding:0 4px;overflow-wrap:anywhere}
#list{display:flow-root}
.order{font-size:12px;color:var(--muted);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.say{font-size:15px;white-space:pre-wrap;user-select:text;margin:2px 0 12px}.say.stopped{color:var(--muted)}.say:last-child{margin-bottom:0}
#now{padding:0 4px}#msg{font-size:15px;flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#now.review #msg{white-space:pre-wrap;overflow:auto;max-height:110px}
#wait{height:3px;border-radius:3px;background:var(--accent);transform-origin:left;margin:6px 0 2px}
#dot{width:8px;height:8px;border-radius:50%;background:var(--accent);margin-right:8px;flex:none;animation:pulse 1.4s ease-in-out infinite}
@keyframes pulse{50%{opacity:.25}}@media(prefers-reduced-motion:reduce){#dot{animation:none}}
#error{overflow:auto;max-height:42px;flex:none;padding:0 4px}
form{flex:none;padding:5px;border:1px solid var(--line);border-radius:11px;align-items:end}
form:focus-within{border-color:var(--accent)}
textarea{flex:1;min-width:0;max-height:112px;field-sizing:content;resize:none;background:none;border:0;outline:0;font:inherit;color:inherit;padding:6px 5px}
textarea::placeholder{color:var(--muted)}
</style></head>
<body>
<header><svg viewBox="0 0 24 24"><path d="M21 13A9 9 0 0 1 11 3a9 9 0 1 0 10 10Z"/></svg>Moonwalk
<span style="flex:1"></span><button id="fresh" title="Forget these orders and start afresh" hidden>New</button>
<button id="setup" class="quiet" aria-label="Moonwalk settings" title="Settings"><svg viewBox="0 0 24 24"><path d="M4 7h9M19 7h1M4 17h1M11 17h9"/><circle cx="16" cy="7" r="2.6"/><circle cx="8" cy="17" r="2.6"/></svg></button>
<button id="close" class="quiet" aria-label="Close" title="Close (Esc)"><svg viewBox="0 0 24 24"><path d="M5 5l14 14M19 5L5 19"/></svg></button></header>
<div id="result" hidden><div id="list" role="log"></div></div>
<div id="now" hidden><div class="order" id="order"></div>
<div class="row"><span id="dot"></span><div id="msg" role="status"></div><button id="go" hidden>Go on now</button><button id="stop">Stop</button></div>
<div id="wait" hidden></div></div>
<button id="show" style="align-self:start" hidden>Show tab</button>
<div id="error" role="alert" hidden></div>
<form><textarea rows="1" id="field" placeholder="What should I do?" aria-label="Job for Moonwalk" maxlength="3600" autofocus></textarea>
<button type="button" id="mic" aria-label="Dictate" aria-pressed="false"><svg viewBox="0 0 24 24"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg></button>
<button type="submit" id="start" disabled>Start</button></form>
<script>
${captureSource()}
const $ = id => document.getElementById(id);
const field = $('field'), form = document.querySelector('form'), KEY = navigator.platform.startsWith('Mac') ? '⌘D' : 'Ctrl+D';
let current, turns = [], drawn = '', busy = false, recording, timer, escaped = 0, waiting = '', tall = 0;
const running = () => !!current && !current.end;
function error(text) { $('error').textContent = text; $('error').hidden = !text; }
async function ask(act, extra = {}) {
  error('');
  try {
    const response = await fetch('/act',{method:'POST',body:JSON.stringify({act,id:current?.id,...extra})});
    const reply = await response.json();
    if (reply.error) throw Error(reply.error);
    return reply;
  } catch (e) { error(e.message); }
}
function controls() {
  $('mic').setAttribute('aria-pressed',String(!!recording));
  $('mic').setAttribute('aria-label',recording ? 'Finish dictation' : 'Dictate');
  $('mic').title = (recording ? 'Finish, then check the words (' : 'Speak (') + KEY + ')';
  $('mic').disabled = field.disabled = busy;
  $('start').disabled = busy || !recording && !field.value.trim();
  $('start').textContent = running() ? 'Add' : 'Start';
  field.placeholder = recording ? 'Listening… Enter starts it' : busy ? 'One moment…' : running() ? 'Add something' : turns.length ? 'What next?' : 'What should I do?';
}
// The panel is as tall as its words; moon-window.ts keeps it on the screen.
function size() {
  const wanted = Math.ceil(document.body.offsetHeight - $('result').clientHeight + $('list').offsetHeight + spare());
  if (wanted !== tall) { tall = wanted; ask0({act:'size',height:wanted}); }
}
// Without answers nothing in the column stretches: what is left over below the lowest row is not needed.
function spare() { return $('result').hidden ? bottom([form,$('error'),$('show'),$('now')].find(el => !el.hidden)) : 0; }
const bottom = el => el.getBoundingClientRect().bottom + 13 - document.body.offsetHeight;
const ask0 = body => fetch('/act',{method:'POST',body:JSON.stringify(body)}).catch(() => {});
function line(cls, text) { const el = document.createElement('div'); el.className = cls; el.textContent = text; return el; }
window.paint = state => {
  current = state.job; turns = state.turns;
  const on = running(), review = on && current.review, last = turns.at(-1);
  const key = JSON.stringify(turns);
  if (key !== drawn) {
    drawn = key;
    $('list').replaceChildren(...turns.flatMap(t => [line('order',t.order),line('say '+t.kind,t.text)]));
    $('result').hidden = !turns.length;
    const answer = $('list').lastElementChild;
    if (answer) answer.previousElementSibling.scrollIntoView({block:'start'});
  }
  $('now').hidden = !on;
  $('now').classList.toggle('review',!!review);
  $('order').textContent = state.order;
  $('msg').textContent = review ? review.text : on ? current.step : '';
  $('go').hidden = $('wait').hidden = !review;
  const mark = review ? current.id + review.until : '';
  if (mark !== waiting) {
    waiting = mark;
    $('wait').getAnimations().forEach(a => a.cancel());
    const left = review ? review.until - Date.now() : 0;
    if (left > 0) $('wait').animate([{transform:'scaleX(1)'},{transform:'scaleX(0)'}],{duration:left,fill:'forwards'});
  }
  $('show').hidden = !current?.tab || !on && last?.id !== current.id;
  $('fresh').hidden = on || !turns.length;
  form.hidden = on && !current.hears;
  if (form.hidden && recording) finish('cancel');
  controls();
  if (!form.hidden && !busy) field.focus();
};
for (const act of ['show','stop','close','setup','fresh','go']) $(act).onclick = () => ask(act);
document.onkeydown = e => {
  if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'd') { e.preventDefault(); if (!form.hidden && !busy) $('mic').click(); return; }
  if (e.key !== 'Escape' || e.repeat) return;
  if (recording) finish('cancel');
  else if (!running()) ask('close');
  else if (Date.now() - escaped < 1000) { escaped = 0; ask('stop'); }
  else { escaped = Date.now(); error('Press Esc again to stop.'); setTimeout(() => { if ($('error').textContent === 'Press Esc again to stop.') error(''); },1500); }
};
field.oninput = controls;
field.onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); form.requestSubmit(); } };
form.onsubmit = e => { e.preventDefault(); if (recording) finish('start'); else begin(); };
async function begin() {
  if (busy || form.hidden || !field.value.trim()) return;
  busy = true; controls();
  if (await ask('start',{order:field.value})) field.value = '';
  busy = false; controls(); field.focus();
}
// 'start': the spoken words go straight on; 'check': they stand in the field first.
async function finish(how) {
  const take = recording;
  if (!take) return;
  clearTimeout(timer);
  recording = null;
  take.mic.close();
  busy = true; controls();
  let heard = false;
  try {
    if (how === 'cancel') return;
    const all = new Float32Array(take.parts.reduce((n,p) => n+p.length,0));
    let offset = 0;
    for (const p of take.parts) { all.set(p,offset); offset += p.length; }
    const bytes = pcm16Wav([pcm16Bytes(resample(all,take.rate,16000))],16000);
    let bin = '';
    for (let i=0;i<bytes.length;i+=8192) bin += String.fromCharCode(...bytes.subarray(i,i+8192));
    const reply = await ask('hear',{wav:btoa(bin)});
    if (reply) { field.value = [field.value.trim(),reply.words].filter(Boolean).join(' '); heard = true; }
  } catch { error('Could not hear that. Try again.'); }
  finally { busy = false; controls(); field.focus(); if (heard && how === 'start') begin(); }
}
$('mic').onclick = async () => {
  if (recording) return finish('check');
  busy = true; controls(); error('');
  const take = {parts:[],rate:16000};
  try {
    take.mic = await openCapture({mediaDevices:navigator.mediaDevices,constraints:microphoneConstraints(true),sampleRate:16000,
      onSamples(samples, rate) { take.rate = rate; take.parts.push(new Float32Array(samples)); }});
    if (form.hidden) take.mic.close();
    else { recording = take; timer = setTimeout(() => finish('check'),120000); }
  } catch { error('No microphone. Check its permission or type your job.'); }
  finally { busy = false; controls(); field.focus(); }
};
const sizes = new ResizeObserver(size);
for (const el of [$('list'),$('now'),$('error'),$('show'),form]) sizes.observe(el);
controls();
</script></body></html>`;
}
