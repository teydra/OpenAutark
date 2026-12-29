// The phone that holds a company alone, for own.mjs and screen.mjs: "Start without a PC" from the first tap to the Manager's chat, and
// what a person or Android does to it afterwards – a message, ended and opened again, no network, "Delete this company…".
// The app knows the public meeting server alone. Before it is opened for the first time, the emulator is kept from finding that one.
// Owns: those ways, on EmulatorPhone's hands. Never: what must hold after them (the proofs say that); never prints a key or a token.

import { until } from './company.mjs';
import { APP, look, quoted, run as adbRun, shell } from './emulator-page.mjs';
import { EmulatorPhone, FRONT, PRIVATE, TITLE } from './emulator-phone.mjs';
import { NEW_USER, picker, secondUserOwnsCompany, user } from './phone-users.mjs';
import { clip, sleep } from './stand-in.mjs';

export const need = (ok, what) => { if (!ok) throw new Error(what); };
export const seconds = (since) => Math.round((Date.now() - since) / 1000);
/** What the Manager writes into its note about `tag`; the page is searched for it. */
export const wrote = (tag) => `written-by-an-agent-${tag}`;

/** What the app itself says before there is a page, and before it deletes (OwnWords.java, OwnStart.java). */
export const WORDS = { start: 'Start without a PC', size: /text="([^"]*\d+ MB to download now[^"]*)"/, yes: 'Start', only: /text="([^"]*exists only on this phone[^"]*)"/ };
const FIRST = 'Casey West', FOUNDER = 'Test Person', COMPANY = 'Phone Company';
const MEETING = 'telecoding-relay.onrender.com'; // ConnectionAddress.DEFAULT_RELAY

/** The phone has no company of its own and nothing of its Linux, as on the first day. */
const holdsNone = (state) => state.available && state.own === undefined && !state.joined && !state.installed;

export class OnAndroid {
  constructor({ apk, out, log, fact }) { Object.assign(this, { apk, log, fact }); this.phone = new EmulatorPhone({ apk, out, log, fact, until }); this.dir = this.phone.dir; }
  failed(title) { return this.phone.failed(title); }
  readFile(name) { return this.phone.readFile(name); }
  close() { return this.phone.close(); }
  get page() { return this.phone.page; }

  /** The work of one part; where it fails, what the phone shows is kept. Android closes an app that gives no answer for 5 s, and the
   *  emulator's drawing sometimes stands still that long (also calls.mjs). The company's runtime ends with the app, and the next one has
   *  another port and token. Where Android's own log says so, the phone is brought back for the parts after it, and a part that can begin
   *  anew (`again`) runs once more. The summary tells it; twice is a failure. */
  async part(title, work, again = false) {
    const frozen = () => this.phone.frozen().catch(() => undefined);
    for (let run = 1; ; run += 1) {
      const before = await frozen();
      const closed = async () => { const now = await frozen(); return before !== undefined && now && now !== before ? now : undefined; };
      try {
        await work();
        if (await closed()) this.rpc = undefined;
        if (run > 1) this.fact(`${title}: the second run held`);
        return;
      } catch (error) {
        await this.failed(title).catch((gone) => this.log(`nothing kept: ${gone.message}`));
        const line = await closed();
        if (!line) throw error;
        const more = again && run === 1;
        this.fact(`${title}: Android closed the app as not responding (${clip(line, 120)})${more ? `; it runs once more. What failed: ${clip(error.message, 300)}` : ''}`);
        const back = await this.afresh().then(() => true, (gone) => { this.log(`the app did not come back: ${gone.message}`); return false; });
        if (!more || !back) throw error;
      }
    }
  }
  /** After Android ended the app: its page and the old runtime's door are forgotten, and the new runtime is on. */
  async afresh() {
    this.page?.close(); this.phone.page = undefined; this.rpc = undefined;
    await this.running(240_000);
  }

  async begin(part, model) {
    const { phone } = this;
    await part('a phone with no company, and no PC anywhere', async () => {
      await phone.install(this.apk, model.port);
      await phone.browser('everything is tapped on Autark’s page', 'too old for Autark’s page');
      need(phone.withPage, 'this proof needs an Android whose browser can draw the page');
      await this.withoutMeetingServer();
      await phone.launch();
      const state = await phone.state();
      need(holdsNone(state), `the app does not begin empty: ${JSON.stringify(state)}`);
    }, true);
    await part('Start without a PC', () => this.setUp(), true);
    await part('the first questions, on the company’s page', () => this.firstQuestions(model), true);
  }

  /** Every question for the meeting server's address is refused in the emulator, whoever asks: the app, or the Linux inside it. */
  async withoutMeetingServer() {
    await shell('settings put global private_dns_mode off');
    for (const tool of ['iptables', 'ip6tables']) for (const way of ['udp', 'tcp']) await shell(`${tool} -w -I OUTPUT -p ${way} --dport 53 -m string --string ${MEETING.split('.')[0]} --algo bm -j REJECT`);
    await until(() => this.finds('dl-cdn.alpinelinux.org'), (found) => found === true, 'the emulator’s network', 60_000, 2000);
    need(!(await this.finds(MEETING)), 'the emulator still finds the public meeting server');
    this.fact('the emulator has a network, and cannot find the public meeting server');
  }
  async finds(host) { return /^ping \S+?\s?\(/im.test(await look(`ping -c 1 -W 2 ${host} 2>&1`)); }

  /** The founder is deliberately not the first user. After cancellation or deletion, reuse that same user. */
  async newCompany(visit) {
    const { phone } = this;
    await phone.attach();
    const { at, choose, newCompany, accept, create, companyFor } = picker(phone);
    if (visit === 'first') {
      await accept();
      await choose(NEW_USER);
      await create(FIRST);
      await phone.tap('button', 'Add a company');
      await at('who');
      await newCompany();
      await choose(NEW_USER);
      await accept('create');
      await create(FOUNDER, 'company');
    } else if (visit === 'deleted' && await at() === 'who') {
      await choose(user(FOUNDER, 2));
      await at('home');
      await phone.tap('menuitem', 'New company');
    }
    await companyFor(FOUNDER);
    await phone.write('[data-card="phone-company"] input', COMPANY);
    await phone.picture('own-founder');
    await phone.tap('button', 'Continue');
    this.page?.close(); phone.page = undefined;
  }

  async checkFounder(when) {
    const { profile } = await this.call('settings.get');
    need(profile?.name === FOUNDER && profile?.company === COMPANY, `wrong founder or company ${when}`);
    await secondUserOwnsCompany();
    this.fact(`${when}: the company belongs to user 2 and its settings name ${FOUNDER} and ${COMPANY}`);
  }

  async setUp() {
    const { phone } = this;
    const consent = () => until(async () => WORDS.size.exec(await phone.onScreen())?.[1], (text) => typeof text === 'string', 'the question with the size', 20_000, 1000);
    await this.newCompany('first');
    await consent();
    await phone.picture('asks-first');
    await phone.pressText('Cancel');
    await until(async () => { const words = await phone.onScreen(); return words.includes('Continue') && !WORDS.size.test(words); }, (gone) => gone === true, 'Cancel to dismiss the download question', 20_000);
    await phone.attach();
    await picker(phone).companyFor(FOUNDER);
    need(holdsNone(await phone.state()), 'cancelling the download started a company');
    await this.end();
    await phone.launch();
    await this.newCompany('resumed');
    const asked = await consent();
    need(!(await look(`ls ${PRIVATE} 2>/dev/null`)), 'something was put on the phone before the person said yes');
    this.fact(`it asks first: ${clip(asked, 300)}`);
    const before = await phone.received(), began = Date.now(), seen = [];
    await phone.pressText(WORDS.yes);
    let shot = false;
    await this.running(15 * 60_000, async (state) => {
      const now = `${state.state}${state.step ? ` ${state.step}` : ''}`;
      if (seen.at(-1) !== now) { seen.push(now); this.log(`   the phone: ${now}`); }
      if (!shot && state.state === 'setup') { shot = true; await phone.picture('sets-up'); }
    });
    await phone.battery();
    const got = await phone.received();
    this.fact(`from "Start" to running ${seconds(began)} s, ${((got.app - before.app) / 1e6).toFixed(1)} MB received, ${await shell(`du -sm ${PRIVATE} | cut -f1`)} MB on the disk; on the way: ${seen.join(' | ')}`);
    await this.checkFounder('before onboarding');
    await phone.open();
    this.fact(`Android's notice: ${await phone.notice()}`);
    this.fact(`listens on the phone: ${await phone.listens()}`);
    await phone.commandLines(); // throws when a code stands there
  }
  /** The runtime inside the phone runs and the app holds its company (own is that company's id, there once the phone has its place in it); what stops it for good is said at once. */
  async running(ms, each = () => undefined) {
    const state = await until(async () => { const now = await this.phone.state(); await each(now); return now; }, (now) => (now?.state === 'on' && now.own) || now?.state === 'failed', 'the phone’s own company to be open', ms, 1500);
    need(state.state === 'on', `it stopped: ${JSON.stringify(state)}`);
  }

  async firstQuestions(model, { founder = FOUNDER, company = COMPANY } = {}) {
    const { phone, page } = this;
    const card = () => page.eval(`['terms', 'first-run-ai', 'first-run-about'].find((id) => document.querySelector('[data-card="' + id + '"]')) ?? null`);
    const comes = (id, ms = 90_000) => until(card, (now) => now === id, `the card "${id}"`, ms);
    if (await until(card, (now) => typeof now === 'string', 'the first card', 120_000) === 'terms') { await phone.picture('terms'); await phone.tap('button', 'Accept and continue'); }
    await comes('first-run-ai');
    await sleep(1500); await phone.picture('which-ai');
    await phone.touch(() => page.spot('button.tile-local'), 'Local server');
    await phone.tap('combobox', 'Provider');
    await phone.touch(() => page.spot('[role="option"] .select-option-label', 'vLLM'), 'the provider vLLM');
    await phone.write('#add-local-url', `http://127.0.0.1:${model.port}/v1`);
    await phone.picture('own-server');
    await phone.tap('button', 'Add');
    await until(() => page.eval(`document.getElementById('add-local-url') === null`), (gone) => gone === true, 'the server to be added', 60_000);
    await phone.tap('button', 'Continue', 120_000);
    await comes('first-run-about');
    await phone.touch(() => page.spot('label:has(input[name="first-run-mode"][value="trust"])'), 'Trust AI');
    if (await page.eval(`document.querySelector('.first-run-share input').checked`)) await phone.touch(() => page.spot('.first-run-share .first-run-access-title'), 'the tick of the public library');
    // Some builds omit already-known fields. If shown, they must come filled; never repair the founder in the proof.
    const fields = await page.eval(`[...document.querySelectorAll('[data-card="first-run-about"] input[autocomplete="name"], #first-run-company')].map(el => [el.id, el.value])`);
    for (const [id, value] of fields) need(value === (id === 'first-run-company' ? company : founder), 'first run lost the company or founder');
    need(await page.eval(`document.querySelector('input[name="first-run-mode"][value="trust"]').checked && !document.querySelector('.first-run-share input').checked`), 'the choices on the card are not the tapped ones');
    await phone.picture('about-you');
    await phone.tap('button', 'Start');
    const hash = await until(() => page.eval('location.hash'), (now) => /^#\/chat\/[^/?]+/.test(now), 'the Manager’s chat', 90_000);
    this.chat = decodeURIComponent(/^#\/chat\/([^/?]+)/.exec(hash)[1]);
    this.fact('the first questions answered by touch, a model server of one’s own among them; the Manager’s chat is open');
  }

  async call(...asked) { this.rpc ??= await this.phone.rpc(); return this.rpc(...asked); }
  /** Written and sent on the page; while nobody has opened the app, over the runtime's door. */
  async say(text) {
    if (!this.page) return this.call('messages.send', { conversationId: this.chat, body: text });
    await this.page.go(`#/chat/${encodeURIComponent(this.chat)}`);
    await this.phone.write('textarea.composer-input', text);
    await this.phone.tap('button', 'Send');
    await until(() => this.page.eval(`document.querySelector('textarea.composer-input')?.value`), (left) => left === '', 'the message to be sent', 20_000);
  }
  /** The person sees the answer in that chat. */
  async shows(tag) {
    if (!this.page) return;
    await until(() => this.page.text(), (text) => typeof text === 'string' && text.slice(text.lastIndexOf('DONE after')).includes(wrote(tag)), `the answer about ${tag} on the page`, 60_000);
    await sleep(1000); await this.phone.picture(`answer-${tag}`);
  }
  /** Its process ended as Android ends one, and back with nobody opening the app. */
  async endedByAndroid() { const took = await this.phone.endedBehind(); this.rpc = undefined; return took; }
  /** Ended for good, as "Force stop" does it: nothing of it runs any more, and Android lets nothing of it start before it is opened. */
  async end() {
    this.page?.close(); this.phone.page = undefined; this.rpc = undefined;
    await shell(`am force-stop ${APP}`);
    await this.phone.quiet();
  }
  async open() {
    await this.phone.launch();
    await this.running(240_000);
    await this.phone.open();
    await this.checkFounder('after reopening');
  }
  /** The page's own process ends, as when something on the page brings it down; gives when the app had closed that page. Android writes
   *  down first how the process ended, and until then DevTools offers the old page: that took 4 s on a slow emulator (25.12.2026). */
  async endPage() {
    void this.page.ask('Page.crash').catch(() => undefined); // it can give no answer
    await this.page.ended();
    return Date.now();
  }
  /** That in front of the person: when it was, and where the page stands that the app opened after it. */
  async pageStops() {
    const ended = await this.endPage();
    await sleep(1000); await this.phone.picture('page-stopped'); // what the app says about it goes away again
    await this.phone.attach();
    await until(() => this.page.text(), (text) => typeof text === 'string' && text.trim().length > 20, 'a new page after the old one stopped', 90_000);
    await sleep(3000); // the place it is sent to comes after its first words
    return { ended, at: await this.page.eval('location.hash') };
  }
  /** The same twice behind the home screen, as Android ends the page of an app nobody looks at when memory is short: how many seconds
   *  lay between the two, whether the app opened no page after the second, and where the page stands once the person is back. */
  async pageStopsBehind() {
    await shell('input keyevent HOME'); await until(() => look(FRONT), (text) => /launcher/i.test(text), 'the home screen in front', 60_000); // see Person.home
    await sleep(1000);
    const first = await this.endPage();
    await this.phone.attach(); await sleep(5000);
    const second = await this.endPage();
    await sleep(5000); // time enough for a page that must not come
    const rests = !await this.page.there();
    await this.phone.open();
    await until(() => this.page.text(), (text) => typeof text === 'string' && text.trim().length > 20, 'a page once the person is back', 90_000);
    await sleep(3000);
    return { apart: Math.round((second - first) / 1000), rests, at: await this.page.eval('location.hash') };
  }
  async network(on) {
    await shell(`svc wifi ${on ? 'enable' : 'disable'}; svc data ${on ? 'enable' : 'disable'}`);
    await until(() => this.finds('dl-cdn.alpinelinux.org'), (found) => found === on, `the network to be ${on ? 'back' : 'gone'}`, 90_000, 2000);
  }

  /** Every log a key could have come into, as [name, text, whether the app wrote it]. */
  async logs() {
    const read = async (...args) => String(await adbRun(args));
    const files = (await look(`find /data/data/${APP} -type f \\( -name '*.log' -o -name '*.log.*' -o -path '*/logs/*' \\) -not -path '*/autark-proof/*' 2>/dev/null`)).split('\n').filter(Boolean);
    need(files.includes(`${PRIVATE}/logs/runtime.log`), 'the runtime’s log was not found');
    const texts = [['logcat', await read('logcat', '-d'), false], ['the app’s lines in logcat', await read('logcat', '-d', `--uid=${await shell(`stat -c %u /data/data/${APP}`)}`), true], ['the command lines', await look('ps -A -o ARGS'), false]];
    for (const file of files) texts.push([file.replace(`/data/data/${APP}/`, ''), await read('exec-out', `cat ${quoted(file)}`), true]);
    return texts;
  }
  /** The phone's own key and its company's, as the app keeps them, and the code of the runtime's door. The runtime's key lies closed
   *  in the box; nobody but the app can read it, so for that one the logs are searched for its shape. */
  async secrets() {
    need(await look(`ls /data/data/${APP}/no_backup/phonepc-key/box 2>/dev/null`), 'the app’s box with the runtime’s key is not where it should be');
    const kept = [...(await shell(`cat /data/data/${APP}/shared_prefs/companies.xml`)).matchAll(/(seed|companyKey)(?:&quot;|\\?")\s*:\s*(?:&quot;|\\?")([\w+/=-]{20,})/g)];
    for (const name of ['seed', 'companyKey']) need(kept.some((match) => match[1] === name), `the app keeps no ${name} for its company`);
    return [...kept.map((match) => match[2]), JSON.parse(await shell(`cat ${PRIVATE}/home/.autark/runtime.json`)).token];
  }
  async keyFiles() { return look(`find /data/data/${APP} -name runtime.key 2>/dev/null`); }

  /** "Delete this company…" on its row in Settings › Devices, and the person's answer to the app's own question. What that one says. */
  async askedToDelete(answer) {
    const { phone } = this;
    await phone.openSettings();
    await phone.tap('button', `More for ${TITLE}`);
    await phone.tap('menuitem', 'Delete this company…');
    const asked = await until(async () => WORDS.only.exec(await phone.onScreen())?.[1], (text) => typeof text === 'string', 'the question before the company is deleted', 20_000, 1000);
    await phone.picture(`delete-${answer.toLowerCase()}`);
    await phone.pressText(answer);
    return asked;
  }
  /** The company that lives on this phone, by the name the app's own list gives it (not the company's ID). */
  async owns() { return (await this.phone.state()).own; }
  /** The person's yes, and what is left then; the same once more after the app ended and was opened again. */
  async deleted() {
    const { phone } = this;
    const secrets = await this.secrets();
    need((await this.where(secrets)).length, 'the search does not find the company’s keys while they are there');
    await phone.keepLog(); // it goes with the company
    await this.askedToDelete('Delete');
    const began = Date.now();
    phone.page?.close(); phone.page = undefined; this.rpc = undefined;
    await until(() => phone.state(), (state) => state?.state === 'off' && holdsNone(state), 'the phone to be as on the first day', 90_000, 1000);
    await phone.quiet();
    const took = seconds(began);
    for (const again of [false, true]) {
      const when = again ? ' after the app was opened again' : '';
      if (again) { await this.end(); await phone.launch(); }
      await this.newCompany('deleted'); // the way in is there again, and asks as on the first day
      await until(async () => WORDS.size.test(await phone.onScreen()), Boolean, `the question with the size${when}`, 20_000, 1000);
      await phone.picture(again ? 'deleted-opened-again' : 'deleted');
      await shell('input keyevent BACK');
      need(holdsNone(await phone.state()), `the company is back${when}`);
      const files = await look(`find ${PRIVATE} /data/data/${APP}/no_backup/phonepc-key -type f 2>/dev/null | head -5`);
      need(!files, `files of the company are still there${when}: ${files}`);
      const found = await this.where(secrets);
      need(!found.length, `a key of the deleted company is still on the phone${when}, in ${found.join(', ')}`);
    }
    return took;
  }
  /** The app's files outside its Linux that hold one of these: their names, never what it is. */
  async where(secrets) {
    const mark = '== file ';
    const all = String(await adbRun(['exec-out', `find /data/data/${APP} -type f -size -8192k -not -path '${PRIVATE}/*' -not -path '*/code_cache/*' -exec sh -c 'for f; do echo; echo "${mark}$f"; cat "$f"; done' sh {} +`]));
    const files = all.split(`\n${mark}`).slice(1);
    need(files.length, 'no file of the app could be read');
    return files.filter((file) => secrets.some((secret) => file.includes(secret))).map((file) => file.slice(0, file.indexOf('\n')).replace(`/data/data/${APP}/`, ''));
  }
}
