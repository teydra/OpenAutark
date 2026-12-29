// Website Android: two independently installed runtimes on one phone. Only the model is a stand-in.
// Setup, company selection and chat writes cross the actual WebView / native link; ADB observes the two hosts.
import path from 'node:path';
import { arg, proof, until } from './company.mjs';
import { APP, look } from './emulator-page.mjs';
import { need, OnAndroid, WORDS, wrote } from './own-phone.mjs';
import { NEW_USER, picker, user } from './phone-users.mjs';
import { standIn } from './stand-in.mjs';

const apk = arg('apk'), out = arg('out');
if (!apk || !out) {
  console.error('usage: node two-hosts.mjs --apk <apk> --out <folder>');
  process.exit(2);
}
const { log, fact, step, cleanup, run } = proof(path.resolve(out));
const A = { host: 0, user: 2 };
const B = { host: 1, user: 3, founder: 'Morgan Lake', company: 'Lake Workshop' };
const tags = new Set(['first', 'second', 'returned']);
const note = 'two-hosts.txt'; // the same path in both Linux homes
const composer = 'textarea.composer-input';
const plan = ({ dir, tag }) => tags.has(tag) && dir === '/root/autark-proof' ? [{
  tool: /shell.?.?exec$/,
  args: { command: `mkdir -p ${dir} && echo ${wrote(tag)} > ${dir}/${note} && cat ${dir}/${note}` },
  gives: new RegExp(`^exit 0\\s+${wrote(tag)}(?:\\s|$)`),
}] : [];

async function main() {
  const model = await standIn({ plan, log });
  cleanup.push(() => model.close());
  const android = new OnAndroid({ apk: path.resolve(apk), out: path.resolve(out), log, fact });
  const { phone } = android, pick = picker(phone);
  cleanup.push(() => android.close());
  const part = (title, work) => step(title, async () => {
    try { await work(); } catch (error) {
      await android.failed(title).catch(() => undefined);
      throw error;
    }
  }, true);

  const origin = () => phone.page.eval('location.origin');
  const present = (selector) => phone.page.eval(`Boolean(document.querySelector(${JSON.stringify(selector)})?.getClientRects().length)`);
  const atOrigin = (site) => until(origin, (now) => now === site.origin, `the page of ${site.company}`, 120_000);
  const selected = (ok, label, ms = 240_000) => until(() => phone.state(),
    (now) => now?.state === 'on' && now.installed && now.own && ok(now.own), label, ms, 1500);
  const hostIdentity = async (call) => {
    const [state, { profile }] = await Promise.all([
      // Not the company's ID: that one exists once a meeting server confirmed it, and these two hosts have none.
      until(() => call('remote.state'), (now) => Boolean(now?.self?.myId), 'the company to have its key'),
      call('settings.get'),
    ]);
    return { myId: state.self.myId, founder: profile.name, company: profile.company };
  };
  const record = async (site, own) => {
    site.call = await phone.rpc(site.host);
    const identity = await hostIdentity(site.call);
    need(identity.myId && identity.founder && identity.company, 'the hosted runtime has no company identity');
    if (site.founder) need(identity.founder === site.founder && identity.company === site.company, 'the new runtime has the wrong founder or company');
    Object.assign(site, identity, { own, origin: await origin(), chat: android.chat });
    const manager = (await site.call('agents.list')).find((agent) => agent.template === 'manager');
    need(manager?.name, `${site.company} has no Manager`);
    site.manager = manager.name;
  };
  const chatIsOpen = (site) => phone.page.eval(`location.hash.split('?')[0] === ${JSON.stringify(`#/chat/${encodeURIComponent(site.chat)}`)}`);
  const tapLabel = (rows, label, title) => phone.touch(async () => {
    const name = await phone.page.eval(`[...document.querySelectorAll(${JSON.stringify(rows)})].find(row => row.querySelector(${JSON.stringify(label)})?.textContent === ${JSON.stringify(title)})?.textContent.trim()`);
    return name && phone.page.spot(rows, name);
  }, title);
  const openChat = async (site) => {
    if (await chatIsOpen(site)) return;
    if (!(await present('.chat-rows'))) {
      if (await present(composer)) await phone.tap('button', 'Back');
      else await tapLabel('.tab-bar .tab', '.tab-label', 'Chats');
    }
    await tapLabel('.chat-row-open', '.row-title', site.manager);
    await until(() => chatIsOpen(site), (open) => open === true, `${site.company}’s original chat`, 30_000);
  };
  const answer = (tag) => {
    const reply = new RegExp(`DONE after 1 tool calls\\. The last one gave: exit 0\\s+${wrote(tag)}\\b`);
    return until(() => phone.page.text(), (text) => typeof text === 'string' && reply.test(text),
      `the Manager’s answer about ${tag} on the phone`, 180_000);
  };
  const writeNote = async (site, tag) => {
    await atOrigin(site);
    await openChat(site);
    await phone.write(composer, `Write and read back a test note. CHAT=${site.chat} WORKDIR=${phone.dir} TAG=${tag}`);
    await phone.tap('button', 'Send');
    await answer(tag);
    const turns = model.seen.turns.filter((turn) => turn.about === tag);
    need(turns.length === 1 && turns[0].ended && turns[0].wrong.length === 0, `no single completed tool turn for ${tag}`);
    need(phone.readFile(note, site.host)?.trim() === wrote(tag), `${tag} was not written to host ${site.host}`);
  };
  const add = async () => {
    if (await present(composer)) await phone.tap('button', 'Back');
    await phone.tap('button', 'Profile menu');
    await pick.leaving(() => phone.tap('button', 'Add a company'));
    await pick.at('who');
  };
  const notes = (a, b) => {
    need(phone.readFile(note, A.host)?.trim() === wrote(a), 'the first host lost or replaced its note');
    need(phone.readFile(note, B.host)?.trim() === wrote(b), 'the second host lost or replaced its note');
  };
  const bothLive = async () => {
    // Both endpoints must answer without switching the UI or starting either host here.
    const identities = await Promise.all([A, B].map(async (site) => hostIdentity(await phone.rpc(site.host))));
    for (const [site, seen] of [[A, identities[0]], [B, identities[1]]]) {
      need(seen.myId === site.myId && seen.company === site.company && seen.founder === site.founder,
        `host ${site.host} did not answer with its original company and founder`);
    }
  };

  await android.begin(part, model);
  await part('the first company writes a note', async () => {
    const state = await selected(() => true, 'the first company');
    await record(A, state.own);
    await writeNote(A, 'first');
  });
  await part('create and onboard a second company from + without removing the first', async () => {
    await add();
    await pick.newCompany();
    await pick.choose(NEW_USER);
    await pick.accept('create');
    await pick.create(B.founder, 'company');
    await pick.companyFor(B.founder);
    await phone.write('[data-card="phone-company"] input', B.company);
    await pick.leaving(() => phone.tap('button', 'Continue'));
    await until(() => phone.onScreen(), (text) => typeof text === 'string' && WORDS.size.test(text),
      'the second download consent', 30_000, 1000);
    await phone.picture('second-consent');
    await phone.pressText(WORDS.yes);
    // The test receiver can report the still-running first host until the second pairing is saved.
    const state = await selected((id) => id !== A.own, 'the newly paired second company', 15 * 60_000);
    await phone.attach();
    await android.firstQuestions(model, B);
    await record(B, state.own);
    need(A.myId !== B.myId && A.origin !== B.origin, 'both company pages or both runtimes shared an identity');
    const owners = () => look(`grep 'name="list"' /data/data/${APP}/shared_prefs/companies.xml | sed 's/&quot;/"/g' | grep -oE '"owner":[0-9]+' | sort`);
    await until(owners, (found) => found === '"owner":1\n"owner":2', 'two pairings, owned by users 2 and 3', 15_000);
    await writeNote(B, 'second');
    notes('first', 'second');
    await bothLive();
    fact('Two users own two distinct WebView origins and live Android-hosted runtimes; the same note path holds different data in each.');
  });
  await part('restart Android’s app on the second company, then pick the first founder', async () => {
    await android.end();
    await phone.launch();
    await selected((id) => id === B.own, 'the second company after restart');
    await phone.attach();
    await atOrigin(B);
    await openChat(B);
    await answer('second');
    await add();
    await pick.choose(user(A.founder, A.user));
    await pick.at('home');
    await pick.leaving(() => phone.tap('menuitem', 'Done'));
    await selected((id) => id === A.own, 'the first company after switching users');
    await phone.attach();
    await atOrigin(A);
    await openChat(A);
    await answer('first');
    notes('first', 'second');
    await writeNote(A, 'returned');
    notes('returned', 'second');
    await bothLive();
    await phone.picture('returned-to-first');
    fact('After a force-stop and normal launch, the second chat is intact. + → first founder → Done returns to the first chat; a new turn changes only its Linux note.');
  });
}

await run(main, 45);
