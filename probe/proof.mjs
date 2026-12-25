// Each unsent task stands alone, deleted stays deleted, one text in the field: the real app on an emulator, the real PC runtime.
// Usage: proof.mjs <checkout> <pc-out> <proof-out>. Prints PROOF lines; pictures go to <proof-out>. No code or token is printed.
// The phone reaches the PC through one pipe only (Cable). The PC refuses new tasks while the file REFUSE exists (a line the workflow
// adds to the test PC). Texts and sounds are invented. ONLY (a pattern) picks the steps.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';

/** Where the Tasks page shows what is not sent yet: the one place to adjust when its markup changes. */
const LIST = { list: '[aria-label="Not sent yet"]', entry: 'li.todo-row.waiting', field: 'textarea.todo-entry', file: '.todo-only', send: /^Send\b/, remove: /^Delete\b/ };
const FIELD = '.task-input-field', CHIP = '.task-input-chips .task-chip.file';

const [root, pcOut, out] = process.argv.slice(2).map((dir) => path.resolve(dir));
mkdirSync(out, { recursive: true });
const load = (file) => import(pathToFileURL(path.join(root, file)).href);
const { connect } = await load('apps/desktop/test/e2e/lib/runtime-client.mjs');
const { adb, Page, run, shell } = await load('apps/android/tools/phonepc/proof-page.mjs');
const APP = 'com.teydralab.autark.android.preview', ONE = 'com.autark.probe.one', TWO = 'com.autark.probe.two';
const MAIN = `${APP}/com.teydralab.autark.android.MainActivity`, SERVICE = `${APP}/com.teydralab.autark.android.phoneuse.UseService`;
const FILES = `/data/data/${APP}/files`, REFUSE = '/tmp/proof-refuses';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const sh = (line, ms) => shell(line, ms).catch((error) => String(error.message));
const started = Date.now();
const lines = [];
const say = (...words) => { const line = ['PROOF', `+${((Date.now() - started) / 1000).toFixed(1)}s`, ...words].join(' '); lines.push(line); console.log(line); };
const results = [];
let now = '';
const check = (ok, what) => { results.push({ step: now, ok: !!ok, what }); say(ok ? 'OK  ' : 'FAIL', what); return !!ok; };
let shots = 0;
const shot = async (name) => { const file = `${String(++shots).padStart(2, '0')}-${name}.png`; try { writeFileSync(path.join(out, file), await run(['exec-out', 'screencap', '-p'], 30_000)); say('picture', file); } catch (error) { say('no picture', name, String(error.message).slice(0, 80)); } };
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
    this.sockets = new Set(); this.off = false; this.refused = 0;
    this.server = net.createServer((near) => {
      if (this.off) { this.refused += 1; near.destroy(); return; }
      const far = net.connect(to, '127.0.0.1');
      for (const [one, other] of [[near, far], [far, near]]) {
        this.sockets.add(one);
        one.on('error', () => other.destroy());
        one.on('close', () => { this.sockets.delete(one); other.destroy(); });
        one.on('data', (piece) => { if (!other.write(piece)) { one.pause(); other.once('drain', () => one.resume()); } });
      }
    });
  }
  async listen() { await new Promise((resolve) => this.server.listen(0, '127.0.0.1', resolve)); return this.server.address().port; }
  cut(off) { this.off = off; if (off) for (const socket of this.sockets) socket.destroy(); }
}
const pc = JSON.parse(readFileSync(path.join(pcOut, 'pc.json'), 'utf8'));
const owner = await connect(pc.runtimePort, pc.runtimeToken);
const relay = Number(new URL(pc.relay).port);
const cable = new Cable(relay), cablePort = await cable.listen();
for (const port of [18080, relay]) await adb('reverse', `tcp:${port}`, `tcp:${cablePort}`);
const airplane = async (on) => { await sh(`cmd connectivity airplane-mode ${on ? 'enable' : 'disable'}`); await until(async () => (await sh('settings get global airplane_mode_on')) === (on ? '1' : '0'), 10_000); };
const cut = async () => { cable.refused = 0; cable.cut(true); await airplane(true); await sleep(3000); check(cable.off && cable.sockets.size === 0, 'the connection is cut (airplane mode, the pipe to the PC closed)'); };
const back = async (settle = 12_000) => { cable.cut(false); await airplane(false); say(`the connection is back (the phone tried ${cable.refused} times)`); await sleep(settle); };
const refuse = (on) => { if (on) writeFileSync(REFUSE, ''); else rmSync(REFUSE, { force: true }); say(on ? 'the PC refuses new tasks from now on' : 'the PC takes new tasks again'); };

// ---- what the PC holds
const pcLine = async () => { const at = await owner.call('tasks.draft'); return { text: at.text, files: at.attachments.length, store: at.store, rev: at.rev, attachments: at.attachments }; };
/** The program writes the shared line, as the bubble or another device does. */
const setLine = async (text) => { for (let n = 0; n < 6; n += 1) { const at = await owner.call('tasks.draft'); const did = await owner.call('tasks.saveDraft', { store: at.store, rev: at.rev, save: `proof-${Date.now()}-${n}`, text, attachments: [] }); if (did.saved) return; } throw new Error('the PC did not take the line'); };
const db = () => new DatabaseSync(path.join(pc.dataDir, 'workforce.db'), { timeout: 5000 });
const lineRow = () => { const base = db(); try { return base.prepare("SELECT value FROM kv WHERE ns = 'ui' AND key = 'taskDraft'").get()?.value; } finally { base.close(); } };
const setLineRow = (value) => { const base = db(); try { base.prepare("UPDATE kv SET value = ? WHERE ns = 'ui' AND key = 'taskDraft'").run(value); } finally { base.close(); } };
const allTasks = () => owner.call('tasks.list', { limit: 500, includeSteps: true });
const tasksWith = async (words) => (await allTasks()).filter((task) => `${task.title}\n${task.notes}`.includes(words));
const filesOf = (task) => task.attachments ?? task.files ?? [];
const soundsOnPc = async () => (await allTasks()).flatMap(filesOf).filter((file) => /^audio\//.test(file.mime)).length;

// ---- Android's own screens (uiautomator; only before the bubble's service runs, which it would switch off)
const nodes = async () => (await sh('rm -f /sdcard/ui.xml; uiautomator dump /sdcard/ui.xml >/dev/null 2>&1; cat /sdcard/ui.xml')).match(/<node [^>]*>/g) ?? [];
const told = (node) => [/ text="([^"]*)"/.exec(node)?.[1] ?? '', / content-desc="([^"]*)"/.exec(node)?.[1] ?? ''];
const place = (node) => { const box = /bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(node); return box && [Math.round((+box[1] + +box[3]) / 2), Math.round((+box[2] + +box[4]) / 2)]; };
const tapText = async (text, ms) => { const at = await until(async () => { const node = (await nodes()).find((one) => told(one).some((word) => text.test(word))); return node && place(node); }, ms, 500); if (!at) return false; await sh(`input tap ${at[0]} ${at[1]}`); return true; };

// ---- Autark's page
let page;
const toPage = async () => {
  page?.close(); page = undefined;
  await sh(`am start -W -n ${MAIN}`);
  page = await Page.open(wait);
  await wait(() => page.text(), (text) => typeof text === 'string' && text.trim().length > 10, 'something on the page', 90_000);
  await page.go('#/tasks'); await wait(() => page.spot(FIELD), Boolean, 'the task line', 60_000); await sleep(1500);
};
const endApp = async () => { page?.close(); page = undefined; await sh(`am force-stop ${APP}`); await sleep(1500); check(!/\d/.test(await sh(`pidof ${APP}; true`)), 'the app is ended completely (force-stop, no process left)'); };
const touch = async (find, what, ms = 30_000) => {
  for (let go = 1; ; go += 1) {
    await wait(find, (at) => at?.hit, `${what} to tap`, ms); await sleep(400);
    if (!(await page.tapAimed(await find()))) return;
    if (go === 3) throw new Error(`three taps did not come to ${what}`);
  }
};
const focus = async () => { await touch(() => page.spot(FIELD), 'the task field'); await wait(() => page.eval(`document.activeElement?.matches(${JSON.stringify(FIELD)}) ?? false`), Boolean, 'the field to take the keyboard', 10_000); };
/** In place of what stands in the field, as a keyboard's word comes; '' empties it. */
const writePage = async (words) => {
  await focus();
  if (words) await page.type(words);
  else { await page.eval('void document.activeElement.select()'); await page.ask('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 }); await page.ask('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 }); }
  await sleep(300); const holds = await page.eval(`document.querySelector('${FIELD}').value`);
  check(holds === words, `the page's field holds what was typed (${JSON.stringify(holds.slice(0, 120))})`);
};
const pageLine = () => page.eval(`({ text: document.querySelector('${FIELD}')?.value ?? null, files: document.querySelectorAll('${CHIP}').length })`);
const removeChips = () => page.eval(`[...document.querySelectorAll('${CHIP} button[aria-label^="Remove"]')].map((one) => one.click()).length`);
const give = async () => { await touch(() => page.spot('.task-input-go', 'Give'), 'Give'); await sleep(2500); };
/** The unsent tasks as the page lists them. */
const entries = () => page.eval(`[...document.querySelectorAll('${LIST.list}')].flatMap((list) => [...list.querySelectorAll('${LIST.entry}')]).map((el) => { const names = [...el.querySelectorAll('button')].map((one) => (one.getAttribute('aria-label') || one.textContent).trim()); return { text: el.querySelector('${LIST.field}')?.value ?? null, says: el.innerText.replace(/\\s+/g, ' ').trim().slice(0, 160), files: el.querySelectorAll('${LIST.file}').length, send: names.some((name) => ${LIST.send}.test(name)), remove: names.some((name) => ${LIST.remove}.test(name)) }; })`);
const has = (entry, words) => (entry.text ?? entry.says).includes(words);
const inEntry = (words, what) => page.eval(`(() => {
  const entry = [...document.querySelectorAll('${LIST.list}')].flatMap((list) => [...list.querySelectorAll('${LIST.entry}')]).find((el) => (el.querySelector('${LIST.field}')?.value ?? el.innerText).includes(${JSON.stringify(words)}));
  const el = ${what === 'field' ? `entry?.querySelector('${LIST.field}')` : `[...(entry?.querySelectorAll('button') ?? [])].find((one) => ${LIST[what]}.test((one.getAttribute('aria-label') || one.textContent).trim()) && !one.disabled)`};
  if (!el) return null;
  el.scrollIntoView({ block: 'center' }); const box = el.getBoundingClientRect(), x = box.left + box.width / 2, y = box.top + box.height / 2; window.aimedAt = el;
  return { x, y, hit: el.contains(document.elementFromPoint(x, y)) };
})()`);

const step = async (name, act) => {
  if (process.env.ONLY && !new RegExp(process.env.ONLY).test(name)) return;
  now = name; say(`--- ${name}`);
  try { await act(); } catch (error) {
    check(false, `${name} broke: ${String(error?.message ?? error).slice(0, 300)}`);
    if (!linked) return; // while it is being linked the screen may show the code: no picture, no words
    await shot('broke');
    try { say('page:', (await page?.text())?.replace(/\s+/g, ' ').slice(0, 400), 'errors:', JSON.stringify(page?.errors ?? []).slice(0, 400)); } catch { say('no page'); }
  }
  if (existsSync(REFUSE)) refuse(false);
  if (cable.off) await back(4000);
};

// ===== the phone is linked
let linked = false;
await sh('settings put global hide_error_dialogs 1; settings put global window_animation_scale 0; settings put global transition_animation_scale 0; settings put global animator_duration_scale 0');
await step('0 the phone is linked', async () => {
  const uid = /uid:(\d+)/.exec(await sh(`pm list packages -U ${APP}`))?.[1];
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
  const listed = async () => (await owner.call('devices.list')).some((device) => device.kind === 'phone');
  for (let i = 0; i < 20 && !(await listed()); i += 1) if (!(await tapText(/^(Connect|Join|Continue|Next|Allow|OK)$/, 1500))) await sleep(1500);
  if (!check(await listed(), 'the phone is linked')) return;
  await sleep(8000); await toPage(); linked = true; await sleep(4000);
  say('the page’s browser:', /Chrome\/[\d.]+/.exec(await page.eval('navigator.userAgent'))?.[0], 'page size:', await page.eval('`${innerWidth}x${innerHeight} at ${devicePixelRatio}`')); await shot('tasks');
});
if (!linked) { say('RESULT the phone could not be linked'); process.exit(1); }

// ===== 1. the field: one text, and every word is where it is seen
/** Where each word is drawn: in the mirror (measured) and in the field itself (a copy with the same style, moved by its scroll). */
const look = () => page.eval(`(() => {
  const field = document.querySelector('${FIELD}'), mirror = document.querySelector('.task-input-mirror'), box = field.getBoundingClientRect(), style = getComputedStyle(field);
  const inked = (el) => { const paint = getComputedStyle(el).webkitTextFillColor || getComputedStyle(el).color; const part = /rgba\\(.*,\\s*([\\d.]+)\\)|\\/\\s*([\\d.]+)\\)/.exec(paint); return (part ? Number(part[1] ?? part[2]) : 1) > 0.05; };
  const copy = document.createElement('div');
  for (const key of ['fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'fontFeatureSettings', 'fontVariationSettings', 'letterSpacing', 'wordSpacing', 'lineHeight', 'paddingTop', 'paddingBottom', 'paddingLeft', 'paddingRight', 'whiteSpace', 'overflowWrap', 'wordBreak', 'textIndent', 'tabSize', 'direction', 'boxSizing', 'textSizeAdjust']) copy.style[key] = style[key];
  Object.assign(copy.style, { position: 'fixed', left: box.left + 'px', top: box.top + 'px', width: field.clientWidth + 'px', visibility: 'hidden' });
  copy.textContent = field.value + '\\u200b'; document.body.append(copy);
  for (const key of ['fontSize', 'lineHeight', 'letterSpacing', 'wordSpacing']) { const want = parseFloat(style[key]), got = parseFloat(getComputedStyle(copy)[key]); if (want && got && Math.abs(want - got) > 0.01) copy.style[key] = want * want / got + 'px'; } // larger system letters are counted in already
  const finder = (host) => { const texts = []; const walk = document.createTreeWalker(host, NodeFilter.SHOW_TEXT); let at = 0; while (walk.nextNode()) { texts.push([at, walk.currentNode]); at += walk.currentNode.length; }
    const point = (offset) => { const [from, node] = texts.findLast(([start]) => start <= offset) ?? texts[0]; return [node, Math.min(offset - from, node.length)]; };
    return (start, end) => { const range = document.createRange(); range.setStart(...point(start)); range.setEnd(...point(end)); const one = range.getClientRects()[0]; return one && { x: one.left, y: one.top, w: one.width, h: one.height }; }; };
  const inCopy = finder(copy), inMirror = mirror && finder(mirror);
  const words = [...field.value.matchAll(/\\S+/g)].map((hit) => { const start = hit.index, end = start + hit[0].length, own = inCopy(start, end), other = inMirror?.(start, end); return { word: hit[0], start, end, field: own && { ...own, y: own.y - field.scrollTop }, mirror: other }; });
  copy.remove();
  const plain = mirror && [...mirror.childNodes].some((node) => node.nodeType === 3 && node.data.trim().replace('\\u200b', '')) ? inked(mirror) : false, marked = !!mirror && [...mirror.querySelectorAll('mark')].some(inked);
  const top = box.top - 1, bottom = box.bottom + 1, inside = (one) => one && one.y >= top && one.y + one.h <= bottom;
  const off = Math.max(0, ...words.filter((one) => inside(one.field) || inside(one.mirror)).map((one) => one.field && one.mirror ? Math.hypot(one.field.x - one.mirror.x, one.field.y - one.mirror.y) : 999));
  return { value: field.value, same: !mirror || mirror.textContent.replace(/\\u200b/g, '') === field.value, scroll: [Math.round(field.scrollTop), mirror ? Math.round(mirror.scrollTop) : null], high: [field.clientHeight, field.scrollHeight, mirror?.scrollHeight ?? null], wide: [field.clientWidth, mirror?.clientWidth ?? null], fontPx: style.fontSize, draws: { field: inked(field), mirror: plain || marked, mirrorPlain: plain }, hint: field.matches(':placeholder-shown'), off: Math.round(off * 10) / 10, focused: document.activeElement === field, top, bottom, words };
})()`);
/** One text is seen; a tap on the first, a middle and the last word that is seen puts the caret into that word. */
const judge = async (name, { picture = true } = {}) => {
  await sleep(500); const at = await look();
  say(`${name}: scroll field/mirror ${at.scroll.join('/')} px, heights ${at.high.join('/')}, widths ${at.wide.join('/')}, font ${at.fontPx}, drawn by ${JSON.stringify(at.draws)}, the two texts are ${at.off} px apart`);
  if (picture) await shot(`1-${name.replace(/[^a-z0-9]+/gi, '-')}`);
  check(at.draws.field !== at.draws.mirror && !(at.hint && at.draws.mirrorPlain) && at.same, `${name}: one text is drawn`);
  check(at.wide[0] === at.wide[1] && Math.abs(at.scroll[0] - at.scroll[1]) <= 1, `${name}: both layers are equally wide (${at.wide.join('/')}) and scrolled alike (${at.scroll.join('/')})`);
  check(at.off <= 2, `${name}: what is seen lies on what is edited (${at.off} px apart)`);
  const layer = at.draws.field ? 'field' : 'mirror';
  const seenIn = (now) => now.words.filter((one) => { const box = one[layer]; return box && box.y >= now.top && box.y + box.h <= now.bottom; });
  const all = seenIn(at); if (!check(all.length, `${name}: words are to be seen (${all.length} of ${at.words.length})`)) return at;
  for (const [which, pick] of [['first', 0], ['middle', Math.floor(all.length / 2)], ['last', all.length - 1]]) {
    await page.spot(FIELD); await sleep(200); // it scrolls the field back when the keyboard pushed it away
    const fresh = seenIn(await look()), aim = fresh.find((one) => one.start === all[pick].start) ?? fresh[Math.min(pick, fresh.length - 1)], box = aim[layer];
    await page.tap(box.x + box.w / 2, box.y + box.h / 2); await sleep(900);
    const caret = await page.eval(`(() => { const field = document.querySelector('${FIELD}'); return { at: field.selectionStart, to: field.selectionEnd, on: document.activeElement === field }; })()`);
    const got = at.words.find((one) => caret.at >= one.start && caret.at <= one.end)?.word ?? '(between)';
    check(caret.on && caret.at >= aim.start && caret.at <= aim.end, `${name}: a tap on the ${which} word seen, “${aim.word}” (${aim.start}–${aim.end}), puts the caret there (at ${caret.at}, ${got})`);
  }
  return at;
};
const long = (kind, n = 22) => Array.from({ length: n }, (_, i) => (i === 9 ? `${kind}${i} call the gardener tomorrow at 15:00` : `${kind}${i} shelf gets paint`)).join(', ');
const scrollTo = (where) => page.eval(`void (() => { const field = document.querySelector('${FIELD}'); field.scrollTop = ${where} * (field.scrollHeight - field.clientHeight); })()`);
/** The program puts a text into the open page, through the PC, as the bubble's words come. */
const fromProgram = async (text) => { await setLine(text); const came = await until(async () => (await pageLine()).text === text, 25_000); if (!came) say('the page shows instead:', JSON.stringify((await pageLine()).text?.slice(0, 200))); return check(came, `the program's text (${text.length} letters) is in the page's field`); };
const emptyField = async () => { await writePage(''); await until(async () => (await pcLine()).text === '', 15_000); };
for (const [font, label] of [['1.0', 'usual letters'], ['1.3', 'larger letters']]) {
  await step(`1 the field, ${label}`, async () => {
    const tag = font === '1.0' ? '' : 'large ';
    await sh(`settings put system font_scale ${font}`); await sleep(1500); await sh(`am force-stop ${APP}`); await toPage(); await sleep(4000);
    say('system font scale:', await sh('settings get system font_scale'));
    await emptyField(); await writePage('Water the plants'); await judge(`${tag}short typed`);
    await emptyField(); await writePage('Call the gardener tomorrow at 15:00 about the hedge'); await judge(`${tag}time typed`);
    await emptyField(); await fromProgram('Fix the gate on Monday at 9:30 before lunch'); await judge(`${tag}time by program`);
    await emptyField(); await writePage(long('t')); await judge(`${tag}long typed`); await scrollTo(0); await judge(`${tag}long typed scrolled to the top`); await scrollTo(0.5); await judge(`${tag}long typed scrolled to the middle`); await scrollTo(1); await judge(`${tag}long typed scrolled to the end`);
    await fromProgram(long('p', 24)); await judge(`${tag}long by program over a field scrolled to the end`);
    await scrollTo(0.5); await sleep(400); await fromProgram(long('q', 30)); await judge(`${tag}long by program over a field scrolled to the middle`);
    await fromProgram(long('q', 14)); await judge(`${tag}shorter by program over a scrolled field`);
    await emptyField(); await page.eval('void document.activeElement?.blur?.()'); await fromProgram(long('r')); await judge(`${tag}long by program not touched`); await scrollTo(1); await judge(`${tag}long by program scrolled to the end`);
    await endApp(); await toPage(); await sleep(3000); await judge(`${tag}long after opening again`);
    // a line added at the end while the field is scrolled away, as dictated words are
    await focus(); await scrollTo(1); await sleep(300); await fromProgram(`${long('r')}, and dictated words come at the end of it all`); await judge(`${tag}words added at the end`);
    // without a comma or a space at the line's end, blank lines, very long word
    await fromProgram('One\n\n\nTwo with some more words\nhttps://example.org/a/very/long/address/without/any/space/in/it/at/all?and=more\n\nFive   three spaces\nSix\nSeven\nEight\n'); await judge(`${tag}rows and a long address`);
    // a reading, no check: the same field without its scroll bar
    await page.eval(`void (() => { const rule = document.createElement('style'); rule.id = 'no-bar'; rule.textContent = '${FIELD}::-webkit-scrollbar { display: none; width: 0 }'; document.head.append(rule); })()`);
    for (const [kind, n] of [['c', 22], ['d', 14]]) { await fromProgram(long(kind, n)); await scrollTo(1); await sleep(500); const bare = await look(); say(`TRIAL ${tag}without the scroll bar, ${n} parts: widths ${bare.wide.join('/')}, heights ${bare.high.join('/')}, scroll ${bare.scroll.join('/')}, ${bare.off} px apart`); }
    await page.eval(`void document.getElementById('no-bar').remove()`);
    // what a keyboard shows while a word is not finished yet
    await emptyField(); await writePage('Bring the '); await page.eval(`void (() => { const field = document.querySelector('${FIELD}'); field.setSelectionRange(field.value.length, field.value.length); })()`);
    await page.ask('Input.imeSetComposition', { text: 'ladder', selectionStart: 6, selectionEnd: 6 }); await sleep(600); const typing = await look(); await shot(`1-${tag}word-not-finished`.replace(' ', '-'));
    check(typing.same && typing.off <= 2 && typing.value === 'Bring the ladder', `${tag}a word the keyboard has not finished: one text (${JSON.stringify({ value: typing.value, same: typing.same, off: typing.off })})`);
    await page.ask('Input.insertText', { text: 'ladder' }); await emptyField(); const empty = await look(); await shot(`1-${tag}empty`.replace(' ', '-')); check(empty.hint && empty.same, `${tag}the empty field shows only its question`);
  });
}

// ===== the bubble: its service and uiautomator do not go together
let hand;
const screen = async () => { const text = await new Promise((resolve) => { let all = ''; const line = net.connect(9990, '127.0.0.1'); line.on('data', (chunk) => { all += chunk; }); line.on('close', () => resolve(all)); line.on('error', () => resolve('')); setTimeout(() => { line.destroy(); resolve(all); }, 8000); }); try { return JSON.parse(text); } catch { return []; } };
const startHand = async () => { hand?.kill(); hand = spawn('adb', ['shell', 'am', 'instrument', '-w', '--no-hidden-api-checks', `${TWO}/com.autark.probe.Hand`], { stdio: 'ignore' }); await adb('forward', 'tcp:9990', 'localabstract:autarkhand'); return until(async () => (await screen()).length > 0, 20_000); };
const mid = (at) => [Math.round((at[0] + at[2]) / 2), Math.round((at[1] + at[3]) / 2)];
const ours = async () => (await screen()).flatMap((window) => window.nodes.map((node) => ({ ...node, window }))).filter((node) => node.window.pkg === APP);
const byId = async (id) => (await ours()).find((node) => node.id === id);
const wordsOf = (list) => list.map((node) => node.text || node.desc).filter(Boolean).join(' | ').slice(0, 700);
const tapAt = async (at) => { await sh(`input tap ${mid(at)[0]} ${mid(at)[1]}`); };
const press = async (id) => { const node = await until(() => byId(id), 8000); if (!check(node, `there: ${id}`)) { say('on the screen:', wordsOf(await ours())); await shot('missing'); return false; } await tapAt(node.at); await sleep(800); return node; };
const panelOpen = async () => !!(await byId('autark_action_send_task') ?? await byId('autark_action_collapse'));
const bubble = () => byId('autark_todo');
const openPanel = async () => { if (await panelOpen()) return true; const dot = await until(bubble, 15_000); if (!check(dot, 'the bubble is on the screen')) { await shot('no-bubble'); return false; } await tapAt(dot.at); const open = await until(panelOpen, 8000); await sleep(900); return check(open, 'its panel opens'); };
const serviceOn = async () => { await sh(`settings put secure enabled_accessibility_services ${SERVICE}; settings put secure accessibility_enabled 1`); await sleep(5000); };
const overOne = async () => { await sh(`am start -n ${ONE}/com.autark.probe.Main`); await sleep(2200); };
/** After a force-stop Android keeps the service off until somebody switches it on again. */
const bubbleAgain = async () => { page?.close(); page = undefined; for (let i = 1; i <= 3; i += 1) { await sh('settings delete secure enabled_accessibility_services'); await sh(`am start -n ${MAIN}`); await sleep(8000); await serviceOn(); await overOne(); if (!(await screen()).length) await startHand(); if (await until(bubble, 15_000)) return true; say('the bubble did not come, try', i); } return check(false, 'the bubble came back'); };
const toBubble = async () => { page?.close(); page = undefined; await overOne(); if (!(await until(bubble, 12_000)) && !(await panelOpen())) await bubbleAgain(); if (!(await openPanel())) throw new Error('the bubble’s panel does not open'); await sleep(2500); };
const reopen = async () => { await endApp(); await bubbleAgain(); };
/** The bubble's field: an EditText while it is written in; until it is tapped a plain text stands in its place, right above the paper clip. */
const fieldOf = (list) => {
  const edit = list.find((node) => node.cls === 'EditText'); if (edit) return edit;
  const clip = list.find((node) => /^autark_action_(attach|close_menu)$/.test(node.id)); if (!clip) return undefined;
  return list.filter((node) => node.cls === 'TextView' && node.tap && !node.id && !node.desc && clip.at[1] - node.at[3] > -40 && clip.at[1] - node.at[3] < 80).sort((a, b) => b.at[3] - a.at[3])[0];
};
const bubbleField = async () => fieldOf(await ours());
/** What the bubble's panel shows as the draft. */
const bubbleLine = async () => { const list = await ours(), field = fieldOf(list); return { text: /^Write a task$/.test(field?.text ?? '') ? '' : field?.text ?? null, files: list.filter((node) => /, remove$/i.test(node.desc || node.text)).length }; };
const typeBubble = async (words) => { const field = await until(bubbleField, 10_000); if (!field) { say('on the screen:', wordsOf(await ours())); throw new Error('the bubble shows no field for words'); } const held = (await bubbleLine()).text; await tapAt(field.at); await sleep(2000); await sh('input keycombination 113 123'); await sleep(200); if (held) { say('the bubble\'s field was not empty, the new words go on a row of their own:', JSON.stringify(held)); await sh('input keyevent 66'); await sleep(200); } await sh(`input text '${words.replaceAll(' ', '%s')}'`); await sleep(1500); say('the bubble\'s field now holds', JSON.stringify((await bubbleLine()).text)); };
/** The last letters of the bubble's words go, by the keyboard's own key. */
const eraseBubble = async (count) => { const field = await until(bubbleField, 10_000); if (!field) throw new Error('the bubble shows no field for words'); await tapAt(field.at); await sleep(2000); await sh('input keycombination 113 123'); await sleep(200); await sh(`input keyevent ${Array(count).fill(67).join(' ')}`); await sleep(1500); };
const closeKeyboard = async () => { if (/mInputShown=true/.test(await sh('dumpsys input_method'))) { await sh('input keyevent 4'); await sleep(1200); } };
/** Send in the bubble. A slow emulator may be too late with the page's picture: that is no answer from the PC, so Send is tapped again. */
const sendBubble = async (rest) => { for (let i = 1; i <= 4; i += 1) { if (!(await press('autark_action_send_task'))) return false; await sleep(rest); if (!(await ours()).some((node) => /took too long for the screenshot/.test(`${node.text} ${node.desc}`))) return true; say('the emulator was too slow for the picture, Send again, try', i); } return check(false, 'the emulator took the picture for Send'); };
/** What the bubble keeps on the phone: its draft, its recordings, its unsent entries. */
const disk = async () => {
  const raw = await sh(`cd ${FILES} && { echo '==draft'; cat bubble-outbox/draft.json 2>/dev/null; echo; echo '==sounds'; ls bubble-sound 2>/dev/null; for d in bubble-outbox/*/; do [ -f $d/entry.json ] || continue; echo '==entry'; cat $d/entry.json; echo; done; }`);
  const part = (name) => raw.split(/^==/m).filter((one) => one.startsWith(name)).map((one) => one.slice(name.length).trim());
  const json = (text) => { try { return JSON.parse(text); } catch { return undefined; } };
  return { draft: json(part('draft')[0] ?? '')?.text ?? '', sounds: (part('sounds')[0] ?? '').split('\n').filter((name) => /\.(wav|m4a)$/.test(name.trim())).length, entries: part('entry').map(json).filter(Boolean).map((entry) => ({ text: entry.text ?? entry.fields?.text ?? '', files: (entry.files ?? []).length, pictures: (entry.files ?? []).filter((file) => /^image\//.test(file.mime ?? '')).length, line: !!entry.line, sounds: (entry.files ?? []).filter((file) => /audio|\.wav|\.m4a/.test(JSON.stringify(file))).length })) };
};
/** An invented sound, put where the app keeps a finished recording nobody has transcribed (this emulator has no microphone). */
let tones = 0;
const placeSound = async () => {
  const rate = 16_000, count = rate * 3, tone = 300 + 90 * tones++, wav = Buffer.alloc(44 + count * 2);
  wav.write('RIFF', 0); wav.writeUInt32LE(36 + count * 2, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate * 2, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(count * 2, 40);
  for (let i = 0; i < count; i += 1) wav.writeInt16LE(Math.round(9000 * Math.sin(2 * Math.PI * tone * i / rate)), 44 + i * 2);
  writeFileSync('/tmp/tone.wav', wav); await adb('push', '/tmp/tone.wav', '/data/local/tmp/tone.wav');
  await endApp(); const name = `${Date.now()}-0001-dictation-3000.wav`;
  await sh(`cd ${FILES} && mkdir -p bubble-sound && cp /data/local/tmp/tone.wav bubble-sound/${name} && chown -R $(stat -c %u:%g .) bubble-sound && chmod 700 bubble-sound && chmod 600 bubble-sound/${name} && restorecon -R bubble-sound`);
  say('an invented recording is placed:', name, `${wav.length} bytes`); await bubbleAgain(); await toBubble();
  const there = await until(async () => (await bubbleLine()).files === 1, 15_000); return check(there, `the recording stands in the bubble's draft (${JSON.stringify(await bubbleLine())})`);
};

// ---- each word and each recording put in ends as a task, or was deleted on purpose
let ledger = [], soundsBefore = 0; const total = { put: 0, right: 0 };
const put = (words, fate = 'task') => ledger.push({ words, fate }); // words: a marker that stands in no other text; 'recording' counts sounds
const fateOf = (words, fate) => { const one = ledger.findLast((item) => item.words === words); if (one) one.fate = fate; };
const account = async () => {
  if (!ledger.length) return;
  await toPage(); await sleep(3000); const field = await pageLine(), listed = await entries(), phone = await disk(), line = await pcLine();
  await shot(`${now.split(' ')[0]}-at-the-end-page`);
  say('at the end: page field', JSON.stringify(field), '| page list', JSON.stringify(listed), '| bubble', JSON.stringify(phone), '| the PC’s line', JSON.stringify({ text: line.text, files: line.files }));
  for (const { words, fate } of ledger.filter((item) => item.words !== 'recording')) {
    const tasks = (await tasksWith(words)).length, waits = listed.filter((entry) => has(entry, words)).length + phone.entries.filter((entry) => entry.text.includes(words)).length, drafts = [field.text ?? '', phone.draft, line.text].filter((text) => text.includes(words)).length;
    const good = (fate === 'task' ? tasks === 1 : tasks === 0) && !waits && !drafts; total.put += 1; if (good) total.right += 1;
    check(good, `“${words}” ${fate === 'task' ? 'was sent' : 'was deleted'}: ${tasks} on the PC as a task, ${waits} waiting, in ${drafts} of 3 drafts`);
  }
  const sounds = ledger.filter((item) => item.words === 'recording'), sent = sounds.filter((item) => item.fate === 'task').length;
  if (sounds.length) {
    const on = await soundsOnPc() - soundsBefore, left = phone.sounds + phone.entries.reduce((sum, entry) => sum + entry.sounds, 0) + line.files + field.files, good = on === sent && left === 0; total.put += sounds.length; if (good) total.right += sounds.length;
    check(good, `recordings: ${sounds.length} put in, ${sent} sent, ${sounds.length - sent} deleted; on the PC in tasks: ${on}, still in a draft or waiting: ${left}`);
  }
};
/** A clean start: nothing in any draft or queue of the phone or the PC. */
const clean = async () => {
  ledger = []; soundsBefore = await soundsOnPc();
  await sh(`am force-stop ${APP}`); page = undefined; await sh(`rm -rf ${FILES}/bubble-outbox ${FILES}/bubble-sound ${FILES}/bubble-take`); await setLine('');
  for (let i = 0; i < 3; i += 1) { await toPage(); await sleep(4000); await removeChips(); if ((await pageLine()).text) await writePage(''); await sleep(2500); await setLine(''); const at = await pageLine(); if (!at.text && !at.files) break; }
  for (let i = 0; i < 6 && (await entries()).length; i += 1) { const gone = await page.eval(`(() => { const one = [...document.querySelectorAll('${LIST.list} button')].find((el) => ${LIST.remove}.test((el.getAttribute('aria-label') || el.textContent).trim())); one?.click(); return !!one; })()`); if (!gone) break; await sleep(800); }
  await sh(`am force-stop ${APP}`); await sh(`rm -rf ${FILES}/bubble-outbox ${FILES}/bubble-sound ${FILES}/bubble-take`); await setLine(''); await bubbleAgain(); await sleep(3000);
  const phone = await disk(), line = await pcLine(); say('clean start:', JSON.stringify(phone), JSON.stringify({ text: line.text, files: line.files }));
};
/** The same line on the page, in the bubble and – with a connection – on the PC. Without one only the side that changed it (own) must
 *  hold it; what the other side shows meanwhile is written down as a NOTE. */
const agree = async (when, text, files, { online = true, picture = true, own } = {}) => {
  const good = (at) => at.text === text && at.files === files, name = when.replace(/[^a-z0-9]+/gi, '-').slice(0, 40), id = now.split(' ')[0];
  const read = async (from, what) => { const at = (await until(async () => { const one = await from(); return good(one) ? one : undefined; }, 20_000, 700)) ?? await from(), words = `${when}: ${what} holds ${JSON.stringify(text)} and ${files} files (${JSON.stringify({ text: at.text, files: at.files })})`; if (!own || what.endsWith(own)) check(good(at), words); else say(good(at) ? 'NOTE yes,' : 'NOTE not yet,', words); };
  await toBubble(); await read(bubbleLine, 'the bubble'); if (picture) await shot(`${id}-${name}-bubble`);
  await toPage(); await read(pageLine, 'the page'); if (picture) await shot(`${id}-${name}-page`);
  if (online) await read(pcLine, 'the PC');
};

// ===== 2. deleted stays deleted
await step('2a words deleted on one side are gone on the other, with a connection', async () => {
  await clean(); await toPage(); await writePage('Buy lamps for the hall and a ladder'); await agree('written', 'Buy lamps for the hall and a ladder', 0);
  await writePage('Buy lamps and a ladder'); await agree('words deleted in the page', 'Buy lamps and a ladder', 0);
  await toBubble(); await eraseBubble(' and a ladder'.length); await closeKeyboard(); await agree('words deleted in the bubble', 'Buy lamps', 0);
  await reopen(); await sleep(4000); await agree('ended and opened again', 'Buy lamps', 0);
  await toPage(); await writePage(''); await agree('all deleted in the page', '', 0); await reopen(); await agree('all deleted, ended and opened again', '', 0);
  put('lamps', 'gone'); put('ladder', 'gone'); await account();
});
await step('2b words deleted while the PC cannot be reached', async () => {
  await clean(); await toPage(); await writePage('Paint the fence green and blue'); await agree('written', 'Paint the fence green and blue', 0, { picture: false });
  await cut(); await toPage(); await writePage('Paint the fence'); await sleep(2000); await reopen(); await agree('deleted in the page, ended, still cut', 'Paint the fence', 0, { online: false, own: 'page' });
  await back(); await agree('connected again', 'Paint the fence', 0);
  await cut(); await toBubble(); await eraseBubble(' fence'.length); await closeKeyboard(); await reopen(); await agree('deleted in the bubble, ended, still cut', 'Paint the', 0, { online: false, own: 'bubble' });
  await back(); await agree('connected again after the bubble', 'Paint the', 0);
  await cut(); await toBubble(); await eraseBubble(12); await closeKeyboard(); await sleep(2500); await agree('all deleted in the bubble, still cut', '', 0, { online: false }); await reopen(); await agree('all deleted in the bubble, ended, still cut', '', 0, { online: false }); await back(); await agree('all deleted in the bubble without the PC, connected again', '', 0);
  put('fence', 'gone'); put('green', 'gone'); await account();
});
await step('2c words deleted while the phone was with another line of the PC', async () => {
  await clean(); await toPage(); const old = 'Rake the leaves behind the shed'; await writePage(old); await agree('written', old, 0, { picture: false });
  const first = lineRow(); check(first && JSON.parse(first).text === old, 'the PC’s line is set aside'); await cut();
  setLineRow(JSON.stringify({ store: 'line_other_pc', rev: 1, text: old, attachments: [], save: 'proof-other' })); say('the PC now has a line of another origin with the same words, as a second PC would'); await back(); await agree('with the other line', old, 0);
  await toPage(); await writePage('Rake'); await agree('words deleted there', 'Rake', 0);
  await cut(); setLineRow(first); say('the first line is back, with the old words'); await back(); await agree('back at the first line', 'Rake', 0);
  await toPage(); await writePage(''); put('leaves', 'gone'); await sleep(6000); await account();
});
await step('2g a whole text deleted in the page while the PC cannot be reached, then the same words written anew', async () => {
  const words = 'Repair the gutter above the door';
  await clean(); await toPage(); await writePage(words); await agree('written', words, 0, { picture: false }); await cut();
  await toPage(); await writePage(''); await sleep(2500); await agree('all deleted in the page, still cut', '', 0, { online: false });
  await reopen(); await agree('all deleted in the page, ended, still cut', '', 0, { online: false }); await back(); await agree('all deleted in the page, connected again', '', 0);
  await toPage(); await writePage(words); await agree('written once more', words, 0, { picture: false }); await cut();
  await toPage(); await writePage(''); await sleep(2500); await agree('deleted once more, still cut', '', 0, { online: false, picture: false });
  await toPage(); await writePage(words); await sleep(1500); await back(); await agree('the same words written anew without the PC, connected again', words, 0);
  await toPage(); await writePage(''); await agree('and deleted with a connection', '', 0, { picture: false }); put('gutter', 'gone'); await account();
});
await step('2h the open bubble reads its list again when the PC is back', async () => {
  const gone = async () => (await ours()).some((node) => /not reachable right now/i.test(node.text || node.desc));
  await clean(); await cut(); await toBubble(); const said = await until(gone, 45_000); if (!check(said, 'without the PC the open bubble says that it is not reachable')) say('on the screen:', wordsOf(await ours()));
  await shot('2h-bubble-without-the-pc'); await back(0); const from = Date.now(); const read = await until(async () => (await panelOpen()) && !(await gone()), 90_000);
  check(read, `with the PC back the line is gone by itself, nothing was touched (${((Date.now() - from) / 1000).toFixed(1)} s)`); check(await panelOpen(), 'the bubble is still open'); say('on the screen:', wordsOf(await ours())); await shot('2h-bubble-with-the-pc');
});
await step('2d a recording nobody transcribed, deleted in the page', async () => {
  await clean(); await placeSound(); put('recording', 'gone'); await shot('2d-recording-bubble'); await toPage();
  const came = await until(async () => (await pageLine()).files === 1, 30_000); check(came, `the recording stands in the page too (${JSON.stringify(await pageLine())})`); await shot('2d-recording-page');
  say('removed in the page:', await removeChips()); await sleep(4000); await agree('deleted in the page', '', 0); await reopen(); await sleep(4000); await agree('deleted in the page, ended and opened again', '', 0); await account();
});
await step('2e a recording nobody transcribed, deleted in the bubble while the PC cannot be reached', async () => {
  await clean(); await placeSound(); put('recording', 'gone'); await toPage(); await until(async () => (await pageLine()).files === 1, 30_000); await cut();
  await toBubble(); const chip = (await ours()).find((node) => /, remove$/i.test(node.desc || node.text)); if (!check(chip, 'the recording can be removed in the bubble')) { say('on the screen:', wordsOf(await ours())); return; }
  const isBack = async () => (await ours()).some((node) => /recording is back in the draft/i.test(node.text || node.desc)); check(await isBack(), 'the bubble says that the recording is back'); await tapAt(chip.at); await sleep(1500); await shot('2e-tapped'); check(!(await isBack()), 'deleted in the bubble: it no longer says that the recording is back'); await agree('deleted in the bubble, still cut', '', 0, { online: false }); await reopen(); await agree('deleted in the bubble, ended, still cut', '', 0, { online: false }); await back(); await agree('deleted in the bubble, ended, connected again', '', 0); await account();
});
await step('2f a recording deleted in the page while the PC cannot be reached', async () => {
  await clean(); await placeSound(); put('recording', 'gone'); await toPage(); await until(async () => (await pageLine()).files === 1, 30_000); await sleep(3000); await cut();
  await toPage(); say('removed in the page:', await removeChips()); await sleep(2000); await agree('deleted in the page, still cut', '', 0, { online: false }); await reopen(); await agree('deleted in the page, ended, still cut', '', 0, { online: false }); await back(); await agree('deleted in the page, connected again', '', 0); await account();
});

// ===== 3. three unsent tasks are three entries
/** Each scene has three texts of its own: what one leaves on the PC is never counted in the next. Every text ends with its mark. */
const THREE = {
  '3a': [['Wash the window frames', 'window frames'], ['Order a new door mat', 'door mat'], ['Count the spare keys', 'spare keys']],
  '3b': [['Polish the brass bell', 'brass bell'], ['Fill the bird feeder', 'bird feeder'], ['Sort the seed boxes', 'seed boxes']],
  '3c': [['Mend the kitchen stool', 'kitchen stool'], ['Air the wool blankets', 'wool blankets'], ['Sharpen the bread knife', 'bread knife']],
};
let TASKS = THREE['3a'];
const sendThree = async () => {
  for (const [n, [words, mark]] of TASKS.entries()) {
    if (n === 1) { await placeSound(); put('recording'); } else await toBubble();
    await typeBubble(words); put(mark); await closeKeyboard(); await shot(`${now.split(' ')[0]}-task-${n + 1}-written`);
    if (!(await sendBubble(8000))) throw new Error('no Send in the bubble'); say(`after Send ${n + 1}:`, JSON.stringify(await disk()));
  }
};
/** Three entries in both places, each with its own words, and no draft holds any of them. */
const three = async () => {
  await toBubble(); await shot(`${now.split(' ')[0]}-three-bubble`); const seen = await ours(), kept = await disk(), draft = await bubbleLine(); say('the bubble shows:', wordsOf(seen));
  const writing = fieldOf(seen);
  for (const [, mark] of TASKS) {
    const own = kept.entries.filter((entry) => entry.text.includes(mark) && !TASKS.some(([, other]) => other !== mark && entry.text.includes(other)));
    check(own.length === 1, `the bubble keeps “${mark}” as an entry of its own (${own.length})`);
    check(seen.some((node) => node !== writing && `${node.text} ${node.desc}`.includes(mark)), `the bubble shows “${mark}” outside its field`);
  }
  check(!TASKS.some(([, mark]) => draft.text?.includes(mark) || kept.draft.includes(mark)) && kept.sounds === 0, `the bubble's draft holds none of them (${JSON.stringify(draft)}, ${kept.sounds} recordings)`);
  await toPage(); await sleep(3000); await shot(`${now.split(' ')[0]}-three-page`); const list = await entries(), field = await pageLine(); say('the page lists:', JSON.stringify(list));
  check(list.length === 3, `the page lists three unsent tasks (${list.length})`);
  for (const [, mark] of TASKS) { const own = list.filter((entry) => has(entry, mark) && !TASKS.some(([, other]) => other !== mark && has(entry, other))); check(own.length === 1 && own[0].send && own[0].remove && own[0].text !== null, `the page has “${mark}” as an entry of its own, with a field, Send and Delete (${own.length})`); }
  check(!TASKS.some(([, mark]) => field.text?.includes(mark)) && field.files === 0, `the page's field holds none of them (${JSON.stringify(field)})`);
  return list.length === 3;
};
const actOnThree = async () => {
  const [[, first], [, second], [thirdWords, third]] = TASKS;
  await touch(() => inEntry(first, 'remove'), 'Delete at the first'); fateOf(first, 'gone'); await sleep(2500);
  check(!(await entries()).some((entry) => has(entry, first)), 'the first is deleted'); check((await entries()).length === 2, 'the other two stay');
  await touch(() => inEntry(third, 'field'), 'the words of the third'); await page.type(`${thirdWords} twice`); await sleep(1500);
  check((await entries()).some((entry) => has(entry, `${third} twice`)) && (await entries()).length === 2, 'the third holds its new words, the second is as it was');
  put(`${third} twice`); await sendEntry(`${third} twice`, 'the third'); await sendEntry(second, 'the second');
};
/** What only waits for a connection may go out by itself: without one, an entry whose Send cannot be tapped is no fault. */
const sendEntry = async (words, which) => {
  if (cable.off && !(await until(() => inEntry(words, 'send'), 4000))) say(`${which} has no Send to tap without a connection; it has to go out by itself`);
  else await touch(() => inEntry(words, 'send'), `Send at ${which}`);
  await sleep(2500); await shot(`${now.split(' ')[0]}-${which.replace(' ', '-')}-sent`);
};
/** Today there may be no entries to act on: then what a person can do is Send once more, and what arrives shows what was glued. */
const sendOnce = async () => { await toBubble(); if ((await bubbleLine()).text || (await bubbleLine()).files) { say('no three entries: Send once in the bubble, as it stands:', JSON.stringify(await bubbleLine())); await sendBubble(9000); } };
const arrived = async () => { const names = []; for (const [, mark] of TASKS) for (const task of await tasksWith(mark)) names.push(`${task.title.slice(0, 80)} [${filesOf(task).map((file) => file.mime).join(', ')}] for ${task.assigneeKind}, ${task.status}`); say(`the PC holds ${names.length} of them:`, JSON.stringify(names)); return names; };
await step('3a three tasks from the bubble while the PC refuses them, one with a recording', async () => {
  TASKS = THREE['3a']; await clean(); refuse(true); await sendThree(); const good = await three(); await reopen(); await sleep(3000); say('ended and opened again:'); const still = await three(); refuse(false);
  if (good && still) await actOnThree(); else await sendOnce();
  await sleep(20_000); const names = await arrived(); check(names.length === 2, `the PC holds exactly the two that were sent (${names.length})`); await account();
});
await step('3b three tasks from the bubble while the PC cannot be reached, one with a recording', async () => {
  TASKS = THREE['3b']; await clean(); await cut(); await sendThree(); const good = await three();
  if (good) await actOnThree(); else say('no three entries on the page: nothing there to delete or edit');
  await back(25_000); await until(async () => (await tasksWith(TASKS[1][1])).length > 0, 60_000); await sleep(12_000); const names = await arrived(); check(names.length === 2, `the PC holds exactly the two that were sent (${names.length})`); await account();
});
/** One button of an entry in the bubble's panel, by what it says of itself. */
const inBubble = async (desc) => (await ours()).find((node) => node.desc === desc);
const pressEntry = async (desc) => { const node = await until(() => inBubble(desc), 10_000); if (!check(node, `the bubble has “${desc}”`)) { say('on the screen:', wordsOf(await ours())); await shot('3c-missing'); throw new Error(`no “${desc}” in the bubble`); } await tapAt(node.at); await sleep(2500); };
await step('3c the bubble’s own buttons at three unsent tasks, with a draft in its field', async () => {
  TASKS = THREE['3c']; const [[firstWords, first], [secondWords, second], [thirdWords, third]] = TASKS, draft = 'Ask for a roof quote', kept = async (when) => { const at = await bubbleLine(); check(at.text === draft && at.files === 0, `${when}: the draft stays as it was (${JSON.stringify(at)})`); };
  await clean(); refuse(true); await sendThree(); refuse(false); await sleep(5000);
  check((await arrived()).length === 0, 'refused tasks do not go out by themselves: they wait for a tap');
  await toPage(); await page.eval("void (location.hash = '#/settings')"); await sleep(1500);
  await toBubble(); say('the bubble shows:', wordsOf(await ours())); await typeBubble(draft); put('roof quote'); await closeKeyboard(); await openPanel(); await shot('3c-draft-under-three'); await kept('with three entries');
  await pressEntry(`Delete: ${firstWords}`); fateOf(first, 'gone'); await shot('3c-first-deleted');
  check(!(await inBubble(`Edit: ${firstWords}`)) && !!(await inBubble(`Edit: ${secondWords}`)) && !!(await inBubble(`Edit: ${thirdWords}`)), 'only the first is gone'); await kept('after Delete');
  await pressEntry(`Send: ${thirdWords}`); check(await until(async () => (await tasksWith(third)).length === 1, 40_000), 'the third is on the PC'); await sleep(3000); await shot('3c-third-sent');
  check(!(await inBubble(`Edit: ${thirdWords}`)) && !!(await inBubble(`Edit: ${secondWords}`)) && !(await tasksWith(second)).length, 'the second still waits, alone'); await kept('after Send');
  await pressEntry(`Edit: ${secondWords}`); await sleep(3000); page = await Page.open(wait);
  const at = await until(async () => (await page.eval('location.hash')).startsWith('#/tasks') && page.eval('location.hash'), 15_000); check(at, `a tap on its words opens the Tasks page (${at ?? await page.eval('location.hash')})`);
  await until(async () => (await entries()).length === 1, 15_000); await shot('3c-words-tapped'); const list = await entries(); check(list.length === 1 && has(list[0], second), `there it stands, alone (${JSON.stringify(list)})`);
  await touch(() => inEntry(second, 'remove'), 'Delete at the second'); fateOf(second, 'gone'); fateOf('recording', 'gone'); await sleep(2500);
  await toBubble(); check(!(await inBubble(`Edit: ${secondWords}`)), 'deleted in the page, it is gone in the bubble too'); await kept('after all three'); await sendBubble(9000);
  await sleep(8000); await arrived(); await account();
});

// ===== 4. the same unchanged draft from both sides arrives once
const both = async (words, mark, first) => {
  await clean(); await toPage(); await writePage(words); await agree('the draft', words, 0, { picture: false }); put(mark); await cut();
  const fromBubble = async () => { await toBubble(); const at = await bubbleLine(); await shot(`${now.split(' ')[0]}-bubble`); if (at.text !== words) { say('the bubble no longer holds the draft:', JSON.stringify(at)); return 0; } await closeKeyboard(); await sendBubble(5000); return 1; };
  const fromPage = async () => { await toPage(); await sleep(3000); const at = await pageLine(); await shot(`${now.split(' ')[0]}-page`); if (at.text !== words) { say('the page no longer holds the draft:', JSON.stringify(at)); return 0; } await give(); return 1; };
  const sends = first === 'bubble' ? await fromBubble() + await fromPage() : await fromPage() + await fromBubble(); say(`it could be sent ${sends} times`);
  await back(25_000); await until(async () => (await tasksWith(mark)).length > 0, 90_000); await sleep(15_000); const there = await tasksWith(mark), count = there.length; say('on the PC:', JSON.stringify(there.map((task) => `${task.title} for ${task.assigneeKind}, ${task.status}, client ${task.clientId ?? '?'}`))); check(count === 1, `“${words}” arrived once (${count})`); await account();
};
await step('4a one draft sent from the bubble, then from the page, without a connection', () => both('Sweep the back yard', 'back yard', 'bubble'));
await step('4b one draft sent from the page, then from the bubble, without a connection', () => both('Oil the garden hinges', 'garden hinges', 'page'));

/** An agreed draft, sent in the bubble with the picture it takes along, while the PC is away: it is one task everywhere, at all times. */
const withPicture = async (words, mark, over) => {
  const id = now.split(' ')[0];
  await clean(); await toPage(); await writePage(words); await agree('the draft', words, 0, { picture: false }); put(mark); await cut();
  if (over) { await page.eval('void document.activeElement?.blur?.()'); if (!(await openPanel())) throw new Error('no panel over the page'); await sleep(1500); } else await toBubble(); // the page stays open behind the other app
  const at = await bubbleLine(); check(at.text === words, `the bubble holds the draft before Send (${JSON.stringify(at)})`); await shot(`${id}-before-send`);
  if (!over) await closeKeyboard();
  if (!(await sendBubble(6000))) throw new Error('no Send in the bubble'); await shot(`${id}-after-send`);
  const one = async (when) => {
    const kept = await disk(), own = kept.entries.filter((entry) => entry.text.includes(mark)); say(`${when}: the bubble keeps`, JSON.stringify(kept));
    check(own.length === 1 && own[0].pictures === 1, `${when}: the bubble keeps one entry with one picture (${own.length}, ${own[0]?.pictures ?? 0})`); check(own[0]?.line, `${when}: the entry says which agreed line it was`);
    check(!kept.draft.includes(mark), `${when}: the bubble's draft no longer holds the words`);
    if (!over || when !== 'sent') await toPage();
    const left = await until(async () => !(await pageLine()).text?.includes(mark), 20_000), field = await pageLine(); check(left && !field.files, `${when}: the words have left the page's field (${JSON.stringify(field)})`);
    await until(async () => (await entries()).length === 1, 15_000); await sleep(2000); const list = await entries(); await shot(`${id}-${when.replace(/[^a-z]+/g, '-')}-page`);
    check(list.length === 1 && has(list[0], mark), `${when}: the page lists exactly one unsent task (${JSON.stringify(list)})`); check(list[0]?.files === 1, `${when}: it stands there with its picture`);
  };
  await one('sent'); await reopen(); await one('ended and opened again');
  const field = await pageLine(); if (field.text) { say('the page still holds words, so a person can send them once more:', JSON.stringify(field)); await give(); }
  await toBubble(); await shot(`${id}-bubble`); say('the bubble shows:', wordsOf(await ours()));
  await back(25_000); await until(async () => (await tasksWith(mark)).length > 0, 90_000); await sleep(15_000);
  const there = await tasksWith(mark), files = there.map((task) => filesOf(task).map((file) => file.mime)); say('on the PC:', JSON.stringify(there.map((task, n) => `${task.title} [${files[n].join(', ')}] for ${task.assigneeKind}, ${task.status}`)));
  check(there.length === 1, `“${words}” is on the PC exactly once (${there.length})`); check(files.length === 1 && files[0].length === 1 && /^image\//.test(files[0][0]), `its picture is attached (${JSON.stringify(files)})`);
  await account();
};
await step('4c an agreed draft sent in the bubble with its screenshot, the page open behind it, without the PC', () => withPicture('Buy a carton of oat milk', 'oat milk', false));
await step('4d the same with the bubble’s panel over the open Tasks page', () => withPicture('Get a tin of olive oil', 'olive oil', true));

// ===== what a person sees with the bubble's panel over the page
await step('6 the panel over the Tasks page', async () => {
  await clean(); await toPage(); await writePage('Tidy the tool box today at 18:00'); await sleep(4000); await page.eval('void document.activeElement?.blur?.()'); const dot = await until(bubble, 5000); say('the bubble stands over Autark’s own page:', !!dot);
  if (dot) { await openPanel(); await sleep(2000); say('the panel shows:', JSON.stringify(await bubbleLine())); } await shot('6-panel-over-page');
});

// ===== 5. the sum
await step('5 every word and every recording put in is accounted for', async () => { if (total.put) check(total.right === total.put, `${total.right} of ${total.put} ended as they should (a task once, or deleted for good)`); });
const crashes = await sh('logcat -d -b crash'); writeFileSync(path.join(out, 'crashes.txt'), crashes);
say('crashes of any program:', crashes.split('\n').filter((line) => /FATAL|Process: |PID: |Exception|Error:/.test(line)).slice(0, 10).map((line) => line.slice(0, 200)).join(' // ') || 'none');
await step('7 the app never crashed', async () => check(!/Process: com\.teydra/.test(crashes), 'no crash of the app in the phone’s record'));
for (const name of new Set(results.map((one) => one.step))) { const own = results.filter((one) => one.step === name), bad = own.filter((one) => !one.ok); say(bad.length ? 'FAILED' : 'PASSED', name, `(${own.length - bad.length} of ${own.length} checks)`); }
const failed = results.filter((one) => !one.ok).length;
say(failed ? `RESULT ${failed} checks failed` : 'RESULT all passed');
writeFileSync(path.join(out, 'proof.txt'), `${lines.join('\n')}\n`);
hand?.kill();
process.exit(failed ? 1 : 0);
