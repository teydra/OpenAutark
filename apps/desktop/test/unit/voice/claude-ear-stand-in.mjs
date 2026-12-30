// A stand-in for Claude Code in the tests of the hidden ear: the same questions, input line, voice messages and hooks, drawn
// the way the real program draws them, but no terminal, no microphone and no network beyond the hook. What it does stands in
// <CLAUDE_CONFIG_DIR>/scenario.json; every key it gets goes into keys.txt there, and a prompt no hook blocked into model.txt.
// Owns: these screens. Never: hears anything.

import { spawnSync } from 'node:child_process';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const home = process.env.CLAUDE_CONFIG_DIR;
const file = (name) => path.join(home, name);
const plan = JSON.parse(readFileSync(file('scenario.json'), 'utf8'));
const args = process.argv.slice(2);
const settings = JSON.parse(readFileSync(args[args.indexOf('--settings') + 1], 'utf8'));
appendFileSync(file('starts.txt'), `${JSON.stringify({ pid: process.pid, args, settings, cwd: process.cwd(), env: process.env })}\n`);

const RULE = '─'.repeat(160);
let dialogs = [...(plan.dialogs ?? [])];
let marked = 'no';
let shownAt = Date.now();
let input = '';
let note = '';
let recording = false;
let round = -1;
let leaving = false;
let timers = [];

const DIALOGS = {
  trust: () => ['Do you trust this folder?', '', `${marked === 'no' ? '>' : ' '} No, exit`, `${marked === 'yes' ? '>' : ' '} Yes, I trust this folder`, '', 'Enter to confirm · Esc to cancel'],
  autocompact: () => [RULE, 'Autocompact now defaults to 400k tokens', RULE, '> Apply (all models)', '  Keep 1M', RULE, '', 'enter to confirm · esc to close'],
  setup: () => ["Let's get started.", 'Choose the text style that looks best with your terminal', '> 1. Dark mode'],
  login: () => ['Select login method:', '> 1. Claude account with subscription'],
  stuck: () => ['Loading'],
};

/** The input line wraps, and Ctrl+U only takes its last row. */
const rows = () => input.match(/.{1,158}/g) ?? [];

function draw() {
  const text = rows().map((row, at) => `${at ? '  ' : '> '}\x1b[38;2;168;168;168m${row}\x1b[39m`);
  const lines = dialogs.length ? DIALOGS[dialogs[0]]() : [
    ...Array.from({ length: 30 - Math.max(0, text.length - 1) }, () => ''),
    (recording ? '\x1b[31m● REC\x1b[39m\x1b[38;2;168;168;168m · tap to send\x1b[39m' : note).padStart(recording ? 192 : 158),
    RULE, ...(input ? text : ['> \x1b[2mTry "fix the tests"\x1b[22m']), RULE,
    leaving ? '  ctrl+c again to exit' : '  hold space to speak',
  ];
  process.stdout.write(`\x1b[2J\x1b[H${lines.join('\r\n')}`);
}

const later = (ms, work) => { timers.push(setTimeout(work, ms)); };
const quiet = () => { for (const timer of timers) clearTimeout(timer); timers = []; };

/** The text of a blocked prompt comes back into the input line. */
function putBack(prompt) {
  if (plan.putsBackAfter !== null) setTimeout(() => { input = prompt + input; draw(); }, plan.putsBackAfter ?? 30);
}

async function submit() {
  const prompt = input;
  input = '';
  note = '';
  draw();
  const [web, command] = settings.hooks.UserPromptSubmit[0].hooks;
  try {
    if (plan.hookGone) throw new Error('unreachable');
    const answer = await fetch(web.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hook_event_name: 'UserPromptSubmit', prompt }) });
    if ((await answer.json()).decision === 'block') return putBack(prompt);
  } catch { /* the second hook decides */ }
  const { status } = spawnSync(command.command, { shell: true });
  appendFileSync(file(status === 2 ? 'blocked.txt' : 'model.txt'), `${prompt}\n`);
  if (status === 2) putBack(prompt);
}

function begin() {
  round += 1;
  const now = plan.rounds?.[round] ?? {};
  if (now.refuses) { note = now.refuses; return draw(); }
  if (now.nothing) return;
  recording = true;
  note = '';
  draw();
  for (const [ms, text] of now.shows ?? []) later(ms, () => { input = text; draw(); });
  if (now.stopsAfter) later(now.stopsAfter, () => stopItself(now));
  if (now.diesAfter) later(now.diesAfter, () => process.exit(3));
}

function stopItself(now) {
  quiet();
  recording = false;
  note = now.note ?? (input ? 'dictation stopped · text kept · enter to send' : 'No speech detected');
  draw();
}

function finish() {
  const now = plan.rounds?.[round] ?? {};
  quiet();
  recording = false;
  draw();
  if (now.mute) return;
  later(20, () => {
    input = now.words ?? input;
    note = now.note ?? (input ? '' : 'No speech detected');
    draw();
    if (input.split(' ').length >= 3) void submit();
  });
}

function key(pressed) {
  appendFileSync(file('keys.txt'), `${JSON.stringify([pressed, dialogs[0] ?? (recording ? 'recording' : input ? 'text' : 'empty')])}\n`);
  if (pressed === '\x03') { if (leaving && !plan.staysOpen) process.exit(0); leaving = true; return draw(); }
  if (dialogs[0] === 'trust') {
    if (pressed === '\x1b[B') marked = Date.now() - shownAt < 25 ? 'no' : 'yes';
    if (pressed === '\r') { if (marked === 'no') process.exit(1); dialogs.shift(); shownAt = Date.now(); }
    return draw();
  }
  if (dialogs[0]) {
    if (dialogs[0] === 'autocompact' && pressed === '\x1b') dialogs.shift();
    return draw();
  }
  if (pressed === '\x1b' && recording) { quiet(); recording = false; input = ''; return draw(); }
  if (pressed === '\x15') { if (!plan.keepsText) input = rows().slice(0, -1).join(''); return draw(); }
  if (pressed === '\r') { if (input) void submit(); return; }
  if (pressed === ' ') { if (recording) finish(); else if (!input) begin(); else { input += ' '; draw(); } }
}

if (plan.exits) process.exit(1);
writeFileSync(file('ready.txt'), '');
process.stdin.setRawMode?.(true); // in a terminal keys come one by one, as the real program asks for them
process.stdin.on('data', (chunk) => { for (const [pressed] of chunk.toString('utf8').matchAll(/\x1b\[[A-Z]|[\s\S]/g)) key(pressed); });
process.stdin.on('end', () => { if (!plan.staysOpen) process.exit(0); });
if (plan.staysOpen) process.stdout.on('error', () => undefined); // as the real one: a screen that is gone does not end it
setInterval(() => undefined, 1000);
draw();
