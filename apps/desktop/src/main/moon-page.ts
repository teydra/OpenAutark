// The PC quick start. Owns: input, dictation and display, no job logic. Only talks to moon-window.ts.
import { captureSource } from './float-bar-page.ts';

export function moonPage(): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src wf-file://moon">
<title>Moonwalk</title>
<style>
:root{color-scheme:light dark;--paper:#fff;--ink:#21242b;--muted:#626976;--line:#d7dae2;--accent:#434eb7;--stop:#b42b39}
@media(prefers-color-scheme:dark){:root{--paper:#202126;--ink:#f7f7fa;--muted:#bcbfcb;--line:#454853;--accent:#a9b3ff;--stop:#ff9c9c}}
*{box-sizing:border-box} [hidden]{display:none!important}
body{margin:0;padding:12px 16px 16px;background:var(--paper);color:var(--ink);font:14px/1.45 system-ui,sans-serif;
 height:100vh;display:flex;flex-direction:column;gap:10px;border:1px solid var(--line)}
header,form{display:flex;align-items:center;gap:8px}header{app-region:drag;font-weight:600}
svg{width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
header>svg{color:var(--accent)}button{app-region:no-drag;background:none;color:var(--accent);border:0;font:inherit;font-weight:600;
 cursor:pointer;border-radius:8px;padding:6px 9px;min-height:32px;display:grid;place-items:center}
button:hover{background:color-mix(in srgb,var(--accent) 10%,transparent)}
#stop,#mic[aria-pressed=true],#error{color:var(--stop)}#close{color:var(--muted);padding:4px}#close svg{width:16px}
#start{background:var(--accent);color:var(--paper)}button:disabled{opacity:.5;cursor:default}
#result{overflow:auto;flex:1;min-height:0;white-space:pre-wrap;overflow-wrap:anywhere}
#order{font-size:12px;color:var(--muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;margin-bottom:3px}
#msg{font-size:15px}#error{overflow:auto;max-height:42px}
form{padding:6px;border:1px solid var(--line);border-radius:11px;gap:4px}
form:focus-within{border-color:var(--accent)}
textarea{flex:1;min-width:0;resize:none;background:none;border:0;outline:0;font:inherit;color:inherit;padding:5px}
textarea::placeholder{color:var(--muted)}
</style></head>
<body>
<header><svg viewBox="0 0 24 24"><path d="M21 13A9 9 0 0 1 11 3a9 9 0 1 0 10 10Z"/></svg>Moonwalk
<span style="flex:1"></span><button id="show" hidden>Show tab</button><button id="stop" hidden>Stop</button>
<button id="close" aria-label="Close"><svg viewBox="0 0 24 24"><path d="M5 5l14 14M19 5L5 19"/></svg></button></header>
<div id="result"><div id="order"></div><div id="msg" role="status">What should I do on the web?</div></div>
<div id="error" role="alert" hidden></div>
<form><textarea rows="1" id="field" placeholder="Type or dictate a job" aria-label="Job for Moonwalk" maxlength="3600" autofocus></textarea>
<button type="button" id="mic" aria-label="Dictate" aria-pressed="false"><svg viewBox="0 0 24 24"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg></button>
<button type="submit" id="start" disabled>Start</button></form>
<script>
${captureSource()}
const $ = id => document.getElementById(id);
const field = $('field'), form = document.querySelector('form');
let current, busy = false, recording, timer;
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
  $('mic').disabled = field.disabled = busy;
  $('start').disabled = busy || !field.value.trim() || !!recording;
  field.placeholder = recording ? 'Listening…' : busy ? 'One moment…' : 'Type or dictate a job';
}
window.paint = job => {
  current = job;
  const running = !!job && !job.end;
  $('order').textContent = job?.job || '';
  $('msg').textContent = job?.end?.text || job?.step || 'What should I do on the web?';
  $('show').hidden = !job?.tab;
  $('stop').hidden = !running;
  form.hidden = running;
  if (running && recording) finish(true);
  if (!running && !job && !busy) field.focus();
};
$('show').onclick = () => ask('show');
$('stop').onclick = () => ask('stop');
$('close').onclick = () => ask('close');
document.onkeydown = e => { if (e.key === 'Escape') { if (recording) finish(true); else ask('close'); } };
field.oninput = controls;
field.onkeydown = e => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); if(recording) finish(false); else form.requestSubmit(); }
};
form.onsubmit = async e => {
  e.preventDefault();
  if (busy || recording || form.hidden || !field.value.trim()) return;
  busy = true; controls();
  if (await ask('start',{order:field.value})) field.value = '';
  busy = false; controls(); field.focus();
};
async function finish(cancel) {
  const take = recording;
  if (!take) return;
  clearTimeout(timer);
  recording = null;
  take.mic.close();
  busy = true; controls();
  try {
    if (cancel) return;
    const all = new Float32Array(take.parts.reduce((n,p) => n+p.length,0));
    let offset = 0;
    for (const p of take.parts) { all.set(p,offset); offset += p.length; }
    const bytes = pcm16Wav([pcm16Bytes(resample(all,take.rate,16000))],16000);
    let bin = '';
    for (let i=0;i<bytes.length;i+=8192) bin += String.fromCharCode(...bytes.subarray(i,i+8192));
    const reply = await ask('hear',{wav:btoa(bin)});
    if (reply) field.value = [field.value.trim(),reply.words].filter(Boolean).join(' ');
  } catch { error('Could not hear that. Try again.'); }
  finally { busy = false; controls(); field.focus(); }
}
$('mic').onclick = async () => {
  if (recording) return finish(false);
  busy = true; controls(); error('');
  const take = {parts:[],rate:16000};
  try {
    take.mic = await openCapture({mediaDevices:navigator.mediaDevices,constraints:microphoneConstraints(true),sampleRate:16000,
      onSamples(samples, rate) { take.rate = rate; take.parts.push(new Float32Array(samples)); }});
    if (form.hidden) take.mic.close();
    else { recording = take; timer = setTimeout(() => finish(false),120000); }
  } catch { error('No microphone. Check its permission or type your job.'); }
  finally { busy = false; controls(); field.focus(); }
};
</script></body></html>`;
}
