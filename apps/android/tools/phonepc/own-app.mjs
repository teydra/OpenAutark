// Autark's own app on an agent's screen, for screen.mjs (docs/PHONE_SECOND_SCREEN.md): an agent of a company in Trust AI opens the app
// there, reads and taps in it, while the person's screen stays as it is. And what holds there: a yes to paid use needs the person's own
// tap, the app shows only the company whose agent opened it, and a switch to Secure mode ends the second screen in the middle of the work.
// Owns: those parts, what the agent does in each, and the moment one of them waits for the person. Never: what the other parts of the
// proof need (screen.mjs), or another way into the app than the person's fingers, the agent's tools and the page's own link.

import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { unless, until } from './company.mjs';
import { APP, Page, quoted } from './emulator-page.mjs';
import { need, seconds } from './own-phone.mjs';
import { AGENTS, mine } from './person.mjs';
import { clip, sleep } from './stand-in.mjs';

export const SECOND = /\\?"screen\\?":\s*\\?"second/; // a tool's answer may come as text in text
const MAIN = /\\?"screen\\?":\s*\\?"main/;
const ENDED = /closed: the company is in Secure mode now/, SECURE = /In Secure mode an agent works only on the screen the person holds/;
const NEWS = /Not run: a new message from the person arrived/; // the switch posts a line to the Manager, and a step decided before it is held back once
const STRANGE = 'This company is not on this phone';
const LINK = 'https://openautark.com/pair/#482913076', DIGITS = /482\D?913\D?076/, LEVELS = /Enter ID/; // a made-up code: nothing answers to it

// ---- what the agent does ----------------------------------------------------------------------------------------------------

/** The point of the lowest line that `what` fits: the app's bar stands under everything a page itself names the same way. */
const lowest = (tree, what) => String(tree).split(/\\n|\n/).filter((line) => what.test(line)).map((line) => /@(\d+),(\d+)/.exec(line)).filter(Boolean)
  .map(([, x, y]) => ({ x: Number(x), y: Number(y) })).sort((one, other) => other.y - one.y)[0] ?? {};

/** The steps of `autark` (open it, read, tap from one page to another, take a picture) and of `secure` (work, and go on after the
 *  person switched); undefined for every other turn. */
export function ownPlan({ tag, results, call, act }) {
  if (tag === 'autark') return [
    call('phone.open', { package: APP }, SECOND),
    call('phone.wait', { for: 'text', value: 'Chats', timeoutS: 90 }, /it came/),
    call('phone.ui_tree', {}, /Meetings/),
    act({ action: 'tap', ...lowest(results[2], /Meetings/) }),
    call('phone.ui_tree', {}, /Chats/),
    act({ action: 'tap', ...lowest(results[4], /Chats/) }),
    call('phone.ui_tree', {}, /Chats/),
    call('phone.screenshot', {}, /screen \d+/),
  ];
  const tap = (gives) => act({ action: 'tap', ...lowest(results[1], /Count \d/) }, gives);
  if (tag === 'secure') return [
    call('phone.open', { package: AGENTS }, SECOND),
    call('phone.ui_tree', {}, /Count \d/),
    tap(new RegExp(`${NEWS.source}|${ENDED.source}`)),
    ...(NEWS.test(results[2]) ? [tap(ENDED)] : []),
    call('phone.open', { package: AGENTS }, new RegExp(`(?=[\\s\\S]*${MAIN.source})(?=[\\s\\S]*${SECURE.source})`)),
  ];
  return undefined;
}

const switched = {};
switched.done = new Promise((resolve) => { switched.go = resolve; });
/** What such a turn waits for before its next step: the page to draw, or in `secure` the person to have switched. */
export function ownHold(tag, done) {
  if (tag === 'autark' && done) return sleep(4000);
  if (tag === 'secure' && done === 2) { switched.asked = true; return switched.done; }
  return undefined;
}

// ---- the parts --------------------------------------------------------------------------------------------------------------

export async function ownParts({ part, own, person, turn, model, fact, out }) {
  const { phone } = own;
  const place = () => `#/chat/${encodeURIComponent(own.chat)}`;
  /** Autark's page as it is drawn now, on whichever screen the app is: a move draws it anew. */
  const page = async () => {
    phone.page?.close(); phone.page = undefined;
    await phone.tell('devtools');
    phone.page = await Page.open(until);
    await until(() => phone.page.text(), (text) => typeof text === 'string' && text.trim().length > 20, 'Autark’s page to show something', 90_000);
    return phone.page;
  };
  const leaves = async () => { phone.page?.close(); phone.page = undefined; await person.goesHome(); };
  const paid = async () => (await own.call('settings.get')).routing?.allowPaidFallback === true;
  const allowPaid = (on) => ask(phone.page, 'settings.update', { routing: { allowPaidFallback: on } }, place());

  await part('an agent opens Autark’s own app on its screen and uses it', async () => {
    await phone.open(); await phone.page.go(place());
    await until(() => phone.page.text(), (text) => /Manager/.test(text ?? ''), 'the person’s chat', 60_000);
    await leaves();
    const home = await person.front(), began = Date.now();
    await turn('autark');
    const took = seconds(began), display = await person.on(APP);
    need(display > 0, `Autark is on display ${display}`);
    need(await person.front() === home, `the person's screen shows ${await person.front()}, not ${home}`);
    await phone.picture('person-while-autark-is-open'); // the person's screen
    const seen = model.seen.turns.find((one) => one.about === 'autark').pictures?.at(-1);
    need(seen, 'the agent got no picture of it');
    const [, kind, data] = /^data:image\/(\w+);base64,(.+)$/s.exec(seen);
    writeFileSync(path.join(out, `autark-on-the-agents-screen.${kind === 'jpeg' ? 'jpg' : kind}`), Buffer.from(data, 'base64'));
    const hash = await (await page()).eval('location.hash');
    need(/^#\/chats?\b/.test(hash), `the agent's two taps led to ${hash}`);
    fact(`on display ${display} the agent opened Autark, read it, went to Meetings and to Chats by two taps and took a picture (${took} s); the person's screen still shows their home, and nothing asked them`);
  }, true);

  await part('a yes to paid use needs the person’s own tap', async () => {
    need(await person.on(APP) > 0, 'Autark is not on the agent’s screen any more');
    need(!await paid(), 'paid use is on before anybody said yes');
    const aside = await allowPaid(true);
    need(/person's own tap/.test(aside.error?.message ?? ''), `from the agent's screen it gave ${clip(JSON.stringify(aside), 300)}`);
    need(!await paid(), 'paid use is on after a yes from the agent’s screen');
    await person.opens(APP);
    need(await person.on(APP) === 0, `opened by the person, Autark is on display ${await person.on(APP)}`);
    await page();
    await until(() => phone.page.eval('location.hash'), (hash) => hash === place(), 'the person’s chat, where they had left it', 30_000);
    await phone.picture('autark-back-with-the-person');
    const theirs = await allowPaid(true);
    need(!theirs.error && await paid(), `from the person's own screen it gave ${clip(JSON.stringify(theirs), 300)}`);
    await allowPaid(false);
    need(!await paid(), 'paid use did not go off again');
    fact(`the same yes: from the agent's screen refused ("${clip(aside.error.message, 200)}"), from the person's own screen taken. Opened by the person, the app came back to their screen, in the chat they had left`);
  });

  await part('there the app shows no other company', async () => {
    await leaves();
    const said = await strangeScreen();
    need(said.includes(STRANGE), `on the screen of a company that is not on this phone stands: ${clip(said, 600)}`);
    need(!/Phone Company|Manager/.test(said), `the phone's own company shows there: ${clip(said, 600)}`);
    await sleep(3000);
    await person.opens(APP); await page();
    const text = await phone.page.text();
    need(!text.includes(STRANGE), 'the person’s own screen shows no company');
    await until(() => phone.page.eval(`Boolean(document.querySelector('.mobile-shell'))`), (there) => there === true, 'the person’s company', 30_000);
    fact(`on the screen of another company's agent the app says "${STRANGE}" and shows nothing of the phone's own one; the person has theirs again when they open it`);
  }, false, true);

  await part('a pair link belongs to the screen it was opened on', async () => {
    const tapsLink = () => mine(`am start -W --display 0 -a android.intent.action.VIEW -d '${LINK}' -n ${APP}/com.teydralab.autark.android.MainActivity`);
    const company = async () => {
      for (let back = 0; back < 5 && LEVELS.test(await person.words()); back += 1) { await mine('input keyevent BACK'); await sleep(1200); }
      await page();
      await until(() => phone.page.eval(`Boolean(document.querySelector('.mobile-shell'))`), (there) => there === true, 'the person’s company', 30_000);
      need(!LEVELS.test(await person.words()), 'a pairing screen stands before the person');
    };
    await mine(`pm set-app-links --package ${APP} 1 openautark.com`); // as an installed app has it: Android gives it the links of its address
    await leaves();

    await tapsLink(); await person.sees(DIGITS, 30_000); // theirs, and an agent takes the app from behind their home screen
    await leaves();
    need((await strangeScreen()).includes(STRANGE), 'the agent’s screen does not show the app');
    await sleep(3000); await person.opens(APP); await person.sees(DIGITS, 30_000);
    await phone.picture('pairing-back-with-the-person');
    await company(); await leaves();

    const live = strangeScreen({ package: APP }, 10); // theirs, tapped while the app is on the agent's screen
    live.catch(() => undefined); // it is awaited below; until then a failure of the person's part comes first
    await until(() => person.on(APP), (display) => display > 0, 'Autark on the agent’s screen', 60_000);
    await sleep(2000);
    await tapsLink();
    await until(() => person.on(APP), (display) => display === 0, 'Autark back on the person’s screen', 20_000);
    await person.sees(DIGITS, 30_000);
    await phone.picture('link-tapped-while-the-agent-works');
    await live;
    await person.sees(DIGITS, 5000);
    await company(); await leaves();

    const said = await strangeScreen({ url: LINK }); // the agent's
    need(said.includes(STRANGE) && !LEVELS.test(said) && !DIGITS.test(said), `the agent's link gave on its screen: ${clip(said, 600)}`);
    await sleep(3000); await person.opens(APP); await sleep(3000);
    const words = await person.words();
    need(!LEVELS.test(words) && !DIGITS.test(words), `the agent's link stands before the person: ${clip(words, 400)}`);
    await company();
    fact('a pair link the person had open was back after an agent had used the app; one they tapped while the agent had it took the app to their screen and opened there; one the agent opened led to no pairing, on neither screen');
  }, false, true);

  await part('Secure mode ends the second screen in the middle of the work', async () => {
    if (!phone.page || await person.on(APP) !== 0) { await person.opens(APP); await page(); }
    await person.closes(AGENTS);
    const work = turn('secure');
    work.catch(() => undefined); // it is awaited below; until then a failure of the person's part comes first
    try {
      await unless(work, until(() => switched.asked, (asked) => asked === true, 'the agent to be at work', 180_000));
      need(await person.on(AGENTS) > 0, 'the agent’s app is not on a second screen');
      await phone.page.go('#/settings/security');
      const button = '.sec-mode button.sec-lock';
      await phone.touch(() => phone.page.spot(button, 'Edit'), 'Edit beside the mode', 60_000);
      await until(() => phone.page.eval(`document.querySelector(${JSON.stringify(button)})?.textContent.trim()`), (words) => /yes/i.test(words ?? ''), 'the question whether to change it', 15_000);
      await sleep(800);
      await phone.touch(() => phone.page.spot(button), 'yes beside the mode');
      await phone.touch(() => phone.page.spot('.sec-mode [role="radio"]', 'Secure'), 'Secure');
      const { security } = await until(() => own.call('settings.get'), (now) => now?.security?.mode === 'secure', 'the company to be in Secure mode', 60_000);
      await until(() => person.on(AGENTS), (display) => display === undefined, 'the second screen to be closed', 30_000);
      need(!(await mine('ps -A -o ARGS')).includes('autark.display.PhoneDisplay'), 'the second screen’s helper still runs');
      await phone.picture('secure-mode');
      const { pcUse: _pc, ...rest } = security;
      const may = await ask(phone.page, 'settings.update', { security: { ...rest, phone: 'yes' } }, place()); // else Secure mode asks before each step on the phone
      need(!may.error, `agents may use the phone: ${clip(JSON.stringify(may), 300)}`);
    } finally { switched.go(); }
    await work;
    need(await person.on(AGENTS) === 0, `after the switch the agent's app is on display ${await person.on(AGENTS)}`);
    await phone.picture('secure-in-front-of-the-person');
    fact('switched by touch while the agent worked: its second screen closed at once, its next tap was refused with that reason, and the app it opened next came up in front of the person');
  });
}

/** One request over the link the app holds for its page, sent beside the page's own next one: whatever the app writes into it on the way
 *  is the app's doing. Gives the answer, `{ result }` or `{ error }`. */
function ask(page, method, params, chat) {
  const id = 7_000_000_000_000 + Math.floor(Math.random() * 1e9);
  return page.eval(`new Promise((resolve, reject) => {
    const send = MessagePort.prototype.postMessage, back = location.hash, id = ${id};
    const late = setTimeout(() => { MessagePort.prototype.postMessage = send; reject(new Error('no answer to ${method} within 40 s')); }, 40000);
    MessagePort.prototype.postMessage = function (data, ...more) {
      if (typeof data === 'string' && data.startsWith('{"t":"link"')) {
        MessagePort.prototype.postMessage = send;
        const hears = ({ data: said }) => {
          if (typeof said !== 'string' || !said.includes(String(id))) return;
          const f = JSON.parse(said).f;
          if (f?.id !== id) return;
          clearTimeout(late); this.removeEventListener('message', hears); location.hash = back;
          resolve(f.error ? { error: f.error } : { result: true });
        };
        this.addEventListener('message', hears);
        send.call(this, JSON.stringify({ t: 'link', f: { id, method: ${JSON.stringify(method)}, params: ${JSON.stringify(params)} } }));
      }
      return send.call(this, data, ...more);
    };
    ['#/tasks', ${JSON.stringify(chat)}, '#/settings/security', '#/chats'].forEach((hash, at) => setTimeout(() => { if (MessagePort.prototype.postMessage !== send) location.hash = hash; }, at * 2500));
  })`);
}

/** The second screen's helper as the PC of a company that is not on this phone starts it, and `what` opened there: what stands on it after
 *  `looks` looks, four seconds each. One at a time: a part that runs once more waits for the helper its first run left. */
function strangeScreen(...asked) { helper = helper.catch(() => undefined).then(() => looksThere(...asked)); return helper; }
let helper = Promise.resolve();
async function looksThere(what = { package: APP }, looks = 6) {
  const jar = await mine('ls -t /data/local/tmp/autark-display-*.jar | head -1');
  need(jar.startsWith('/'), 'the second screen’s helper is not on the phone');
  const asks = [{ op: 'start', sign: '0123456789abcdef', notice: { title: 'Autark', text: 'An agent works on a second screen.', channel: 'Agents' } }, { op: 'open', ...what }, ...Array.from({ length: looks }, () => ({ op: 'tree' }))];
  const said = await mine(`(${asks.map((one, at) => `echo ${quoted(JSON.stringify({ id: at + 1, ...one }))}; sleep ${at ? 4 : 2}`).join('; ')}) | CLASSPATH=${jar} app_process / com.teydra.autark.display.PhoneDisplay 2>&1`, 180_000);
  const answers = said.split('\n').filter((line) => line.startsWith('{')).map((line) => JSON.parse(line));
  const [started, opened] = [1, 2].map((id) => answers.find((one) => one.id === id));
  need(started?.ok && opened?.ok && !opened.busy && !opened.update && !opened.elsewhere, `the helper answered: ${clip(said, 600)}`);
  return JSON.stringify(answers.filter((one) => one.id > 2).at(-1) ?? {});
}
