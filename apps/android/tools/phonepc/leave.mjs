// THROWAWAY (task 8.1.8, PR 1012): the plan login a PC gave the phone goes when the phone leaves that company. The app in a running
// emulator with the real Keystore, two throwaway companies with a real headless PC each, the real meeting server. The login is made
// up, and neither the emulator nor the runner can reach the place it would be shown to.
// 1 a login is kept, encrypted, over the end of the app; 2 Forget deletes that company's and leaves the other's; 3 Forget with the
// app killed in the middle, the next start finishes it; 4 a PC that is only away takes nothing; 5 the company removed the phone.
// Run: node leave.mjs --runtime <folder with app/> --relay <services/remote-relay> --out <empty folder> --apk <apk>

import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { arg, meetingServer, Pc, proof, until } from './company.mjs';
import { APP, look, shell } from './emulator-page.mjs';
import { EmulatorPhone } from './emulator-phone.mjs';
import { clip, sleep } from './stand-in.mjs';

const [appRoot, relayDir, out, apk] = ['runtime', 'relay', 'out', 'apk'].map((name) => path.resolve(arg(name)));
const { log, fact, step, cleanup, run } = proof(out);
const need = (ok, what) => { if (!ok) throw new Error(what); };

const MARK = Buffer.from('made-up signature of a test').toString('base64url');
const RENEW = 'renews-nothing-7f3a19c2';
const part = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
const token = (name) => `${part({ alg: 'none', typ: 'JWT' })}.${part({ sub: `made-up-${name}`, exp: Math.floor(Date.now() / 1000) + 9 * 86_400 })}.${MARK}`;

/** The PC, switched off, has a ChatGPT login from now on. */
function signIn(pc, name) {
  const home = path.join(pc.data, 'made-up-login');
  mkdirSync(home, { recursive: true });
  writeFileSync(path.join(home, 'auth.json'), JSON.stringify({ auth_mode: 'chatgpt', tokens: { access_token: token(name), refresh_token: RENEW, account_id: `made-up-${name}` }, last_refresh: new Date().toISOString() }));
  const file = readdirSync(pc.data, { recursive: true }).map(String).find((one) => path.basename(one) === 'workforce.db');
  need(file, 'the PC has no workforce.db');
  const db = new DatabaseSync(path.join(pc.data, file));
  db.prepare("INSERT INTO accounts (id, provider, label, auth, home, state, enabled, created_at) VALUES (?, 'codex', 'Made-up ChatGPT login', 'cli', ?, 'ok', 1, ?)").run(`acc_madeup${name}`, home, Date.now());
  db.close();
}

const FOLDER = `/data/data/${APP}/no_backup/plan-login`;
const files = async () => (await look(`ls ${FOLDER} 2>/dev/null`)).split('\n').filter(Boolean);
const journal = () => look(`cat /data/data/${APP}/shared_prefs/forget.xml 2>/dev/null | grep -oE 'name="[^"]+"'`).then((text) => text.replaceAll('\n', ' '));
const since = (at) => `${((Date.now() - at) / 1000).toFixed(1)} s`;

async function main() {
  // The PCs find a Codex that never starts: else they fetch the real one, which would show the made-up login to its maker and call it signed out.
  const bin = path.join(out, 'bin');
  mkdirSync(bin, { recursive: true });
  writeFileSync(path.join(bin, 'codex'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  process.env.PATH = `${bin}${path.delimiter}${process.env.PATH}`;
  const relay = await meetingServer(relayDir);
  cleanup.push(() => relay.child.kill());
  const phone = new EmulatorPhone({ apk, out, log, fact, until, relayPort: relay.port });
  cleanup.push(() => phone.close());
  const pcs = {};
  await step('two companies, each with a PC that has a ChatGPT login', async () => {
    for (const name of ['A', 'B']) {
      const pc = pcs[name] = new Pc({ relayUrl: `ws://127.0.0.1:${relay.port}`, appRoot, out: path.join(out, name) });
      cleanup.push(() => pc.stop(true));
      const keyed = () => until(() => pc.call('remote.state'), (state) => Boolean(state?.self?.myId && state.self.companyId), 'the company to have its key and IDs'); // before that nobody can pair
      await pc.start();
      await pc.call('settings.update', { onboarding: { completed: true, step: 'done' } }); // a company gets its key once its first questions are done
      await keyed(); await pc.stop(); signIn(pc, name); await pc.start(); await keyed();
      await sleep(5000);
      const [login] = (await pc.call('accounts.list')).filter((account) => account.provider === 'codex');
      log(`   PC ${name}: the login is there as ${JSON.stringify({ state: login?.state, enabled: login?.enabled, says: login?.checkMessage })}`);
    }
  }, true);

  const known = async (place) => JSON.parse(await phone.tell('login', { place }));
  /** The phone hears a silent second at the plan by itself: afterwards `count` logins lie on its disk. */
  const hears = async (count) => {
    const got = await until(async () => ({ ...JSON.parse(await phone.tell('hear', {}, undefined, 60_000)), files: await files() }), (seen) => seen.files?.length === count && !/no PC|gives no|did not answer/.test(seen.came), `${count} kept login(s) after a dictation`, 180_000, 3000);
    log(`   ${JSON.stringify(got)}`);
    const holds = await known(got.place);
    need(holds.memory.includes(got.place) && holds.reads, `after the dictation: ${JSON.stringify(holds)}`);
    return got;
  };
  /** "Delete from this phone" as a person does it; `before` runs once the question stands there, right before the tap. */
  const forget = async (before = () => undefined) => {
    await phone.page.eval("void (location.href = 'autark-app:forget')");
    await sleep(1500); await phone.picture('forget-asks');
    const at = await until(async () => phone.middles(await phone.onScreen(), 'text="Delete"')[0], (seen) => seen?.x > 0, 'the button "Delete" on the screen', 40_000, 1000);
    before();
    await phone.press(at);
    return Date.now();
  };
  const place = {};

  await step('the app and the two pairings', async () => {
    await phone.install(apk, 18_999);
    await shell('svc power stayon true');
    for (const tables of ['iptables', 'ip6tables']) await shell(`${tables} -I OUTPUT -p tcp --dport 443 -j REJECT`);
    await phone.pair(pcs.A); await phone.open();
    const a = await hears(1); place.A = a.place;
    fact(`paired with A; its login lies on the disk: ${await look(`ls -l ${FOLDER} | tail -n +2 | cut -c1-60`)}…; the plan itself: ${a.came}`);
    await phone.pair(pcs.B); await phone.open();
    const b = await hears(2); place.B = b.place;
    need(place.A !== place.B, 'both companies have one place');
    // The login itself is its token and what renews it. The account's name and folder on the PC are no secret; they are only told apart here.
    const clear = await look(`grep -rlE '${MARK}|${RENEW}' /data/data/${APP} 2>/dev/null | head`);
    const names = await look(`grep -raohE '.{0,60}made-up.{0,24}' /data/data/${APP}/app_webview 2>/dev/null | tr -cd '[:print:]\n' | sort -u | head -6`);
    fact(`paired with B too: ${b.files.length} files; the login's token or renewal in clear anywhere in the app's folder: ${clear || 'nowhere'}`);
    log(`   other words of the made-up account in the page's store: ${names.replaceAll('\n', ' | ') || 'none'}`);
    need(!clear, 'the login lies there in clear');
  }, true);

  await step('kept over the end of the app', async () => {
    await phone.killed(); await phone.open();
    const [a, b] = [await known(place.A), await known(place.B)];
    fact(`the app killed and opened again: A's login ${a.reads ? 'reads' : 'is lost'}, B's ${b.reads ? 'reads' : 'is lost'}; in memory ${b.memory.length}`);
    need(a.reads && b.reads, 'a login was not kept');
  });

  await step('Forget: B on the screen goes, A stays', async () => {
    await hears(2);
    const at = await forget();
    await until(files, (list) => list?.length === 1, 'one login on the disk', 60_000, 300);
    fact(`"Forget" for B: its file was gone ${since(at)} after the tap`);
    await sleep(4000); await phone.picture('forgotten');
    const [a, b] = [await known(place.A), await known(place.B)];
    fact(`then B's login: ${b.reads ? 'STILL READS' : 'not on the disk'}, ${b.memory.includes(place.B) ? 'STILL IN MEMORY' : 'not in memory'}; A's ${a.reads ? 'reads as before' : 'IS LOST'}; journal: ${await journal() || 'empty'}; phones on B's PC: ${(await pcs.B.devices()).filter((one) => one.kind === 'phone').length}`);
    need(!b.reads && !b.memory.includes(place.B) && a.reads, 'not what Forget should leave');
  });

  await step('Forget of A, the app killed in the middle', async () => {
    await phone.open(); await hears(1);
    let at;
    try {
      at = await forget(() => pcs.A.child.kill('SIGSTOP')); // the PC stands still, so the phone waits its 3 s for the answer
      await sleep(700);
      await shell(`kill -9 $(pidof ${APP})`);
    } finally { pcs.A.child.kill('SIGCONT'); }
    const [left, owed] = [await files(), await journal()];
    fact(`killed ${since(at)} after the tap: files ${left.length}, journal: ${owed || 'empty'}`);
    need(left.length === 1 && owed, 'the kill did not come in the middle, so this step shows nothing');
    await sleep(3000);
    fact(`before the next start: files ${(await files()).length}, the app ${await look(`pidof ${APP}`) ? 'runs again' : 'does not run'}`);
    const again = Date.now(); await phone.launch();
    await until(files, (list) => list?.length === 0, 'no login on the disk', 60_000, 300);
    fact(`the next start: the file was gone after ${since(again)}`);
    await sleep(4000); await phone.picture('forgotten-by-the-next-start');
    const a = await known(place.A);
    fact(`then A's login: ${a.reads ? 'STILL READS' : 'not on the disk'}, in memory ${a.memory.length}; journal: ${await journal() || 'empty'}`);
    need(!a.reads && !a.memory.length, 'a login is left');
  });

  await step('a PC that is only away takes nothing', async () => {
    await phone.pair(pcs.B); await phone.open();
    place.B2 = (await hears(1)).place;
    fact(`paired with B again: a login is kept again (${place.B2 === place.B ? 'the same place as before' : 'a new place'})`);
    await pcs.B.stop(true); await sleep(240_000);
    need((await files()).length === 1, 'the login went although the PC was only off');
    await pcs.B.start(); await sleep(60_000);
    const holds = await known(place.B2);
    fact(`B's PC pulled off its plug for 4 min and back for 1: the login ${holds.reads ? 'is still there' : 'IS LOST'}`);
    need(holds.reads, 'the login went although the PC was only off');
    await pcs.B.stop(); await sleep(10_000); // an ordinary quit ends its phones' links by itself, as a removal does
    const quit = await known(place.B2);
    await pcs.B.start(); await sleep(30_000);
    const back = await known(place.B2);
    fact(`B's PC quit in the ordinary way and started again: the login ${quit.reads && back.reads ? 'is still there' : 'IS LOST'}`);
    need(quit.reads && back.reads, 'the login went although the PC only quit');
  });

  await step('the company removes the phone', async () => {
    await hears(1);
    const [me, ...more] = (await pcs.B.devices()).filter((one) => one.kind === 'phone');
    need(me && !more.length, `not one phone on B's PC: ${JSON.stringify([me, ...more].map((one) => one?.status))}`);
    await shell('logcat -c');
    const at = Date.now();
    await pcs.B.call('devices.revoke', { id: me.id });
    const tries = () => look("logcat -d -v epoch -s AutarkRelay | tail -n 40");
    await until(files, (list) => list?.length === 0, 'the login to go', 30_000, 200).catch(async (error) => { log(clip(await tries(), 6000)); throw error; });
    fact(`removed on B's PC: the login was gone ${since(at)} later`);
    await sleep(60_000); await phone.picture('removed');
    need(!(await files()).length, 'the login came back');
    log(clip(await tries(), 6000));
    const holds = await known(place.B2);
    fact(`then: ${holds.reads ? 'STILL READS' : 'not on the disk'}, in memory ${holds.memory.length}`);
    need(!holds.reads && !holds.memory.length, 'a login is left');
  });
  writeFileSync(path.join(out, 'logcat.txt'), await look('logcat -d -v epoch', 60_000));
}

await run(main, 50);
