// A picture or a file somebody adds is never lost, also without a connection: the real app on an emulator, the real PC runtime.
// Usage: proof.mjs <checkout> <pc-out> <proof-out>. Prints PROOF lines; pictures go to <proof-out>. No code or token is printed.
// The phone reaches the PC through one pipe only (Cable): cut, it takes nothing; slow, it lets so many bytes a second through.
// Everything here is asynchronous, because that pipe runs in this process.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const [root, pcOut, out] = process.argv.slice(2).map((dir) => path.resolve(dir));
mkdirSync(out, { recursive: true });
const load = (file) => import(pathToFileURL(path.join(root, file)).href);
const { connect } = await load('apps/desktop/test/e2e/lib/runtime-client.mjs');
const { adb, Page, run, shell } = await load('apps/android/tools/phonepc/proof-page.mjs');
const APP = 'com.teydralab.autark.android.preview', ONE = 'com.autark.probe.one', TWO = 'com.autark.probe.two';
const MAIN = `${APP}/com.teydralab.autark.android.MainActivity`, SERVICE = `${APP}/com.teydralab.autark.android.phoneuse.UseService`;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const sh = (line, ms) => shell(line, ms).catch((error) => String(error.message));
const started = Date.now();
const lines = [];
const say = (...words) => { const line = ['PROOF', `+${((Date.now() - started) / 1000).toFixed(1)}s`, ...words].join(' '); lines.push(line); console.log(line); };
const results = [];
let now = '';
const check = (ok, what) => { results.push({ step: now, ok: !!ok, what }); say(ok ? 'OK  ' : 'FAIL', what); return !!ok; };
let shots = 0;
const shot = async (name) => { try { writeFileSync(path.join(out, `${String(++shots).padStart(2, '0')}-${name}.png`), await run(['exec-out', 'screencap', '-p'], 30_000)); } catch (error) { say('no picture', name, String(error.message).slice(0, 80)); } };
const until = async (read, ms, step = 350) => { const end = Date.now() + ms; for (;;) { const value = await Promise.resolve().then(read).catch(() => undefined); if (value) return value; if (Date.now() > end) return undefined; await sleep(step); } };
const wait = async (read, good, what, ms = 30_000, step = 300) => {
  const end = Date.now() + ms;
  for (let last; ;) {
    try { last = await read(); if (good(last)) return last; } catch (error) { last = error.message; }
    if (Date.now() > end) throw new Error(`did not come within ${ms / 1000} s: ${what} (last: ${String(JSON.stringify(last)).slice(0, 200)})`);
    await sleep(step);
  }
};

// ---- the only way between the phone and the PC
class Cable {
  constructor(to) {
    this.sockets = new Set(); this.off = false; this.mute = ''; this.rate = 0; this.free = 0; this.up = 0; this.refused = 0;
    this.server = net.createServer((near) => {
      if (this.off) { this.refused += 1; near.destroy(); return; }
      const far = net.connect(to, '127.0.0.1');
      for (const [one, other, up] of [[near, far, true], [far, near, false]]) {
        this.sockets.add(one);
        one.on('error', () => other.destroy());
        one.on('close', () => { this.sockets.delete(one); other.destroy(); });
        one.on('data', (piece) => {
          if (this.mute === 'both' || (this.mute && !up)) return; // open and silent, as in a real outage
          if (up) this.up += piece.length;
          if (!up || !this.rate) { if (!other.write(piece)) { one.pause(); other.once('drain', () => one.resume()); } return; }
          one.pause();
          this.free = Math.max(Date.now(), this.free) + piece.length * 1000 / this.rate;
          setTimeout(() => { if (!other.destroyed) other.write(piece); one.resume(); }, this.free - Date.now());
        });
      }
    });
  }
  async listen() { await new Promise((resolve) => this.server.listen(0, '127.0.0.1', resolve)); return this.server.address().port; }
  cut(off) { this.off = off; this.mute = ''; if (off) for (const socket of this.sockets) socket.destroy(); }
}
const pc = JSON.parse(readFileSync(path.join(pcOut, 'pc.json'), 'utf8'));
const owner = await connect(pc.runtimePort, pc.runtimeToken);
const relay = Number(new URL(pc.relay).port);
const cable = new Cable(relay), cablePort = await cable.listen();
for (const port of [18080, relay]) await adb('reverse', `tcp:${port}`, `tcp:${cablePort}`);
const airplane = async (on) => { await sh(`cmd connectivity airplane-mode ${on ? 'enable' : 'disable'}`); await until(async () => (await sh('settings get global airplane_mode_on')) === (on ? '1' : '0'), 10_000); };
const cut = async () => {
  cable.refused = 0; cable.cut(true); await airplane(true);
  const gone = await until(async () => !/\bstate: CONNECTED|NetworkAgentInfo\{network\{\d+\}/.test(await sh('dumpsys connectivity | sed -n "/^Current Networks/,/^$/p"')), 15_000);
  await sleep(1500);
  check(cable.off && cable.sockets.size === 0, `the connection is cut (airplane mode, ${gone ? 'no network left in Android' : 'Android still lists a network'}, the pipe to the PC closed)`);
};
const back = async () => { say(`the phone tried ${cable.refused} times while it was cut`); cable.cut(false); await airplane(false); say('the connection is back'); };

// ---- the files, and what the PC holds
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const local = (name) => { const file = path.join(root, 'probe/out/files', name), bytes = readFileSync(file); return { name, file, sha: sha(bytes), size: bytes.length }; };
const bring = async (name) => { // the newest of the phone, so the pickers show it first
  const picked = local(name), folder = /pdf$/.test(name) ? '/sdcard/Download' : '/sdcard/DCIM/Camera';
  await sh(`mkdir -p ${folder}`); await adb('push', picked.file, `${folder}/${name}`); await sh(`touch ${folder}/${name}`);
  await sh('content call --uri content://media --method scan_volume --arg external_primary'); await sleep(2500);
  say(`on the phone: ${name}, ${picked.size} bytes, sha256 ${picked.sha.slice(0, 16)}…`);
  return picked;
};
const hasIt = async (picked) => !!(await owner.call('files.get', { id: picked.sha }).catch(() => undefined));
const hashOf = async (fileId) => {
  const parts = []; let at = 0;
  for (;;) { const piece = await owner.call('files.piece', { id: fileId, offset: at }); const bytes = Buffer.from(piece.data, 'base64'); parts.push(bytes); at += bytes.length; if (!bytes.length || at >= piece.size) break; }
  return { sha: sha(Buffer.concat(parts)), size: at };
};
const messagesWith = async (words) => (await owner.call('messages.list', { conversationId: chat, limit: 100 })).filter((message) => message.body?.includes(words) && message.authorKind !== 'agent' && !/^Echo/.test(message.body));
const tasksWith = async (words) => (await owner.call('tasks.list', { limit: 500, includeSteps: true })).filter((task) => `${task.title}\n${task.notes}`.includes(words));
const expected = [];
/** On the PC once, with the bytes that were picked – and still once when everything has settled. */
const arrives = async (what, find, words, picked, ms = 150_000, pageToo = false) => {
  const from = Date.now(), found = await until(async () => { const list = await find(words); return list.length ? list : undefined; }, ms, 700);
  if (!check(found, `${what} is on the PC${found ? ` after ${((Date.now() - from) / 1000).toFixed(1)} s` : ''}`)) return false;
  const files = found[0].attachments ?? found[0].files ?? [];
  const there = [];
  for (const file of files) { const one = { name: file.name, mime: file.mime, ...(await hashOf(file.fileId)) }; there.push(one); say(`on the PC: ${one.name}, ${one.mime}, ${one.size} bytes, sha256 ${one.sha.slice(0, 16)}…`); }
  const same = there.filter((one) => one.sha === picked.sha && one.size === picked.size), rest = there.filter((one) => one.sha !== picked.sha);
  check(same.length === 1, `the picked file is there once, byte for byte: ${same.length} of ${there.length} (picked ${picked.size} bytes, sha256 ${picked.sha.slice(0, 16)}…)`);
  // the bubble's Send adds a picture of the page in front (TodoButton.submit, captureAtSend); nothing else may come along
  check(rest.length === (pageToo ? 1 : 0), `${pageToo ? 'beside it only the bubble’s own picture of the page' : 'and no other file'} (${rest.length} more)`);
  if (pageToo && rest.length === 1) { const id = files[there.indexOf(rest[0])].fileId, piece = await owner.call('files.piece', { id, offset: 0 }); if (piece.size === Buffer.from(piece.data, 'base64').length) writeFileSync(path.join(out, 'second-file.jpg'), Buffer.from(piece.data, 'base64')); }
  await sleep(12_000);
  const count = (await find(words)).length;
  expected.push({ what, find, words });
  return check(count === 1, `exactly once (${count})`);
};

// ---- Android's own screens (uiautomator; before the bubble's service runs, which it would switch off)
const nodes = async () => (await sh('rm -f /sdcard/ui.xml; uiautomator dump /sdcard/ui.xml >/dev/null 2>&1; cat /sdcard/ui.xml')).match(/<node [^>]*>/g) ?? [];
const told = (node) => [/ text="([^"]*)"/.exec(node)?.[1] ?? '', / content-desc="([^"]*)"/.exec(node)?.[1] ?? ''];
const place = (node) => { const box = /bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(node); return box && [Math.round((+box[1] + +box[3]) / 2), Math.round((+box[2] + +box[4]) / 2)]; };
const seen = async () => (await nodes()).flatMap(told).filter(Boolean).join(' | ').slice(0, 700);
const tapText = async (text, ms) => { const at = await until(async () => { const node = (await nodes()).find((one) => told(one).some((word) => text.test(word))); return node && place(node); }, ms, 500); if (!at) return false; await sh(`input tap ${at[0]} ${at[1]}`); return true; };
const front = async () => /ResumedActivity.*? ([\w.]+\/[\w.$]+)/.exec(await sh('dumpsys activity activities | grep ResumedActivity | head -1'))?.[1] ?? '';

// ---- Autark's page
let page;
const openApp = async () => {
  page?.close(); page = undefined;
  await sh(`am start -W -n ${MAIN}`);
  page = await Page.open(wait);
  await wait(() => page.text(), (text) => typeof text === 'string' && text.trim().length > 10, 'something on the page', 90_000);
};
/** Every read of a picked file since the pick, as the page's own code got it. */
const tellReads = async () => {
  const reads = await page?.eval('window.reads ?? null').catch(() => null); if (!reads?.length) return;
  const bad = reads.filter((one) => !one.ok); say(`reads of the picked file: ${reads.length - bad.length} worked, ${bad.length} failed`, bad.length ? JSON.stringify(reads) : '');
};
const endApp = async () => {
  page?.close(); page = undefined;
  await sh(`am force-stop ${APP}`); await sleep(1500);
  const pid = await sh(`pidof ${APP}; true`);
  check(!/\d/.test(pid), 'the app is ended completely (force-stop, no process left)');
};
const touch = async (find, what, ms = 30_000) => {
  for (let go = 1; ; go += 1) {
    await wait(find, (at) => at?.hit, `${what} to tap`, ms); await sleep(400);
    const missed = await page.tapAimed(await find());
    if (!missed) return;
    if (go === 3) throw new Error(`three taps did not come to ${what}`);
  }
};
const go = async (hash) => { await page.go(hash); await wait(() => page.eval('location.hash'), (at) => at?.startsWith(hash), `the place ${hash}`, 20_000); await sleep(800); };
const write = async (selector, words) => {
  await touch(() => page.spot(selector), `the field ${selector}`);
  await wait(() => page.eval(`document.activeElement?.matches(${JSON.stringify(selector)}) ?? false`), Boolean, `the field ${selector} to take the keyboard`, 10_000);
  const holds = await page.type(words);
  check(holds === words, `the words stand in the field (${holds})`);
};
const CHIP = '.composer-attachments .composer-thumb, .composer-attachments .file-chip, .task-input-chips .task-chip.file';
/** The page itself notes when Android gave it the file and when its chip was there. */
const watch = () => page.eval(`void (() => {
  const seen = window.proof = { given: 0, shown: 0, files: [] }; window.reads = [];
  if (!window.readRaw) {
    const read = window.readRaw = Blob.prototype.arrayBuffer;
    Blob.prototype.arrayBuffer = function () {
      const answer = read.call(this); if (!window.proof.given) return answer;
      const from = performance.now(), size = this.size, note = (more) => { if (window.reads.length < 60) window.reads.push({ after: Math.round(from - window.proof.given), ms: Math.round(performance.now() - from), size, ...more }); };
      answer.then(() => note({ ok: true }), (error) => note({ ok: false, name: error?.name, message: String(error?.message) }));
      return answer;
    };
  }
  const look = () => { if (seen.given && !seen.shown && document.querySelector(${JSON.stringify(CHIP)})) seen.shown = performance.now(); };
  if (!window.proofClick) {
    window.proofClick = HTMLInputElement.prototype.click;
    HTMLInputElement.prototype.click = function () {
      if (this.type === 'file') this.addEventListener('change', () => { window.proof.given = performance.now(); window.proofKept = this.files[0]; window.proof.files = [...this.files].map((file) => ({ name: file.name, size: file.size, changed: file.lastModified })); }, { once: true, capture: true });
      return window.proofClick.call(this);
    };
  }
  new MutationObserver(look).observe(document, { subtree: true, childList: true });
})()`);
const chips = () => page.eval(`[...document.querySelectorAll(${JSON.stringify(CHIP)})].map((el) => { const img = el.querySelector('img'); return { name: el.title || el.textContent.trim().slice(0, 60), picture: img ? img.complete && img.naturalWidth > 0 : null }; })`);
/** One picture in Android's photo picker, or one file in its file picker. */
const pick = async (picked, kind, during) => {
  await watch();
  if (kind === 'photo') { await touch(() => page.spot('.composer-plus'), 'the plus of the message field'); await touch(() => page.spot('[role="menuitem"]', 'Photos & videos'), 'Photos & videos'); }
  else await touch(() => page.spot('button.task-input-plus'), 'the plus of the task line');
  const other = await until(async () => { const at = await front(); return at && !at.startsWith(APP) ? at : undefined; }, 20_000);
  if (!check(other, `Android's own picker is open (${other})`)) return false;
  await sleep(1500); await during?.();
  if (kind === 'photo') {
    if (!(await tapText(/taken on|^(Photo|Image)\b.*\d/i, 25_000))) { say('in the picker:', await seen()); await shot('picker-without-picture'); throw new Error('no picture in the picker'); }
    await sleep(900); await shot('picker');
    if (!(await front()).startsWith(APP) && !(await tapText(/^(Add|Done|Select|Confirm)\b/i, 10_000))) { say('in the picker:', await seen()); throw new Error('no button to take the picture'); }
  } else {
    const name = new RegExp(`^${picked.name.replace('.', '\\.')}$`);
    if (!(await tapText(name, 10_000))) {
      await tapText(/^(Show roots|Show navigation)$/i, 5000); await sleep(900); await tapText(/^Downloads$/, 5000); await sleep(1500); await shot('picker-files');
      if (!(await tapText(name, 15_000))) { say('in the picker:', await seen()); throw new Error('the file is not in the picker'); }
    }
  }
  const tapped = Date.now();
  await until(async () => (await front()).startsWith(APP), 15_000, 150);
  return tapped;
};
/** The chip is there at once; `online` says what the PC has at that moment. */
const chipIsThere = async (picked, tapped, ms = 15_000) => {
  const at = await until(() => page.eval('window.proof.shown && window.proof'), ms, 60);
  const has = await hasIt(picked);
  if (at && !/pdf$/.test(picked.name)) await unread(picked);
  if (!check(at, 'the chip stands in the field')) { say('the page knows:', JSON.stringify(await page.eval('window.proof'))); await shot('no-chip'); return false; }
  const took = Math.round(at.shown - at.given);
  check(took < 1000, `${took} ms after Android gave the page the file (${at.files.map((file) => `${file.size} bytes`).join(', ')}; ${Date.now() - tapped} ms after the last tap in the picker, reading included)`);
  check(!has, 'and at that moment the PC does not have the file yet');
  const drawn = async () => { const all = await chips(); return all.length > 0 && all.every((chip) => /\.pdf$/i.test(picked.name) || chip.picture === true); };
  const inTime = await until(drawn, 8000, 100); let list = await chips();
  if (!inTime) { say('not drawn within 8 s:', JSON.stringify(list), JSON.stringify(await page.eval(`[...document.querySelectorAll('.composer-attachments img')].map((img) => ({ src: img.src.slice(0, 5), complete: img.complete, width: img.naturalWidth, seen: document.visibilityState }))`))); await shot('not-drawn'); const late = await until(drawn, 60_000, 200); say(late ? 'drawn after all' : 'not drawn after 68 s either'); }
  say(`the picture was there ${Math.round(await page.eval('performance.now()') - at.given)} ms after Android gave the file, reading included`);
  picked.shown = at.files[0]?.name;
  check(list.length === 1 && (inTime || list[0].picture), `one chip${list[0]?.picture ? ', its picture is drawn' : ''} (${JSON.stringify(list)})`);
  return true;
};
// A waiting line shows a paperclip and the file's name (MessageItem.tsx, SendingLine), no small picture.
const waitingLine = (words) => page.eval(`(() => { const el = [...document.querySelectorAll('.pending-line')].filter((one) => one.innerText.includes(${JSON.stringify(words)})); return { lines: el.length, says: el[0]?.querySelector('.receipt')?.getAttribute('aria-label') ?? null, files: [...(el[0]?.querySelectorAll('.pending-file') ?? [])].map((one) => one.textContent.trim()) }; })()`);
const lineWaits = async (words, when, picked) => {
  const good = (line) => line.lines === 1 && line.files.length === 1 && line.files[0].includes(picked.shown);
  const line = (await until(async () => { const at = await waitingLine(words); return good(at) ? at : undefined; }, 25_000, 150)) ?? await waitingLine(words);
  return check(good(line), `${when}: the line waits in the chat and names its file (${JSON.stringify(line)}, picked ${picked.shown})`);
};
const fieldAt = async (when) => say(`${when}:`, JSON.stringify(await page.eval(`(() => { const box = document.querySelector('.composer-input')?.getBoundingClientRect(), view = window.visualViewport; return { field: box && [Math.round(box.top), Math.round(box.bottom)], page: innerHeight, seen: view && [Math.round(view.offsetTop), Math.round(view.height)], words: document.querySelector('.composer-input')?.value }; })()`)), 'keyboard:', /mInputShown=(\w+)/.exec(await sh('dumpsys input_method'))?.[1]);
const settled = async (words) => {
  const read = () => page.eval(`({ waits: [...document.querySelectorAll('.pending-line')].filter((one) => one.innerText.includes(${JSON.stringify(words)})).length, sent: [...document.querySelectorAll('article.message.human:not(.pending-line)')].filter((one) => one.innerText.includes(${JSON.stringify(words)})).length })`);
  await until(async () => { const at = await read(); return at.sent === 1 && at.waits === 0; }, 30_000);
  const at = await read(); check(at.sent === 1 && at.waits === 0, `the phone shows it once as sent (${JSON.stringify(at)})`);
};
const step = async (name, act) => {
  if (process.env.ONLY && !new RegExp(process.env.ONLY).test(name)) return;
  now = name; say(`--- ${name}`);
  try { await act(); } catch (error) {
    check(false, `${name} broke: ${String(error?.message ?? error).slice(0, 300)}`);
    if (!chat) return; // while it is being linked the screen may show the code: no picture, no words
    await shot('broke');
    try { say('page:', (await page?.text())?.replace(/\s+/g, ' ').slice(0, 500), 'errors:', JSON.stringify(page?.errors ?? []).slice(0, 500)); } catch { say('no page'); }
    if (!(await front()).startsWith(APP)) say('in front:', await front(), await seen());
  }
  await tellReads();
  if (cable.mute) cable.cut(true);
  if (cable.off) await back();
  cable.rate = 0;
};

// ===== the phone is linked
let chat;
await sh('settings put global hide_error_dialogs 1; settings put global window_animation_scale 0; settings put global transition_animation_scale 0; settings put global animator_duration_scale 0');
await step('0 the phone is linked', async () => {
  const uid = /uid:(\d+)/.exec(await sh(`pm list packages -U ${APP}`))?.[1];
  // the app would also find the PC beside the pipe (its own direct way): shut for the whole proof
  for (const range of ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '100.64.0.0/10']) await sh(`iptables -I OUTPUT -m owner --uid-owner ${uid} -d ${range} -j REJECT`);
  await sh(`ip6tables -I OUTPUT ! -o lo -m owner --uid-owner ${uid} -j REJECT`);
  const rules = (await sh('iptables -S OUTPUT')).split('\n').filter((line) => line.includes('uid-owner') && /REJECT/.test(line)).length;
  check(uid && rules >= 4, `the app has no way to the PC but the pipe (${rules} rules)`);
  writeFileSync('/tmp/agreed.xml', "<?xml version='1.0' encoding='utf-8' standalone='yes' ?>\n<map><int name=\"disclosureAgreed\" value=\"2\" /></map>\n");
  await adb('push', '/tmp/agreed.xml', '/data/local/tmp/agreed.xml'); await sh('chmod 644 /data/local/tmp/agreed.xml');
  await sh(`run-as ${APP} mkdir -p shared_prefs; run-as ${APP} cp /data/local/tmp/agreed.xml shared_prefs/phone-use-disclosure.xml`);
  await sh(`appops set ${APP} MANAGE_EXTERNAL_STORAGE allow; dumpsys deviceidle whitelist +${APP}`);
  await sh(`am start -W -a android.intent.action.VIEW -c android.intent.category.BROWSABLE -d 'https://openautark.com/pair/#${pc.code}' ${APP}`);
  await sleep(4000);
  const linked = async () => (await owner.call('devices.list')).some((device) => device.kind === 'phone');
  for (let i = 0; i < 20 && !(await linked()); i += 1) if (!(await tapText(/^(Connect|Join|Continue|Next|Allow|OK)$/, 1500))) await sleep(1500);
  if (!check(await linked(), 'the phone is linked')) return;
  await sleep(8000);
  chat = (await owner.call('chats.create', { title: 'Holiday pictures', agentIds: [(await owner.call('agents.list'))[0].id] })).id;
  await openApp(); await go(`#/chat/${chat}`);
  await wait(() => page.spot('.composer-input'), Boolean, 'the message field', 60_000); await sleep(2500);
  say('the page’s browser:', /Chrome\/[\d.]+/.exec(await page.eval('navigator.userAgent'))?.[0]); await shot('chat');
});
if (!chat) { say('RESULT the phone could not be linked'); process.exit(1); }

// ===== 1. the chat
const inChat = async () => { await go(`#/chat/${chat}`); await wait(() => page.spot('.composer-input'), Boolean, 'the message field', 60_000); };
const addInChat = async (picked, words) => { const tapped = await pick(picked, 'photo'); if (!tapped || !(await chipIsThere(picked, tapped))) return false; await write('.composer-input', words); return true; };
const send = async () => { await touch(() => page.spot('.send-button', 'Send'), 'Send'); await sleep(1500); };
// ===== A. the chat, tried again and again. Each try ends in one of two ways: the message arrives once with the picked bytes, or,
// where the browser gave no bytes, the words stand in the field and a note names the picture. Anything else is a loss.
const fresh = async (name, n) => { writeFileSync(path.join(root, 'probe/out/files', name), Buffer.concat([readFileSync(path.join(root, 'probe/out/files/chat-one.jpg')), Buffer.alloc(n)])); return bring(name); };
const clear = async (selector) => {
  await page.eval(`void (() => { document.querySelectorAll('.composer-attachments button[aria-label^="Remove"], .task-input-chips button[aria-label^="Remove"]').forEach((one) => one.click()); const el = document.querySelector(${JSON.stringify(selector)}); el?.focus(); el?.select?.(); })()`);
  for (const type of ['keyDown', 'keyUp']) await page.ask('Input.dispatchKeyEvent', { type, key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 });
  await sleep(1200); const left = await page.eval(`document.querySelector(${JSON.stringify(selector)})?.value ?? null`); if (left) say('still in the field after emptying it:', left);
};
const standing = (words) => page.eval(`(() => {
  const plain = (one) => one.textContent.replace(/\\s+/g, ' ').trim();
  const lines = [...document.querySelectorAll('.pending-line')].filter((one) => one.innerText.includes(${JSON.stringify(words)}));
  return { lines: lines.length, files: lines.flatMap((one) => [...one.querySelectorAll('.pending-file')].map(plain)), field: document.querySelector('.composer-input')?.value ?? null,
    chips: document.querySelectorAll(${JSON.stringify(CHIP)}).length, notes: [...new Set([...document.querySelectorAll('.composer-not-sent, .status-note .status-text')].map(plain))].filter(Boolean) };
})()`);
const names = (at, picked) => at.notes.some((note) => note.includes(picked.shown));
const way = (at, words, picked) => (at.lines === 1 && at.files.length === 1 && at.files[0].includes(picked.shown) && at.field !== words ? 'waits' : at.field === words && names(at, picked) ? 'held' : undefined);
/** What Android holds of the picture: the time and size of the file, and its row in the media store. */
const facts = async (picked) => { const where = picked.path ?? `/sdcard/DCIM/Camera/${picked.name}`; return `now ${await sh('date +%s.%N')} | file: ${await sh(`stat -c '%Y %y %s' ${where}`)} | ${await sh(`content query --uri content://media/external/images/media --projection _id:_size:date_modified:datetaken:generation_modified:is_pending --where "_display_name='${picked.name}'"`)}`; };
/** Can Android itself read the picture now: from its media store, and by the picker's address, as the app does? And the picker's own file of it, with its date. */
const androidReads = async (picked) => {
  const id = /_id=(\d+)/.exec(await facts(picked))?.[1]; if (!id) { say('   Android itself: no row for the picture'); return; }
  const size = (uri) => sh(`content read --uri ${uri} 2>&1 | wc -c`);
  say(`   Android itself reads (picked ${picked.size} bytes): media store ${await size(`content://media/external/images/media/${id}`)}, picker ${await size(`content://media/picker/0/com.android.providers.media.photopicker/media/${id}`)}`);
  say('   the page noted the date', String(await page.eval('window.proof.files[0]?.changed')), '| the picker’s own file:', await sh(`find /data/media/0/.transforms/synthetic -type f -name '${id}.*' -exec stat -c '%n %y %s' {} + 2>&1`));
};
const again = async (when) => say(`   READ AGAIN ${when}, ${(await page.eval('(performance.now() - window.proof.given) / 1000')).toFixed(1)} s after the pick:`, await page.eval("(async () => { try { return 'ok ' + (await window.readRaw.call(window.proofKept)).byteLength; } catch (error) { return error.name + ': ' + error.message; } })()"));
const untilAge = (seconds) => until(() => page.eval(`performance.now() - window.proof.given > ${seconds * 1000}`), 60_000, 200);
/** Did the page's own code get no bytes of the pick? Then: the error, what Android says, and whether the same file reads 5 and 15 s after the pick. */
const unread = async (picked) => {
  await until(() => page.eval('window.reads.some((one) => one.ok) || window.reads.length > 2'), 4000, 100);
  const reads = await page.eval('window.reads'); if (!reads.length || reads.some((one) => one.ok)) return false;
  say(`UNREADABLE (${cable.off ? 'cut' : 'connected'}): ${JSON.stringify(reads)}`);
  say('   Android says:', (await sh("logcat -d -t 2500 | grep -iE 'MediaProvider|PhotoPicker|FileNotFound|ContentUri|cr_|FuseDaemon|UriGrants|SecurityException' | grep -v CONSOLE | tail -30")).slice(0, 6000));
  say('   after it:', await facts(picked)); await androidReads(picked);
  await untilAge(5); await again(cable.off ? 'still cut' : 'connected'); await untilAge(15); await again(cable.off ? 'still cut' : 'connected');
  return true;
};

// ===== 8. measuring only: can the page read a picked picture, with the connection up and with it cut?
const measuring = (name, list, from) => step(name, async () => {
  const kinds = (list ?? '').split(',').filter(Boolean), tally = {}; let n = from;
  const once = async (kind, picked, during) => {
    say(`[${kind}] before the pick:`, await facts(picked));
    if (!(await pick(picked, 'photo', during))) return undefined;
    await until(() => page.eval('window.proof.given && (window.reads.some((one) => one.ok) || window.reads.length > 2)'), 30_000, 100);
    const { given, reads } = await page.eval('({ given: window.proof, reads: window.reads })'), first = reads.findIndex((one) => one.ok);
    const how = first === 0 ? 'ok' : first > 0 ? `ok-at-read-${first + 1}` : 'UNREADABLE'; (tally[kind] ??= []).push(how);
    say(`[${kind}] ${how}: ${JSON.stringify(reads)} the page got ${JSON.stringify(given.files)}`);
    if (how === 'ok') await androidReads(picked);
    say('   the app’s own copies now:', (await sh(`run-as ${APP} sh -c 'find cache/picked -type f -exec stat -c "%s %n" {} + 2>&1 | tail -4'`)).replace(/\s+/g, ' '));
    if (how !== 'ok') {
      await sleep(1500); await shot(`8-${kind}`); say('   the page shows:', JSON.stringify(await standing('nothing of the kind'))); await unread(picked);
      if (cable.off) { await back(); await sleep(2500); await again('connection back'); } await sleep(12_000); await again('later, connected');
    }
    await clear('.composer-input'); return how !== 'ok';
  };
  for (const [at, kind] of kinds.entries()) {
    say(`=== ${at + 1} of ${kinds.length}: ${kind}`);
    const off = kind.startsWith('cut-'), where = (picked) => `/sdcard/DCIM/Camera/${picked.name}`;
    const line = async () => { if (off && !cable.off) await cut(); else if (!off && cable.off) { await back(); await sleep(5000); } else await sleep(3000); };
    try {
      let picked, during;
      if (kind.endsWith('camera')) {
        const newest = () => sh('ls -t /sdcard/DCIM/*/*.jpg 2>/dev/null | head -1'), old = await newest();
        for (const app of ['com.android.camera2', 'com.google.android.GoogleCamera']) for (const right of ['CAMERA', 'RECORD_AUDIO', 'ACCESS_FINE_LOCATION', 'ACCESS_COARSE_LOCATION']) await sh(`pm grant ${app} android.permission.${right}`);
        await sh('am start -W -a android.media.action.STILL_IMAGE_CAMERA'); await sleep(4000); await tapText(/^(No thanks|Next|Got it|Deny|Skip)$/i, 2500); await sleep(1500); await sh('input keyevent 27');
        const file = await until(async () => { const one = await newest(); return one && one !== old ? one : undefined; }, 20_000, 200);
        await sh(`am start -n ${MAIN}`); await sleep(800); if (!file) { say('the camera took no picture'); continue; }
        picked = { name: path.posix.basename(file), path: file, size: Number(await sh(`stat -c %s ${file}`)) };
      } else { n += 1; picked = await fresh(`m-${n}.jpg`, 200 + n); }
      if (kind.endsWith('emptied')) say('the picker’s own files are removed:', await sh('rm -rf /data/media/0/.transforms/synthetic; ls -a /data/media/0/.transforms 2>&1 | tr "\\n" " "'));
      if (kind.endsWith('restarted')) { say('Android’s media process is started anew:', await sh('for n in com.google.android.providers.media.module com.android.providers.media.module; do p=$(pidof $n); [ -n "$p" ] && echo was $p && kill -9 $p; done; sleep 15; pidof com.google.android.providers.media.module com.android.providers.media.module | tr "\\n" " "')); await openApp(); }
      await inChat(); await line();
      if (kind.endsWith('untouched')) await sleep(65_000);
      if (kind.endsWith('changed')) during = async () => { await sh(`touch ${where(picked)}`); };
      if (await once(kind, picked, during)) { await line(); await once(`${kind}, picked anew`, picked); }
    } catch (error) {
      say(`[${kind}] broke:`, String(error?.message ?? error).slice(0, 300)); await shot(`8-${kind}-broke`);
      for (let i = 0; i < 3 && !(await front()).startsWith(APP); i += 1) { await sh('input keyevent 4'); await sleep(1000); }
      await openApp(); await inChat(); await clear('.composer-input');
    }
  }
  for (const [kind, all] of Object.entries(tally)) say(`MEASURED ${kind}: ${all.join(' ')}`);
});
if (process.env.MEASURE) await measuring('8 measuring: reading a picked picture, connection up and cut', process.env.MEASURE, 0);

for (let n = 1; n <= Number(process.env.A ?? 0); n += 1) await step(`A${n} chat, cut: photo, words, Send, the app ended, opened while still cut, then the connection back`, async () => {
  const quick = n % 2 === 0, words = `Heron at the lake, number ${n}`; // every second try has its words first and sends as soon as the picture stands there
  const tell = (how) => say(`TRY A${n}: ${results.some((one) => one.step === now && !one.ok) ? 'FAILED, ' : ''}${how}`);
  const picked = await fresh(`a-${n}.jpg`, 100 + n); await openApp(); await inChat(); await clear('.composer-input'); await cut(); say('before the pick:', await facts(picked));
  if (quick) await write('.composer-input', words);
  if (!(await pick(picked, 'photo'))) return;
  const chip = await until(() => page.eval('window.proof.shown && window.proof'), 15_000, 60);
  if (!check(chip, 'the chip stands in the field')) { await shot(`A${n}-no-chip`); say('page:', JSON.stringify(await standing(words))); return; }
  picked.shown = chip.files[0]?.name; const took = Math.round(chip.shown - chip.given); check(took < 1000, `${took} ms after Android gave the page the file (${picked.shown}, ${chip.files[0]?.size} bytes)`);
  if (!quick) { await write('.composer-input', words); await sleep(1500); }
  const before = await standing(words); say('before Send:', JSON.stringify(before)); await shot(`A${n}-field`);
  const early = before.chips === 0;
  if (early) check(before.field === words && names(before, picked), 'the picture could not be read: a note names it and the words stand in the field'); else await send();
  const read = async (when) => { const end = await until(async () => way(await standing(words), words, picked), 25_000, 200), at = await standing(words); say(`${when}:`, end ?? 'NEITHER', JSON.stringify(at)); return { end, at }; };
  if (!early) check((await read('after Send')).end, 'the line waits with its file, or the words are back and the note names the picture'); await shot(`A${n}-sent`);
  await tellReads(); await unread(picked); await endApp(); await openApp(); await inChat();
  const { end, at } = await read('opened again, still cut'); await shot(`A${n}-opened`);
  if (early) check(at.field === words, `the words stand in the field again (a note names the picture: ${names(at, picked)})`); else check(end, 'nothing is lost: the line waits with its file, or the words stand in the field and the note names the picture');
  check((await messagesWith(words)).length === 0, 'the PC does not have it yet'); await back();
  if (end === 'waits') { await arrives('the message', messagesWith, words, picked); await settled(words); tell('arrived with its picture'); return; }
  await sleep(15_000); const last = await standing(words), sent = (await messagesWith(words)).length;
  check(last.field === words && sent === 0, `connected again: the words still stand in the field and nothing went out without the picture (${JSON.stringify({ ...last, sent })})`);
  await shot(`A${n}-end`); tell(`no bytes from the browser, words in the field, ${early ? 'note before Send' : 'note after Send'}`);
});

if (process.env.LATE) await measuring('9 measuring: the picker’s own files removed, Android’s media process started anew', process.env.LATE, 50);

await step('1a chat, cut: sent, the app ended, opened while still cut, then the connection back', async () => {
  const picked = await bring('chat-one.jpg'), words = 'Heron at the lake'; await inChat(); await cut();
  if (!(await addInChat(picked, words))) return;
  await fieldAt('at once'); await shot('1a-field'); await sleep(6000); await fieldAt('6 s later'); await shot('1a-field-later'); await send(); await lineWaits(words, 'after Send', picked); check((await chips()).length === 0, 'the field is empty again'); await shot('1a-waits');
  await endApp(); await openApp(); await inChat(); await lineWaits(words, 'opened again, still cut', picked); await shot('1a-opened-still-cut');
  check((await messagesWith(words)).length === 0, 'the PC does not have it yet');
  await back(); await arrives('the message', messagesWith, words, picked); await settled(words); await shot('1a-arrived');
});
await step('1b chat, cut: sent, the app ended, the connection back, then opened', async () => {
  const picked = await bring('chat-two.jpg'), words = 'Kingfisher on the bridge'; await openApp(); await inChat(); await cut();
  if (!(await addInChat(picked, words))) return;
  await send(); await lineWaits(words, 'after Send', picked); await endApp(); await back(); await sleep(6000);
  await openApp(); await arrives('the message', messagesWith, words, picked); await inChat(); await settled(words); await shot('1b-arrived');
});

// ===== 2. only a draft
await step('2 a draft, cut: the app ended and opened twice, then sent', async () => {
  const picked = await bring('draft.jpg'), words = 'Woodpecker behind the house'; await openApp(); await inChat(); await cut();
  if (!(await addInChat(picked, words))) return;
  await sleep(2000);
  const stands = async (when) => {
    const read = async () => ({ words: await page.eval(`document.querySelector('.composer-input')?.value ?? null`), chips: await chips() });
    await until(async () => { const at = await read(); return at.words === words && at.chips[0]?.picture; }, 25_000);
    const at = await read(); return check(at.words === words && at.chips.length === 1 && at.chips[0].picture, `${when}: words and picture stand in the field (${JSON.stringify(at)})`);
  };
  await endApp(); await openApp(); await inChat(); await stands('opened again, still cut'); await shot('2-opened-still-cut');
  await endApp(); await back(); await sleep(4000); await openApp(); await inChat(); await sleep(6000); await stands('opened again, connection back'); await shot('2-opened-connected');
  check((await messagesWith(words)).length === 0, 'nothing was sent by itself');
  await send(); await arrives('the message', messagesWith, words, picked); await settled(words);
});

// ===== 3. the Tasks page
// A task given and not yet on the PC stands in a row of its own above the to-dos (WaitingRows.tsx).
const rowsOf = (words) => page.eval(`(() => { const has = (one) => one.innerText.includes(${JSON.stringify(words)}); const all = [...document.querySelectorAll('li.todo-row')].filter(has), waits = all.filter((one) => one.classList.contains('waiting')), box = waits[0]?.getBoundingClientRect(); return { waiting: waits.length, others: all.length - waits.length, reads: waits[0]?.innerText.replace(/\\s+/g, ' ').trim() ?? null, onScreen: !!box && box.height > 0 && box.top >= 0 && box.bottom <= innerHeight, empty: document.body.innerText.includes('Nothing to do.') }; })()`);
const rowWaits = async (words, when, name = '', ms = 20_000) => {
  const good = (row) => row.waiting === 1 && row.others === 0 && row.onScreen && !row.empty && row.reads.includes('Waiting for a connection, then it goes out by itself') && row.reads.includes(name);
  const from = Date.now(), found = await until(async () => { const row = await rowsOf(words); return good(row) ? row : undefined; }, ms, 150);
  return check(found, `${when}: the task stands in its waiting row${name ? ` with ${name}` : ''}${found ? `, seen after ${Date.now() - from} ms` : ''} (${JSON.stringify(found ?? await rowsOf(words))})`);
};
const rowGone = async (words) => { // the task is then with an agent, so the person's own to-dos need not show it
  const good = (row) => row.waiting === 0 && row.others <= 1; await until(async () => good(await rowsOf(words)), 30_000); const row = await rowsOf(words);
  check(good(row), `the waiting row is gone (${JSON.stringify(row)})`); const [task] = await tasksWith(words); say('the task on the PC is', task?.status, 'and with', String(task?.assigneeKind));
};
await step('3 the task line, cut: given, the app ended, opened while still cut, then the connection back', async () => {
  const picked = await bring('task-list.pdf'), words = 'Sort the seed boxes'; await openApp(); await go('#/tasks'); await wait(() => page.spot('.task-input-field'), Boolean, 'the task line', 60_000); await cut();
  const tapped = await pick(picked, 'file'); if (!tapped || !(await chipIsThere(picked, tapped))) return;
  await write('.task-input-field', words); await shot('3-field');
  await touch(() => page.spot('.task-input-go', 'Give'), 'Give'); await rowWaits(words, 'right after Give', picked.shown); await sleep(2000);
  const line = () => page.eval(`({ words: document.querySelector('.task-input-field')?.value ?? null, says: document.querySelector('.task-input-hint')?.textContent ?? null, page: document.body.innerText.includes(${JSON.stringify(words)}) })`);
  const at = await line(); check(at.words === '' && (await chips()).length === 0, `given: the line is empty again (${JSON.stringify(at)})`); await shot('3-given');
  await endApp(); await openApp(); await go('#/tasks'); await sleep(3000); say('opened again, still cut:', JSON.stringify(await line()), JSON.stringify(await chips())); await rowWaits(words, 'opened again, still cut', picked.shown); await shot('3-opened-still-cut');
  check((await tasksWith(words)).length === 0, 'the PC does not have it yet');
  await endApp(); await openApp(); await go('#/tasks'); await sleep(2000);
  await back(); await arrives('the task', tasksWith, words, picked); await rowGone(words); await shot('3-arrived');
});
await step('3b the task line, cut: only a draft, the app ended and opened', async () => {
  const picked = local('task-list.pdf'), words = 'Paint the garden gate'; await openApp(); await go('#/tasks'); await wait(() => page.spot('.task-input-field'), Boolean, 'the task line', 60_000); await cut();
  const tapped = await pick(picked, 'file'); if (!tapped || !(await until(() => page.eval('window.proof.shown'), 15_000, 60))) { check(false, 'the chip stands in the field'); return; }
  await write('.task-input-field', words); await sleep(2000); await endApp(); await openApp(); await go('#/tasks');
  const read = async () => ({ words: await page.eval(`document.querySelector('.task-input-field')?.value ?? null`), chips: await chips() });
  await until(async () => { const at = await read(); return at.words === words && at.chips.length === 1; }, 25_000); const at = await read();
  check(at.words === words && at.chips.length === 1, `opened again, still cut: words and file stand in the line (${JSON.stringify(at)})`); await shot('3b-opened-still-cut');
  await back(); await sleep(8000); await touch(() => page.spot('.task-input-go', 'Give'), 'Give'); await arrives('the task', tasksWith, words, picked);
});

await step('7 the task line, cut: words only, given, the app ended and opened', async () => {
  const words = 'Water the young trees'; await openApp(); await go('#/tasks'); await wait(() => page.spot('.task-input-field'), Boolean, 'the task line', 60_000); await cut();
  await write('.task-input-field', words);
  await page.eval(`void (window.noted = [], window.clicked = [], document.addEventListener('click', (event) => window.clicked.push({ on: (event.target.closest('button')?.className ?? event.target.tagName), at: Math.round(performance.now()) }), true))`);
  const state = () => page.eval(`({ clicked: window.clicked, noted: window.noted, field: document.querySelector('.task-input-field')?.value ?? null, says: document.querySelector('.task-input-hint')?.textContent ?? null, notices: [...document.querySelectorAll('[role="status"], [role="alert"], .status-line')].map((one) => one.innerText.replace(/\\s+/g, ' ').trim()).filter(Boolean) })`);
  await touch(() => page.spot('.task-input-go', 'Give'), 'Give'); await sleep(700); say('0.7 s after Give:', JSON.stringify(await state())); await shot('7-given-at-once');
  await rowWaits(words, 'right after Give'); await sleep(2000); say('later:', JSON.stringify(await state())); await shot('7-given');
  await endApp(); await openApp(); await go('#/tasks'); await rowWaits(words, 'opened again, still cut'); await sleep(1500); await shot('7-opened-still-cut');
  check((await tasksWith(words)).length === 0, 'the PC does not have it yet');
  await back(); check(await until(async () => (await tasksWith(words)).length > 0, 150_000, 700), 'the task is on the PC'); await rowGone(words); await sleep(12_000);
  const count = (await tasksWith(words)).length; expected.push({ what: 'the task', find: tasksWith, words }); check(count === 1, `exactly once (${count})`); await shot('7-arrived');
});

// ===== B. words alone, given in the first moment without a connection, while the page still believes it has one. A real outage closes
// no socket: the pipe stays open and carries nothing (mute). 'answers': the PC still gets the task, its answer never reaches the phone.
const WAYS = ['both', 'answers', 'closed', 'both', 'answers'];
for (let n = 1; n <= Number(process.env.B ?? 0); n += 1) await step(`B${n} a task of words alone, given right after the cut (${WAYS[(n - 1) % WAYS.length]})`, async () => {
  const kind = WAYS[(n - 1) % WAYS.length], words = `Prune the old hedge, number ${n}`;
  await openApp(); await go('#/tasks'); await wait(() => page.spot('.task-input-field'), Boolean, 'the task line', 60_000); await sleep(6000); await clear('.task-input-field'); await write('.task-input-field', words);
  const give = () => page.spot('.task-input-go', 'Give'); await wait(give, (at) => at?.hit, 'Give'); await sleep(500);
  await page.eval(`void (() => {
    const kept = window.kept = { from: performance.now(), gone: 0, longest: 0, where: [] };
    const look = () => { const now = performance.now(), field = document.querySelector('.task-input-field')?.value.includes(${JSON.stringify(words)}), row = [...document.querySelectorAll('li.todo-row')].find((one) => one.innerText.includes(${JSON.stringify(words)}));
      const at = row ? (row.classList.contains('waiting') ? 'waiting row' : 'row') : field ? 'field' : 'nowhere'; if (kept.where.at(-1)?.at !== at) kept.where.push({ at, ms: Math.round(now - kept.from) });
      if (at === 'nowhere') { kept.gone ||= now; kept.longest = Math.max(kept.longest, now - kept.gone); } else kept.gone = 0; };
    look(); setInterval(look, 100); window.keptNow = () => { look(); return kept; };
  })()`);
  const at = await give(); if (kind === 'closed') cable.cut(true); else cable.mute = kind;
  const missed = await page.tapAimed(at); if (!check(!missed, `Give took the tap, right after the pipe ${kind === 'closed' ? 'closed' : kind === 'both' ? 'went silent' : 'stopped carrying answers'}`)) return;
  await rowWaits(words, 'after Give', '', 60_000);
  const kept = await page.eval('window.keptNow()'); check(kept.longest < 1000 && kept.where.at(-1).at === 'waiting row', `the words were to be seen all the time (longest gap ${Math.round(kept.longest)} ms; ${JSON.stringify(kept.where)})`); await shot(`B${n}-given`);
  const there = (await tasksWith(words)).length; check(there === (kind === 'answers' ? 1 : 0), kind === 'answers' ? `the PC has the task, the phone never heard of it (${there})` : `the PC does not have it (${there})`);
  await cut(); await endApp(); await openApp(); await go('#/tasks'); await rowWaits(words, 'opened again, still cut'); await shot(`B${n}-opened`);
  await back(); check(await until(async () => (await tasksWith(words)).length > 0, 150_000, 700), 'the task is on the PC'); await rowGone(words); await sleep(12_000);
  const count = (await tasksWith(words)).length; expected.push({ what: 'the task', find: tasksWith, words }); const once = check(count === 1, `exactly once (${count})`);
  const left = await page.eval(`document.querySelector('.task-input-field')?.value ?? null`); check(left === '', `and nothing is left in the line (${left})`);
  await shot(`B${n}-arrived`); say(`TRY B${n}: ${once && !results.some((one) => one.step === now && !one.ok) ? 'stood waiting, then once on the PC' : 'FAILED'}`);
});

// ===== 5. a slow connection
await step('5 connected, slow: the chip first, the upload later', async () => {
  const picked = await bring('slow.jpg'), words = 'Owl in the barn'; await openApp(); await inChat(); await sleep(6000);
  cable.rate = 150_000; const from = cable.up; say(`the way to the PC takes ${cable.rate} bytes a second: ${Math.round(picked.size / cable.rate)} s for this picture at least`);
  const tapped = await pick(picked, 'photo'); if (!tapped || !(await chipIsThere(picked, tapped, 90_000))) return;
  say(`sent up to the PC until then: ${cable.up - from} of ${picked.size} bytes`);
  await write('.composer-input', words); await send(); const has = await hasIt(picked);
  check(!has, 'also after Send the PC does not have the picture yet'); await lineWaits(words, 'after Send', picked); await shot('5-uploads');
  await arrives('the message', messagesWith, words, picked, 300_000); say(`sent up: ${cable.up - from} bytes`); cable.rate = 0; await settled(words); await shot('5-arrived');
});

// ===== 4. the bubble, last: its service and uiautomator do not go together
let hand;
const screen = async () => { const text = await new Promise((resolve) => { let all = ''; const line = net.connect(9990, '127.0.0.1'); line.on('data', (chunk) => { all += chunk; }); line.on('close', () => resolve(all)); line.on('error', () => resolve('')); setTimeout(() => { line.destroy(); resolve(all); }, 8000); }); try { return JSON.parse(text); } catch { return []; } };
const startHand = async () => { hand?.kill(); hand = spawn('adb', ['shell', 'am', 'instrument', '-w', '--no-hidden-api-checks', `${TWO}/com.autark.probe.Hand`], { stdio: 'ignore' }); await adb('forward', 'tcp:9990', 'localabstract:autarkhand'); return until(async () => (await screen()).length > 0, 20_000); };
const mid = (at) => [Math.round((at[0] + at[2]) / 2), Math.round((at[1] + at[3]) / 2)];
const inside = ([x, y], at) => x >= at[0] && x <= at[2] && y >= at[1] && y <= at[3];
const ours = async () => (await screen()).flatMap((window) => window.nodes.map((node) => ({ ...node, window }))).filter((node) => node.window.pkg === APP);
const byId = async (id) => (await ours()).find((node) => node.id === id);
const wordsOf = (list) => list.map((node) => node.text || node.desc).filter(Boolean).join(' | ').slice(0, 600);
const tapAt = async (at) => { await sh(`input tap ${mid(at)[0]} ${mid(at)[1]}`); };
const press = async (id) => { const node = await until(() => byId(id), 8000); if (!check(node, `there: ${id}`)) { say('on the screen:', wordsOf(await ours())); await shot('missing'); return false; } await tapAt(node.at); await sleep(800); return node; };
const panelOpen = async () => !!(await byId('autark_action_send_task') ?? await byId('autark_action_collapse'));
const bubble = () => byId('autark_todo');
const openPanel = async () => { if (await panelOpen()) return true; const dot = await until(bubble, 15_000); if (!check(dot, 'the bubble is on the screen')) { await shot('no-bubble'); return false; } await tapAt(dot.at); const open = await until(panelOpen, 8000); await sleep(900); return check(open, 'its panel opens'); };
const serviceOn = async () => { await sh(`settings put secure enabled_accessibility_services ${SERVICE}; settings put secure accessibility_enabled 1`); await sleep(5000); };
const overOne = async () => { await sh(`am start -n ${ONE}/com.autark.probe.Main`); await sleep(2200); };
/** After a force-stop Android keeps the service off until somebody switches it on again. */
const bubbleAgain = async () => { for (let i = 1; i <= 3; i += 1) { await sh('settings delete secure enabled_accessibility_services'); await sh(`am start -n ${MAIN}`); await sleep(8000); await serviceOn(); await overOne(); if (!(await screen()).length) await startHand(); if (await until(bubble, 15_000)) return true; say('the bubble did not come, try', i); } return false; };
const draftHas = async (words) => { const list = await ours(); return { words: list.some((node) => (node.text || '').includes(words)), files: list.filter((node) => /, remove/i.test(node.desc || node.text)).length }; };
await step('4 the bubble, cut: a photo and words, its process ended twice, then the connection back', async () => {
  const picked = await bring('bubble.jpg'), words = 'Badger near the fence';
  await openApp(); await go('#/tasks'); await wait(() => page.spot('.task-input-field'), Boolean, 'the task line', 60_000); await clear('.task-input-field'); // the bubble shares this line
  page?.close(); page = undefined; await serviceOn(); await overOne();
  check(await startHand(), 'the screen can be read'); if (!(await until(bubble, 25_000))) await bubbleAgain();
  if (!(await openPanel())) return;
  await sleep(4000); await cut();
  if (!(await press('autark_action_attach'))) return; await sleep(3500); await shot('4-pictures');
  const grid = (await ours()).find((node) => node.cls === 'GridView'); if (!check(grid, 'the pictures stand in the panel')) { say(wordsOf(await ours())); return; }
  const cells = (await ours()).filter((node) => node.tap && node.cls !== 'GridView' && inside(mid(node.at), grid.at) && node.at[2] - node.at[0] < 330); say('pictures:', cells.length, wordsOf(cells));
  if (!check(cells[0], 'the newest picture is there')) return;
  const tapped = Date.now(); await tapAt(cells[0].at);
  const chip = await until(async () => (await draftHas(words)).files === 1, 10_000, 100); check(chip, `the picture is in the draft (${Date.now() - tapped} ms, reading included)`); check(!(await hasIt(picked)), 'the PC does not have it');
  const field = await until(async () => (await ours()).find((node) => /^Write a task$/.test(node.text) || node.cls === 'EditText'), 10_000); if (!check(field, 'the words’ field')) { say('on the screen:', wordsOf(await ours())); await shot('4-no-field'); return; }
  await tapAt(field.at); await sleep(2200); await sh(`input text '${words.replaceAll(' ', '%s')}'`); await sleep(1500); await sh('input keyevent 4'); await sleep(1500); await shot('4-draft');
  const before = await draftHas(words); check(before.words && before.files === 1, `words and picture stand in the bubble (${JSON.stringify(before)})`);
  const pid = await sh(`pidof ${APP}`); await sh(`kill -9 ${pid}`); await sleep(1500); const next = await until(async () => { const id = await sh(`pidof ${APP}; true`); return /^\d+$/.test(id) && id !== pid ? id : undefined; }, 40_000);
  say('the bubble’s process was killed; Android started it again by itself:', !!next); await overOne(); if (!(await until(bubble, 15_000))) await bubbleAgain();
  if (!(await openPanel())) return; await sleep(1200);
  const after = await draftHas(words); check(after.words && after.files === 1, `started again, still cut: words and picture stand in the bubble (${JSON.stringify(after)})`); await shot('4-draft-again');
  await press('autark_action_send_task'); await sleep(3500); say('after Send:', wordsOf(await ours())); await shot('4-waits');
  check((await tasksWith(words)).length === 0, 'the PC does not have it yet');
  await sh(`am force-stop ${APP}`); await sleep(1500); check(!/\d/.test(await sh(`pidof ${APP}; true`)), 'the bubble’s process is ended completely (force-stop)');
  check(await bubbleAgain(), 'the bubble is back, still cut'); await shot('4-again-still-cut');
  await back(); await arrives('the task', tasksWith, words, picked, 150_000, true); await openPanel(); await shot('4-arrived'); const left = await draftHas(words); check(left.files === 0, `nothing is left in the draft (${JSON.stringify(left)})`);
});

await step('6 at the very end everything is still there once', async () => { for (const { what, find, words } of expected) { const count = (await find(words)).length; check(count === 1, `${what} “${words}”: ${count}`); } });
say('crashes:', (await sh('logcat -d -b crash')).split('\n').filter((line) => /FATAL|Process: com\.teydra|^.*Caused by/.test(line)).slice(0, 10).join(' // ') || 'none');
const steps = [...new Set(results.map((one) => one.step))];
for (const name of steps) { const own = results.filter((one) => one.step === name), bad = own.filter((one) => !one.ok); say(bad.length ? 'FAILED' : 'PASSED', name, `(${own.length - bad.length} of ${own.length} checks)`); }
const failed = results.filter((one) => !one.ok).length;
say(failed ? `RESULT ${failed} checks failed` : 'RESULT all passed');
writeFileSync(path.join(out, 'proof.txt'), `${lines.join('\n')}\n`);
hand?.kill();
process.exit(failed && process.env.OF !== 'before' ? 1 : 0);
