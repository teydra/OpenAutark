// Plugins on the phone, in the real app on an emulator: installed from the store by touch, their dashboards in the phone's own bar, and
// an order from the PC that waits while the phone has no connection. The PC is a throwaway company beside the emulator, the store a
// small server on this machine (test/ui/lib/plugin-shop.mjs); no key, no account and nothing of the internet takes part.
// Each step is held against something else than the tap: the PC's disk, the PC's answers, or what the page draws.
// node plugins.mjs --runtime <autark-runtime> --relay <services/remote-relay> --out <folder> --apk <phonepc.apk>
// Owns: what must hold. Never: how the phone is used (emulator-phone.mjs), the company (company.mjs).

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { barDashboards } from '../../../desktop/src/shared/model/plugins.ts';
import { pluginShop } from '../../../desktop/test/ui/lib/plugin-shop.mjs';
import { arg, meetingServer, Pc, proof, until } from './company.mjs';
import { APP, shell } from './emulator-page.mjs';
import { EmulatorPhone } from './emulator-phone.mjs';
import { clip, sleep, standIn, useStandIn } from './stand-in.mjs';
import { inFrame, measured, tooSmall } from './plugins-look.mjs';

const appRoot = path.resolve(arg('runtime')), relayDir = path.resolve(arg('relay')), out = path.resolve(arg('out')), apk = path.resolve(arg('apk'));
const { log, fact, step, cleanup, run } = proof(out);

const dashboard = (title, about, more = {}) => ({ title, about, files: {
  'plugin.json': JSON.stringify({ title, about, ...more }, null, 2),
  'index.html': `<!doctype html><meta name="viewport" content="width=device-width"><title>${title}</title><h1>${title}</h1><p>${about}</p>`,
  'README.md': `# ${title}\n\n${about}\n`,
} });
const SHOP = {
  'mila.garden': dashboard('Garden', 'What to water today'),
  'mila.steps': dashboard('Steps', 'How far you walked', { devices: 'phone' }),
  'mila.desk': dashboard('Desk', 'What lies on the desk', { devices: 'pc' }),
  'mila.recipes': dashboard('Recipes', 'What to cook tonight'),
};
const WIDTHS = [{ dp: 411 }, { dp: 360, density: 480 }]; // pixel_6 is 1080 px wide at 420; 480 gives it the width of an S9

async function main() {
  const shop = await pluginShop(SHOP); cleanup.push(() => shop.close());
  process.env.WORKFORCE_TEST_PLUGIN_STORE = shop.base; process.env.WORKFORCE_TEST_DATA = '1'; // the first counts only with the second
  const relay = await meetingServer(relayDir); cleanup.push(() => relay.child.kill());
  const model = await standIn({ plan: () => [], log });
  const pc = new Pc({ relayUrl: `ws://127.0.0.1:${relay.port}`, appRoot, out }); cleanup.push(() => pc.stop(true));
  await pc.start();
  await useStandIn(pc.call, `http://127.0.0.1:${model.port}/v1`);
  await until(() => pc.call('remote.state'), (state) => Boolean(state?.self?.myId && state.self.companyId), 'the PC to have its company');
  await pc.call('devices.rename', { id: (await pc.devices()).find((device) => device.self).id, name: 'Office PC' });
  await pc.call('settings.update', { onboarding: { step: 'done' } });

  const phone = new EmulatorPhone({ apk, out, log, fact, until, relayPort: relay.port }); cleanup.push(() => phone.close());
  await phone.install(apk, model.port);
  await phone.pair(pc, 'plugins are used on Autark’s page');
  if (!phone.withPage) throw new Error('this emulator’s WebView is too old for Autark’s page');

  // ---- what is so, by the PC ----
  const devices = async () => (await pc.call('plugins.devices')).devices;
  const row = await until(async () => (await devices()).find((device) => device.kind === 'phone'), (device) => Boolean(device?.key && device.id), 'the phone among the devices of the PC');
  fact(`the PC knows the phone as "${row.name}" (${row.kind}), key and id are there; it says of itself: ${(await devices()).find((device) => device.self)?.name}`);
  const plugins = path.join((await pc.call('system.root')).path, 'plugins');
  const lies = (id) => existsSync(path.join(plugins, id, 'plugin.json'));
  const bar = async (device, kind) => barDashboards(await listed(), (await pc.call('settings.get')).plugins, device, kind).map((one) => one.id);
  const listed = async () => { const list = await pc.call('plugins.list'); return Array.isArray(list) ? list : list.plugins; };
  const pcBar = () => bar('self', 'pc'), phoneBar = () => bar(row.id, 'phone');
  const same = (want) => (got) => Array.isArray(got) && [...got].sort().join() === [...want].sort().join();

  // ---- what is so, on the phone's page ----
  const shownBar = () => phone.page.eval(`[...document.querySelectorAll('.tab-dashboards [data-dashboard]')].filter((el) => el.getClientRects().length).map((el) => el.dataset.dashboard)`);
  const icon = (id) => phone.touch(() => phone.page.spot(`.tab-dashboards [data-dashboard="${id}"]`), `the icon of ${id} in the bar`);
  const says = (text, ms = 30_000) => until(() => phone.page.text(), (all) => all?.includes?.(text), `"${text}" on the page`, ms);
  const settled = () => until(() => phone.page.text(), (text) => typeof text === 'string' && text.trim().length > 20, 'Autark’s page to show something', 90_000);
  const store = async () => { await phone.page.go('#/settings/plugins'); await until(() => phone.page.eval(`Boolean(document.querySelector('#settings-plugin-search input'))`), (there) => there === true, 'the store on the Plugins page', 60_000); };
  /** The question before an install, opened by its button in the store; `way` chosen, its yes tapped. */
  const ask = async (title) => {
    await phone.tap('button', `Install ${title}`, 60_000);
    await says(`Install ${title} by mila?`);
    await until(() => phone.page.eval(`Boolean(document.querySelector('.install-on[role="radiogroup"]'))`), (there) => there === true, 'the choice of devices in the question', 30_000);
    await sleep(800);
  };
  const tick = async (kind, name) => {
    const is = () => phone.page.eval(`[...document.querySelectorAll('input[type="${kind}"]')].find((el) => el.getAttribute('aria-label') === ${JSON.stringify(name)})?.checked ?? null`);
    if (await is() !== true) await phone.touch(() => phone.page.eval(label(kind, name)), `${kind} "${name}"`);
    await until(is, (on) => on === true, `"${name}" to be chosen`, 10_000);
  };
  const yes = async (title) => {
    const trust = await phone.page.eval(`[...document.querySelectorAll('input[type="checkbox"]')].map((el) => el.getAttribute('aria-label') || el.closest('label')?.innerText.trim()).find((name) => name?.startsWith('I trust')) ?? null`);
    if (trust) { fact(`it asks for "${trust}"`); await phone.touch(() => phone.page.eval(label('checkbox', trust)), `"${trust}"`); }
    await phone.tap('button', 'Install');
    await until(() => phone.page.text(), (all) => typeof all === 'string' && !all.includes(`Install ${title} by mila?`), 'the question to close after the yes', 60_000);
  };
  const byTouch = async (id, title, way) => {
    await store(); await ask(title); await tick('radio', way); await yes(title);
    await until(() => lies(id), (there) => there === true, `the folder ${id} on the PC's disk`, 60_000);
  };

  /** A step whose failure leaves a picture, the page's words and Android's log. */
  const act = (title, work, must) => step(title, async () => { try { await work(); } catch (error) { await phone.failed(title).catch(() => undefined); throw error; } }, must);
  /** The app ended and opened again, so that its page is loaded anew. */
  const anew = async () => { phone.page?.close(); phone.page = undefined; await shell(`am force-stop ${APP}`); await sleep(1500); await phone.open(); await settled(); await sleep(1500); };

  await act('the app shows the company', async () => {
    await anew(); await sleep(3000);
    await phone.picture('start');
  }, true);

  await act('installed on the phone by touch', async () => {
    if (lies('garden')) throw new Error('the plugin lies on the PC before anybody installed it');
    await phone.page.go('#/settings');
    await phone.tap('button', 'Plugins', 60_000);
    await until(() => phone.page.eval('location.hash'), (hash) => hash === '#/settings/plugins', 'the Plugins page after the tap', 20_000);
    await until(() => phone.page.eval(`[...document.querySelectorAll('button')].some((el) => el.getAttribute('aria-label') === 'Install Garden')`), (there) => there === true, 'Garden in the store', 60_000);
    await phone.picture('store');
    await ask('Garden');
    await phone.picture('question');
    const ways = await phone.page.eval(`[...document.querySelectorAll('.install-on input[type="radio"]')].map((el) => el.getAttribute('aria-label') + (el.checked ? ' (chosen)' : ''))`);
    fact(`the question offers: ${ways.join(', ')}`);
    for (const way of ['This device', 'Chosen devices', 'All my devices']) if (!ways.some((one) => one.startsWith(way))) throw new Error(`the question does not offer "${way}"`);
    await tick('radio', 'Chosen devices');
    const names = await phone.page.eval(`[...document.querySelectorAll('.install-devices input[type="checkbox"]')].map((el) => el.getAttribute('aria-label'))`);
    if (names.length !== 2 || !names.includes('Office PC')) throw new Error(`the devices to choose from: ${names.join(', ')}`);
    for (const name of names) await tick('checkbox', name);
    await phone.picture('question-devices');
    fact(`each device says what the yes comes to: ${clip((await phone.page.eval(`document.querySelector('.install-devices').innerText`)).replace(/\s+/g, ' '), 300)}`);
    if (lies('garden')) throw new Error('the plugin was installed before the yes');
    await yes('Garden');
    await until(() => lies('garden'), (there) => there === true, 'the folder garden on the PC’s disk', 60_000);
    const holds = readFileSync(path.join(plugins, 'garden', 'index.html'), 'utf8');
    if (holds !== SHOP['mila.garden'].files['index.html']) throw new Error('its page on the PC’s disk is not the one of the store');
    await sleep(1500); await phone.picture('installed');
    fact('after the yes on the phone the folder plugins/garden lies on the PC’s disk, its page as the store has it');
  }, true);

  await act('its dashboard opens in the phone app', async () => {
    await until(shownBar, (ids) => ids?.includes?.('garden'), 'Garden in the phone’s bar', 30_000);
    await icon('garden');
    await until(() => phone.page.eval('location.hash'), (hash) => hash === '#/dashboard/garden', 'the dashboard after the tap on its icon', 20_000);
    const text = await until(() => inFrame(phone.page), (said) => typeof said === 'string' && said.includes('What to water today'), 'the dashboard’s own text', 60_000);
    const fault = await phone.page.eval(`document.querySelector('.plugin-problem')?.innerText ?? null`);
    if (fault) throw new Error(`the page says: ${fault}`);
    await phone.picture('dashboard');
    fact(`the dashboard on the phone shows its own text: ${clip(text.replace(/\s+/g, ' '), 200)}`);
  });

  await act('one for phones, one for PCs', async () => {
    await byTouch('steps', 'Steps', 'All my devices');
    await byTouch('desk', 'Desk', 'All my devices');
    await until(phoneBar, same(['garden', 'steps']), 'Garden and Steps for the phone, by the PC’s answers', 30_000);
    await until(pcBar, same(['garden', 'desk']), 'Garden and Desk for the PC, by its answers', 30_000);
    const seen = await until(shownBar, same(['garden', 'steps']), 'Garden and Steps in the bar the phone draws', 30_000);
    await phone.picture('bar');
    fact(`both folders lie on the PC. In the phone's bar: ${seen.join(', ')}; in the PC's: ${(await pcBar()).join(', ')}`);
  });

  await act('taken out of the phone’s bar', async () => {
    await store();
    await phone.tap('switch', 'Garden in the bar');
    await until(phoneBar, same(['steps']), 'the PC to hold it out of the phone’s bar', 20_000);
    await until(shownBar, same(['steps']), 'Garden gone from the bar the phone draws', 20_000);
    if (!(await pcBar()).includes('garden')) throw new Error('it is gone from the PC’s bar too');
    if (!lies('garden')) throw new Error('its folder is gone from the PC');
    await phone.picture('taken-out');
    await anew();
    await until(shownBar, same(['steps']), 'the same after the app was opened anew', 60_000);
    fact(`Garden switched off on the phone: its bar has ${(await shownBar()).join(', ')}, also when the app is opened anew; the PC's still has ${(await pcBar()).join(', ')}`);
  });

  await act('ordered on the PC while the phone has no connection', async () => {
    await store();
    phone.cable.cut(true); await shell('svc wifi disable; svc data disable');
    try {
      await until(async () => (await devices()).find((device) => device.key === row.key)?.online, (online) => online === false, 'the PC to see the phone offline', 120_000);
      const look = await pc.call('plugins.install', { id: 'mila.recipes' });
      if (look.step !== 'look') throw new Error(`the PC answers "${look.step}" before the yes`);
      const done = await pc.call('plugins.install', { id: 'mila.recipes', shown: look.shown, ...(look.ask && { agreed: true }), on: 'mine' });
      await until(() => lies('recipes'), (there) => there === true, 'the folder recipes on the PC’s disk', 60_000);
      await sleep(8000);
      const meanwhile = await shownBar();
      if (meanwhile.includes('recipes')) throw new Error('the phone shows it without a connection: the cut did not hold');
      await phone.picture('no-connection');
      fact(`the phone offline, Recipes ordered on the PC for all devices ("${done.step}"): the phone's bar has ${meanwhile.join(', ') || 'nothing to show'}`);
    } finally { phone.cable.cut(false); await shell('svc wifi enable; svc data enable'); }
    const began = Date.now();
    const again = () => shownBar().catch(async (error) => { await phone.attach(); throw error; }); // the app may load its page anew
    const seen = await until(again, same(['steps', 'recipes']), 'Recipes in the phone’s bar once it is back, with nobody touching the phone', 180_000);
    await phone.picture('back');
    await icon('recipes');
    await until(() => inFrame(phone.page), (said) => typeof said === 'string' && said.includes('What to cook tonight'), 'its text on the phone', 60_000);
    fact(`back online: the phone's bar has ${seen.join(', ')} after ${Math.round((Date.now() - began) / 1000)} s, and Recipes opens`);
  });

  // ---- how it looks, at both widths and in the dark ----
  const pages = [
    ['settings-plugins', async () => { await store(); await sleep(1500); }],
    ['question', async () => { await store(); await phone.tap('button', 'Garden on other devices', 60_000); await until(() => phone.page.eval(`Boolean(document.querySelector('.install-on'))`), (there) => there === true, 'the choice of devices', 30_000); await tick('radio', 'Chosen devices'); await sleep(800); }],
    ['dashboard', async () => { await phone.page.go('#/dashboard/steps'); await until(() => inFrame(phone.page), (said) => typeof said === 'string' && said.includes('How far you walked'), 'the dashboard’s text', 60_000); await sleep(800); }],
  ];
  const faults = [];
  for (const { dp, density } of WIDTHS) {
    await act(`the pages at ${dp} dp`, async () => {
      if (density) await shell(`wm density ${density}`);
      await anew();
      const wide = await phone.page.eval('innerWidth');
      if (Math.abs(wide - dp) > 2) throw new Error(`the page is ${wide} wide, not ${dp}`);
      const wrong = [];
      for (const [name, open] of pages) {
        try { await open(); } catch (error) { wrong.push(`${name} did not open: ${error.message}`); await phone.picture(`${name}-${dp}-failed`); await anew(); continue; }
        await phone.picture(`${name}-${dp}`);
        const got = await phone.page.eval(measured);
        fact(`${name} at ${dp} dp: ${got.sideways} px wider than the screen, ${got.count} things to tap, the lowest ${got.lowest} px`);
        if (got.sideways > 1) wrong.push(`${name} scrolls sideways by ${got.sideways} px`);
        wrong.push(...got.outside.map((one) => `${name}: outside the screen: ${one}`), ...got.cut.map((one) => `${name}: its words are cut off: ${one}`), ...tooSmall(got).map((one) => `${name}: too low to tap: ${one}`));
        await anew(); // the next page begins without this one's question
      }
      faults.push(...wrong.map((one) => `${dp} dp, ${one}`));
      if (wrong.length) throw new Error(clip(wrong.join(' | '), 3000));
    });
  }
  await act('the dark scheme', async () => {
    await shell('cmd uimode night yes');
    try {
      await anew();
      const ground = await phone.page.eval(`matchMedia('(prefers-color-scheme: dark)').matches + ' ' + getComputedStyle(document.body).backgroundColor`);
      for (const [name, open] of pages) { await open(); await phone.picture(`${name}-dark`); await anew(); }
      fact(`the phone in its dark look: ${ground}`);
      if (!ground.startsWith('true')) throw new Error('the page does not learn of the phone’s dark look');
    } finally { await shell('cmd uimode night no; wm density reset'); }
  });
  fact(phone.page?.errors.length ? `errors on the page: ${clip(phone.page.errors.join(' | '), 900)}` : 'no error on the page since it was last opened');
  if (faults.length) log(faults.join('\n'));
}

/** The label a finger would tap for that radio or tick: the input itself is small. Looked for like Page.spot, which knows no labels. */
function label(kind, name) {
  return `(() => {
    const input = [...document.querySelectorAll('input[type="${kind}"]')].find((el) => (el.getAttribute('aria-label') || el.closest('label')?.innerText.trim()) === ${JSON.stringify(name)} && !el.disabled);
    const el = input?.closest('label') ?? input;
    if (!el) return null;
    const seen = el.getBoundingClientRect();
    if (seen.top < 80 || seen.bottom > innerHeight - 80) el.scrollIntoView({ block: 'center' });
    const box = el.getBoundingClientRect(), x = box.left + box.width / 2, y = box.top + box.height / 2;
    window.aimedAt = el;
    return { x, y, hit: el.contains(document.elementFromPoint(x, y)) };
  })()`;
}

await run(main, 55);
