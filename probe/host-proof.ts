// The real host code (AdbPhone + mergedPhones + secondScreens from the branch) against the emulator, as phone.* tools use it.
// node probe/host-proof.ts <apps/desktop> <sdk>. Prints "[PASS] …" / "[FAIL] …"; proof.py takes the lines over.
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const root = path.resolve(process.argv[2]), sdk = Number(process.argv[3]);
const load = (file: string) => import(pathToFileURL(path.join(root, file)).href);
const { AdbPhone } = await load('src/runtime/phone/adb.ts');
const { mergedPhones } = await load('src/runtime/phone/drivers.ts');
const { secondScreens } = await load('src/runtime/phone/second-screen.ts');
const { Supervisor } = await load('src/runtime/system/supervisor.ts');

const adb = (...args: string[]) => execFileSync('adb', args, { encoding: 'utf8', timeout: 60_000, stdio: ['ignore', 'pipe', 'pipe'] });
const sh = (command: string) => { try { return adb('shell', command); } catch (error) { return String((error as { stdout?: string }).stdout ?? ''); } };
const rest = (ms: number) => new Promise((done) => setTimeout(done, ms));
const check = (what: string, ok: boolean, detail: unknown = '') => console.log(`[${ok ? 'PASS' : 'FAIL'}] host: ${what}${detail === '' ? '' : `  (${JSON.stringify(detail).slice(0, 400)})`}`);
const note = (what: string, value: unknown) => console.log(`host ${what}: ${JSON.stringify(value).slice(0, 500)}`);
const refusal = async (step: Promise<unknown>) => step.then((value) => ({ code: 'none', message: JSON.stringify(value ?? null).slice(0, 200) }), (error) => ({ code: String(error.code), message: String(error.message) }));
const timed = async <T>(what: string, step: Promise<T>): Promise<T> => { const at = Date.now(); try { return await step; } finally { console.log(`host ${what}: ${Date.now() - at} ms`); } };
const person = () => { sh('uiautomator dump /data/local/tmp/person.xml'); return sh('cat /data/local/tmp/person.xml'); };
const lockedNow = () => /deviceLocked=1/.test(sh('dumpsys trust'));
const mainState = () => /Display Id=0\s*\n\s*Display State=(\w+)/.exec(sh('dumpsys display'))?.[1] ?? '?';
const front = () => sh('dumpsys window displays').split(/Display: mDisplayId=/).find((part) => part.startsWith('0'))?.match(/mCurrentFocus=.*/)?.[0] ?? '?';

const log = { debug() {}, info: (text: string, data?: unknown) => note(text, data ?? ''), warn: (text: string, data?: unknown) => note(`WARN ${text}`, data ?? ''), error: (text: string, data?: unknown) => note(`ERROR ${text}`, data ?? ''), child() { return this; } };
const bus = { on: () => () => {} };
const command = execFileSync('which', ['adb'], { encoding: 'utf8' }).trim();
const real = new AdbPhone({ supervisor: new Supervisor(), log, finder: { find: async () => ({ command, prefixArgs: [], path: command }) } });
const noApp = { has: () => false, serials: () => [], offModels: () => [], devices: async () => [] };
const screens = secondScreens({ phones: mergedPhones(real, noApp as never), adb: real, jar: path.join(root, 'resources/phone-display/autark-display.jar'), log, bus } as never);
const phone = screens.phone;
const step = { screen: 'agent-1:chat-1', job: 'run-1', agent: 'agent-1', by: 'Builder' };
const AGENT = 'com.autark.probe.agent', PERSON = 'com.autark.probe.person';
const center = (tree: { nodes: Array<{ id?: string; bounds?: number[] }> }, id: string) => {
  const box = tree.nodes.find((node) => node.id?.endsWith(id))?.bounds;
  if (!box) throw new Error(`no element ${id}`);
  return [Math.round((box[0] + box[2]) / 2), Math.round((box[1] + box[3]) / 2)] as const;
};
const picture = async (name: string) => { const shot = await phone.screenshot(undefined, step); writeFileSync(`out-proof/${name}.jpg`, shot.data); return shot; };

try {
  if (sdk < 34) {
    const opened = await timed('open', phone.open(undefined, { package: AGENT }, step)); note('opened', opened); await rest(1500);
    check('Android 13: opens in front of the person and says why', opened.screen === 'main' && /Android 14/.test(opened.why ?? ''), opened);
    check('the app is in front there', front().includes(AGENT), front());
    const tree = await phone.uiTree(undefined, step); check('the steps read the person\'s screen, and no second one is named', tree.text.includes('Count') && !tree.where, tree.where ?? '');
  } else {
    // unlocked: the person's app is in front, its field has the focus (proof.py)
    const opened = await timed('open', phone.open(undefined, { package: AGENT }, step)); await rest(1000);
    check('opens on the second screen', opened.screen === 'second' && opened.opened === AGENT, opened);
    check('the person\'s app stays in front', front().includes(PERSON), front());
    check('the next step goes to the second screen', await phone.onSecond(undefined, step) === true);
    let tree = await timed('ui_tree', phone.uiTree(undefined, step)); await phone.tap(undefined, ...center(tree, 'id/field'), step);
    await timed('type', phone.type(undefined, 'Hallo Grüße 😀', step)); tree = await phone.uiTree(undefined, step);
    await phone.tap(undefined, ...center(tree, 'id/count'), step); await rest(400); tree = await phone.uiTree(undefined, step); note('tree', tree.text);
    check('text and tap arrived there', tree.text.includes('Hallo Grüße 😀') && tree.text.includes('Count 1') && Boolean(tree.where), tree.where);
    const shot = await timed('screenshot', picture('h1-agent')); check('a picture of it, named as the second screen', shot.data.length > 5000 && Boolean(shot.where), { width: shot.width, height: shot.height, bytes: shot.data.length });
    sh('input text host'); await rest(800); const own = person(); check('the person types on, and nothing of the agent\'s is there', own.includes('host') && !own.includes('Hallo'), front());
    const state = await phone.state(undefined, step); check('state names the agent\'s app', state.front?.pkg === AGENT && state.interactive === true && state.locked === false, state);
    const aside = await phone.state(undefined, step, true); check('state aside names the person\'s phone', aside.front?.pkg === PERSON, aside);
    const keep = await refusal(phone.open(undefined, { package: 'com.teydralab.autark.android' }, step)); check('Autark\'s own app is not opened there', !/"screen":\s*"second"/.test(keep.message), keep);
    const tel = await refusal(phone.open(undefined, { url: 'tel:123' }, step)); note('tel', tel); note('front after tel', front());
    sh('input keyevent 3'); await rest(1000); await phone.open(undefined, { package: AGENT }, step);
    const home = await refusal(phone.key(undefined, 'home', step)); check('the home key is not pressed', home.code === 'bad_request', home);

    // locked with a PIN and dark
    sh(`am start -n ${PERSON}/com.autark.probe.Main`); await rest(1000); sh('input keyevent 223'); await rest(4000);
    check('the phone is locked and its display off', lockedNow() && mainState() !== 'ON', { locked: lockedNow(), state: mainState() });
    const dark = await phone.state(undefined, step, true); check('read over ADB the person\'s phone is locked and dark', dark.locked === true && dark.interactive === false, dark);
    tree = await phone.uiTree(undefined, step); await phone.tap(undefined, ...center(tree, 'id/count'), step); await rest(400);
    await phone.tap(undefined, ...center(tree, 'id/field'), step); await phone.type(undefined, ' dunkel', step); tree = await phone.uiTree(undefined, step); note('tree', tree.text);
    check('taps and text go on in the dark', /Count [2-9]/.test(tree.text) && tree.text.includes('dunkel')); await picture('h2-agent-dark');
    screens.stop(); await rest(1500); const again = secondScreens({ phones: mergedPhones(real, noApp as never), adb: real, jar: path.join(root, 'resources/phone-display/autark-display.jar'), log, bus } as never);
    const cold = await timed('open in the dark', again.phone.open(undefined, { package: 'com.autark.probe.fixed' }, step)); await rest(1000);
    check('opens an app from the dark, too', cold.screen === 'second', cold); const at = await again.phone.uiTree(undefined, step); check('and reads it', at.text.includes('Count'), at.count);
    check('all the while locked and dark', lockedNow() && mainState() !== 'ON', { locked: lockedNow(), state: mainState() });
    again.stop(); await rest(1500); check('no display left', !sh('dumpsys display').includes('"Autark"')); check('still locked and dark at the end', lockedNow() && mainState() !== 'ON', { locked: lockedNow(), state: mainState() });
    sh('input keyevent 224'); await rest(1500); const lock = person(); check('who wakes the phone stands before the lock', lockedNow() && !lock.includes(AGENT) && !lock.includes(PERSON), lock.match(/package="[^"]*"/)?.[0]);
  }
} catch (error) { console.log(`[FAIL] host: crashed  (${String((error as Error).stack).slice(0, 900)})`); }
screens.stop();
setTimeout(() => process.exit(0), 1500);
