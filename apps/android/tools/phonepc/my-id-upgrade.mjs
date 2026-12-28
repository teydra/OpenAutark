// A real Android update: pair on the old APK, then replace it without clearing data.
// Run on a fresh API 36 CI emulator with two local-relay sitePhonepc builds; see my-id-upgrade.md.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { arg, Pc, proof, until } from './company.mjs';
import { Glass } from './emulator-glass.mjs';
import { adb, APP, shell } from './emulator-page.mjs';
import { EmulatorPhone } from './emulator-phone.mjs';
import { desktop, furnished, hush, LOCAL, ownServer, personOn, PORT, yes } from './my-id-rig.mjs';
import { sleep } from './stand-in.mjs';

const [appRoot, out, before, apk] = ['runtime', 'out', 'before-apk', 'apk'].map((name) => arg(name) && path.resolve(arg(name)));
if (!appRoot || !out || !before || !apk || before === apk || !process.argv.includes('--disposable-emulator')) {
  console.error('usage: node my-id-upgrade.mjs --disposable-emulator --runtime <folder> --out <empty folder> --before-apk <old apk> --apk <new apk>');
  process.exit(2);
}
const { log, fact, step, cleanup, run } = proof(out);
const ACTIVITY = `${APP}/com.teydralab.autark.android.MainActivity`;
const DATA = `/data/data/${APP}`, CHAT = 'The chat before the update', COMPANY = 'Upgrade test company';
const WAIT = 90_000;
const xmlChars = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decode = (text) => text.replace(/&(amp|lt|gt|quot|apos|#\d+|#x[0-9a-f]+);/g, (_, key) =>
  key.startsWith('#') ? String.fromCodePoint(key[1] === 'x' ? parseInt(key.slice(2), 16) : Number(key.slice(1))) : xmlChars[key]);

/** Read only the identity and origin used by the app. Never print the private fields in these prefs. */
async function paired() {
  let prefs, rows;
  try {
    prefs = await shell(`cat ${DATA}/shared_prefs/companies.xml`);
    rows = JSON.parse(decode(/<string name="list">([^<]+)<\/string>/.exec(prefs)[1]));
  } catch { throw new Error('Android has no readable saved company list'); }
  assert.equal(rows.length, 1, 'Android must keep exactly one paired company');
  const [{ id, deviceId, port, relay }] = rows;
  assert.ok(id && deviceId && Number.isInteger(port), 'the saved pairing lacks an identity or origin');
  assert.ok(decode(/<string name="current">([^<]+)<\/string>/.exec(prefs)?.[1] ?? '') === id, 'another company is current');
  assert.ok(relay === LOCAL, 'the saved pairing does not point to the local relay');
  return { id, deviceId, port };
}

async function version() {
  const code = /\bversionCode=(\d+)/.exec(await shell(`dumpsys package ${APP}`))?.[1];
  assert.ok(code, 'Android does not report the installed version code');
  return Number(code);
}

async function main() {
  const targets = (await adb('devices')).split('\n').slice(1).map((line) => line.trim()).filter(Boolean);
  assert.ok(targets.length === 1 && /^emulator-\d+\s+device$/.test(targets[0]), 'use exactly one running CI emulator, no other Android targets');
  assert.ok(await shell('getprop ro.kernel.qemu') === '1', 'not an emulator');
  assert.ok(!(await shell(`pm list packages ${APP}`)).split('\n').includes(`package:${APP}`), 'the disposable emulator must not already have Autark');
  await ownServer(before);
  await ownServer(apk);
  assert.ok((await desktop('src/shared/model/relay.ts')).DEFAULT_RELAY === LOCAL, 'build the PC runtime with the local relay as in phone-pc.yml');
  const { LIMITS } = await desktop('test/unit/person/joining-homes.ts');
  const { meetingServer } = await desktop('test/unit/person/meeting-server.ts');
  const { isPersonNumber } = await desktop('src/shared/person/index.ts');
  const ends = [], t = { after: (end) => ends.push(end) };
  cleanup.push(async () => { for (const end of ends) await Promise.resolve().then(end).catch(() => undefined); });
  const server = await meetingServer(t, { port: PORT, limits: LIMITS });
  cleanup.push(() => hush(out, [...server.records.keys()]));
  const personNumbers = () => [...server.records.keys()].filter(isPersonNumber);
  const place = mkdtempSync(path.join(tmpdir(), 'my-id-upgrade-'));
  cleanup.push(() => rmSync(place, { recursive: true, force: true }));
  const data = path.join(place, 'pc'), companies = path.join(place, 'companies');
  const pc = new Pc({ appRoot, out, relayUrl: LOCAL, data, many: { first: data, companies, myId: true } });
  cleanup.push(() => pc.stop(true));
  personOn(companies, '0b0b0b0b-2222-4222-8222-0b0b0b0b0b0b')(pc);
  await pc.start();
  const kept = await furnished(pc, COMPANY, CHAT);
  const get = () => pc.window('myId.get');
  const phone = new EmulatorPhone({ apk, out, log, fact, until, relayPort: PORT });
  // Keep the summary, not logcat/screenshots of the pairing and My ID confirmation.
  cleanup.push(() => phone.cable.close());
  cleanup.push(() => phone.page?.close());
  const page = (expr) => phone.page.eval(expr);
  const cold = async () => {
    phone.page?.close(); phone.page = undefined;
    await shell(`am force-stop ${APP}`);
    await phone.open();
  };
  const withoutNumber = async () => {
    assert.ok(!await page("Boolean(document.querySelector('.my-id-show, .my-id-number'))"), 'the page showed a My ID without a choice');
    assert.ok(await shell(`for f in list list.new made; do [ ! -e ${DATA}/no_backup/my-id/$f ] || exit 1; done; echo none`).catch(() => '') === 'none',
      'Android wrote a My ID record without a choice');
    assert.equal(personNumbers().length, 0, 'someone reserved a My ID before the explicit setup');
  };
  const atChat = async (original, watchMs = 0) => {
    let bad = false, stableAt;
    await yes(async () => {
      const shown = await page(`({ home: location.search === '?home' || [...document.querySelectorAll('[data-phone-home], .first-run-view')].some((el) => el.getClientRects().length > 0),
        port: Number(location.port), chat: document.body?.innerText.includes(${JSON.stringify(CHAT)}) })`);
      bad ||= shown.home;
      if (shown.port === original.port && shown.chat) stableAt ??= Date.now(); else stableAt = undefined;
      return bad || (stableAt !== undefined && Date.now() - stableAt >= watchMs);
    }, 'the original company origin and chat', WAIT);
    assert.ok(!bad, 'first start appeared instead of the paired company');
  };
  const samePairing = async (original) => {
    const now = await paired();
    assert.ok(now.id === original.id && now.deviceId === original.deviceId && now.port === original.port, 'the original company, device or origin changed');
    await yes(async () => (await pc.devices()).some((row) => row.id === original.deviceId && row.kind === 'phone' && row.status === 'online'),
      'the same phone online on the original PC', WAIT);
    const phones = (await pc.devices()).filter((row) => row.kind === 'phone');
    assert.ok(phones.length === 1 && phones[0].id === original.deviceId, 'the company has a duplicate or replacement phone');
    assert.ok(await kept(), 'the original chat ID no longer exists on the PC');
  };

  let original, oldVersion;
  await step('Pair the last My-ID-off build with a disposable company', async () => {
    await phone.install(before);
    oldVersion = await version();
    await phone.pair(pc, 'the paired company page can be read');
    assert.ok(phone.withPage, 'WebView too old: cannot prove the company and first-start UI');
    original = await paired();
    await cold();
    await atChat(original);
    await samePairing(original);
    await withoutNumber();
    fact('the old build opens the existing pairing and chat, with no My ID');
  }, true);

  await step('Replace the APK in place, keeping Android data', async () => {
    await phone.install(apk); // adb install -r, no uninstall, no clear, no second company pairing
    assert.ok(await version() > oldVersion, 'the candidate needs a strictly higher versionCode');
  }, true);

  for (const count of [1, 2]) {
    await step(`Cold launch ${count} after the update`, async () => {
      await cold();
      await atChat(original, 12_000); // watch also for deferred startup
      await samePairing(original);
      await withoutNumber();
      fact(`launch ${count}: the original company, origin, phone and chat; no first-start UI seen and no My ID created`);
    }, true);
  }

  await step('Explicitly link this phone to its PC’s My ID', async () => {
    await pc.window('myId.first', {});
    let number;
    await yes(async () => {
      const state = await get();
      number = state.number;
      return state.is === 'in' && isPersonNumber(number ?? '') && server.records.has(number);
    }, 'the PC to have a My ID on the local relay', WAIT);
    const glass = new Glass(phone, ACTIVITY);
    await glass.ready();
    await glass.measure();
    await glass.tap('button.profile-button');
    await glass.tap('.my-id-choices button', 'No, connect it to my other device');
    const pad = await until(() => glass.keys(), (keys) => Boolean(keys?.['1']), 'the native number pad', 20_000);
    for (const digit of number) { await glass.touch(pad[digit]); await sleep(250); }
    // The native pad can require Connect after the last digit.
    await sleep(1_000);
    const action = (await glass.keys())?.action;
    if (action) await glass.touch(action);
    let digits;
    await yes(async () => {
      digits = (await page("document.querySelector('.my-id-digits')?.getAttribute('aria-label') ?? ''")).replace(/\D/g, '');
      return /^\d{2}$/.test(digits) && Boolean((await get()).asking);
    }, 'the phone to show two digits and its PC to see the request', WAIT);
    assert.ok((await pc.window('myId.enter', { digits })).ok, 'the PC did not accept the phone’s confirmation');
    await yes(async () => {
      const rows = (await get()).devices;
      return rows.length === 2 && rows.filter((row) => row.kind === 'phone').length === 1;
    }, 'exactly the PC and the phone to be in the My ID', WAIT);
    await cold();
    await atChat(original);
    await samePairing(original);
    await glass.measure();
    await glass.tap('button.profile-button');
    await yes(async () => (await page("document.querySelector('.my-id-number')?.innerText ?? ''")).replace(/\D/g, '') === number,
      'the phone to show the same My ID after reopening', WAIT);
    assert.equal(personNumbers().length, 1, 'linking must not create another My ID');
    const rows = (await get()).devices;
    assert.ok(rows.length === 2 && rows.filter((row) => row.kind === 'phone').length === 1, 'My ID has a duplicate device after reopening');
    fact('the explicit link survives a restart and does not add a company, a second phone or a second My ID');
  }, true);
}
await run(main, 25);
