// 22.12.2026 "Agents may work on this phone" (2.1.101): the page's side of the phone's own switch (src/ui/lib/agents-phone.ts) –
// the app's message, the words, the taps, and the PC's device row, which shows the phone's word instead of a second switch.

import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { agentsHint, letAgentsUseScreen, letAgentsWork, phoneSwitchHint, readPhoneAgents, switchedOnPhone } from '../../../src/ui/lib/agents-phone.ts';
import { adoptPort, onNative, resetNativePort } from '../../../src/ui/pwa/native-port.ts';
import { asksForAgentsHere, SECTIONS } from '../../../src/ui/settings/sections.ts';
import type { Device } from '../../../src/shared/model/devices.ts';

const open: MessagePort[] = [];
afterEach(() => { resetNativePort(); for (const port of open.splice(0)) port.close(); });

const app = (path: string) => readFileSync(new URL(`../../../../android/app/src/main/java/com/teydralab/autark/android/${path}`, import.meta.url), 'utf8');

test('the page takes the app\'s message and nothing malformed', () => {
  assert.deepEqual(readPhoneAgents({ t: 'agentsHere', on: true, screen: 'step' }), { on: true, asks: false, screen: 'step' });
  assert.deepEqual(readPhoneAgents({ t: 'agentsHere', on: false, asks: true, screen: 'off' }), { on: false, asks: true, screen: 'off' });
  assert.equal(readPhoneAgents({ t: 'agentsHere', on: true, asks: true, screen: 'on' })?.asks, false, 'on asks for nothing');
  assert.equal(readPhoneAgents({ t: 'agentsHere', screen: 'on' }), null);
  assert.equal(readPhoneAgents({ t: 'agentsHere', on: true, screen: 'maybe' }), null);
});

test('the names match the app\'s: message, fields and what its screen can be', () => {
  assert.match(app('AgentsHere.java'), /Json\.map\("t", "agentsHere", "on", [^;]*"asks", [^;]*"screen", screen\.name\(\)\.toLowerCase/);
  assert.match(app('AgentsRule.java'), /enum Screen \{ ?ON, OFF, STEP ?\}/);
  assert.match(app('NativePort.java'), /case "agentsHere":\s+if \(in\.has\("on"\)\)/);
  assert.match(app('phoneuse/UseLink.java'), /call\("phoneUse\.agents", Json\.map\("on", word\.on, "news", word\.news\)/);
  // the words an agent is told name the switch as it stands in Settings
  const rows = readFileSync(new URL('../../../src/ui/settings/PhoneAgentsGroup.tsx', import.meta.url), 'utf8');
  const title = 'Agents may work on this phone';
  assert.ok(rows.includes(`'${title}'`));
  assert.equal(app('AgentsRule.java').split(`\\"${title}\\"`).length - 1, 2, 'both refusals name it');
});

test('"Code from agents" is a row beneath the switch, opens the app\'s own page, and an agent told that it is off can name it', () => {
  const rows = readFileSync(new URL('../../../src/ui/settings/PhoneAgentsGroup.tsx', import.meta.url), 'utf8');
  assert.match(rows, /\{state\.on && <>[\s\S]*<AppPage mark="AutarkAgentCode" label="Code from agents" to="agent-code" [\s\S]*<\/>\}/, 'only while agents may work here at all');
  assert.match(app('PhoneWeb.java'), / AutarkAgentCode\/1/);
  assert.match(app('PhoneNavigation.java'), /autark-app:agent-code/);
  const site = (file: string) => readFileSync(new URL(`../../../../android/app/src/site/java/com/teydralab/autark/android/code/${file}`, import.meta.url), 'utf8');
  const off = /String OFF = "([^"]+)"/.exec(site('CodeSwitch.java'))?.[1] ?? '';
  assert.match(off, /Settings, Devices, Code from agents\./);
  assert.ok(off.length <= 300 && !off.startsWith('Phone use is off'), 'the PC passes it on whole (runtime/phone)');
  assert.match(site('CodeSetup.java'), /"Code from agents/);
});

test('Full access has one row, in Meetings, wherever agents may work on this phone, and what an agent says leads there', () => {
  const read = (at: string) => readFileSync(new URL(`../../../src/${at}`, import.meta.url), 'utf8');
  assert.doesNotMatch(read('ui/settings/PhoneAgentsGroup.tsx'), /autark-app:full-access|to="full-access"/);
  const calls = read('ui/settings/PhoneCalls.tsx');
  assert.match(calls, /const agents = usePhoneAgents\(\);/);
  assert.match(calls, /const fullAccess = FULL_APP && \(answers \|\| agents\?\.on\);/, 'not only for calls: a second screen needs it too');
  assert.match(calls, /\{fullAccess && \([\s\S]*autark-app:full-access/);
  for (const at of ['app-maintenance', 'connect-tools', 'second-screen-words']) {
    assert.match(read(`runtime/phone/${at}.ts`), /switches on Full access in the settings of the Autark app on the phone \(Settings, Meetings\)/, at);
  }
});

test('one sentence each: off says that it holds, or that an agent has to ask; on says for what', () => {
  const asks = false;
  assert.match(agentsHint({ on: false, asks: true, screen: 'off' }), /^Off\. An agent that wants to use this phone has to ask you here first/);
  assert.match(agentsHint({ on: false, asks, screen: 'on' }), /^Off\. No agent can see, tap or run anything on this phone/);
  assert.match(agentsHint({ on: false, asks, screen: 'off' }, true), /^Off\. No agent can see or tap anything on this phone\. This company lives here, so its agents still work/, 'its own company runs either way');
  assert.match(agentsHint({ on: true, asks, screen: 'step' }), /^On, one step is left before agents can see the screen.*Autark Control/, 'and names the step');
  assert.match(agentsHint({ on: true, asks, screen: 'off' }), /^On, but not for its screen and apps/, 'never agreed, or an earlier no to the screen alone');
  assert.match(agentsHint({ on: true, asks, screen: 'on' }), /^On, .*Agents can see the screen, tap and type/);
});

test('the taps go to the app as they are; without the app nothing is sent', async () => {
  assert.equal(letAgentsWork(true), false);
  const channel = new MessageChannel();
  open.push(channel.port2);
  const got: unknown[] = [];
  const all = new Promise<void>((resolve) => { channel.port2.onmessage = (event: MessageEvent) => { got.push(JSON.parse(event.data as string)); if (got.length === 2) resolve(); }; });
  adoptPort(channel.port1);
  letAgentsWork(false); letAgentsUseScreen();
  await all;
  assert.deepEqual(got, [{ t: 'agentsHere', on: false }, { t: 'agentsHere', screen: true }]);
});

test('a page that opens Settings later still gets the last state', async () => {
  const channel = new MessageChannel();
  open.push(channel.port2);
  adoptPort(channel.port1);
  const first = new Promise<void>((resolve) => { onNative('agentsHere', () => resolve()); });
  channel.port2.postMessage(JSON.stringify({ t: 'agentsHere', on: false, screen: 'off' }));
  await first;
  let late: Record<string, unknown> | undefined;
  onNative('agentsHere', (msg) => { late = msg; });
  assert.equal(late?.on, false);
});

test('the devices list: a phone with its own switch, and the PC inside one, is changed on the phone; another one here', () => {
  const device = (id: string, kind: Device['kind'], caps: Device['caps'] = {}, commOnly = false) => ({ id, kind, caps, commOnly });
  const phone = device('p1', 'phone'), old = device('p2', 'phone'), inside = device('p3', 'pc', { onPhone: 'p1' }), tower = device('t', 'pc', { switchPhones: ['p1'] });
  const all = [phone, old, inside, tower];
  assert.deepEqual(all.map((one) => switchedOnPhone(one, all)), [true, false, true, false]);
  assert.equal(phoneSwitchHint(phone), 'What agents may do on it is set on the phone');
  assert.equal(phoneSwitchHint({ ...phone, commOnly: true }), 'Agents off – change it on the phone');
  assert.equal(phoneSwitchHint(inside), 'Turned on and off on the phone');
  // an "Agents off" this list still holds for that PC is lifted where it was set
  assert.equal(switchedOnPhone({ ...inside, commOnly: true }, all), false);
});

test('the Settings list has its own entry for it under "This phone", by the words a person looks for', () => {
  for (const text of ['', 'phone use', 'use phone', 'Agents', 'autark control']) assert.equal(asksForAgentsHere(text), true, text);
  for (const text of ['calendar', 'phone audio']) assert.equal(asksForAgentsHere(text), false, text);
  const read = (file: string) => readFileSync(new URL(`../../../src/ui/settings/${file}`, import.meta.url), 'utf8');
  assert.match(read('SettingsNav.tsx'), /usePhoneAgents\(\) !== null && !home/, 'only in an app that has the switch');
  assert.match(read('DevicesGroup.tsx'), /<>\s*\{platform !== 'desktop' && <PhoneAgentsGroup \/>\}/, 'the entry opens the devices page, where its rows stand first');
});

test('Settings search finds it under Devices', () => {
  const words = SECTIONS.find((section) => section.id === 'devices')!.keywords;
  for (const word of ['agents may work on this phone', 'phone use', 'code from agents', 'run agents on this phone', 'use this phone as a pc']) assert.ok(words.includes(word), word);
});
