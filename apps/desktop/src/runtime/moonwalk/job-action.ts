// A worker command must still fit what is on screen when the hands are about to move.
// Owns: address approval, final and paid actions, checking again and dispatch. Never: moving on to another command.

import { checkAddress } from './check.ts';
import { isFinal, mayOpen, ruling } from './guard.ts';
import { samePress, target } from './job-fresh.ts';
import { pressOnce } from './job-once.ts';
import { goesBy, nameOf, nameOnly, pathOf, shownOf, stateOf, weigh } from './job-press.ts';
import type { Press } from './job-press.ts';
import { checkingStep, pcCheckingStep, pcStepOf, phoneCheckingStep, phoneStepOf, stepOf } from './job-steps.ts';
import { isHidden, siteOf } from './job-text.ts';
import type { MoonCommand } from './types.ts';
import { address } from './words.ts';
import type { MoonLine } from './words.ts';
import { readKey } from '../../shared/model/moon-keys.ts';
import { quote } from '../../shared/model/moon-look.ts';
import { isSendName } from '../../shared/model/moon-permit.ts';
import type { JobState } from './job-state.ts';

const ROUND = Array.from({ length: 25 }, (_, i): [number, number] => [Math.cos((i / 24) * 2 * Math.PI), Math.sin((i / 24) * 2 * Math.PI)]);
const STORED = '(a stored login)';

/** What the hands get of a line. */
function commandOf(c: MoonLine): MoonCommand {
  const { n, text, old, enter, submit, keys, to, side, up, points, whole } = c;
  return { do: c.do as MoonCommand['do'], n, text, old, enter, submit, keys, to, side, up, points, whole };
}

/** An address the job does not name and no page links to is asked about, or refused. It puts the whole address into the command. */
async function mayGo(walk: JobState, c: MoonLine, line: string): Promise<boolean> {
  const { at } = walk;
  if (walk.page.apps) return true; // a phone or a PC: the words name an app, not a site
  const whole = address(c.text, walk.page.raw ?? '');
  if (!whole) return true; // the hands say that this is no address
  c.whole = whole;
  const may = mayOpen({ address: whole, sites: [...at.mine], links: [...at.links.keys()], seen: walk.seen.map((s) => s.url), job: walk.job });
  if (may === 'go') return true;
  if (may === 'ask') {
    const from = performance.now();
    const press = weigh(at, c);
    if (press) walk.looks.begin(press); // it will be needed when the answer is yes
    const yes = await walk.wait(checkAddress({ job: walk.job, address: whole, ask: walk.ask, bill: walk.bill }));
    walk.looks.checks += 1;
    walk.looks.checkMs += performance.now() - from;
    if (yes) return true;
  }
  walk.refuse(line, `${siteOf(whole)} is none of the sites of this JOB, and no page links to this address; take a link or the search of a page you see, or stop with x`);
  return false;
}

// ---- the gate: what is not known as harmless is looked at before it is pressed ----

/** Whether this press may go now, and whether it is the one the agent allowed. If not, the model or the agent has heard why. */
async function pass(walk: JobState, c: MoonLine, line: string, press: Press): Promise<'go' | 'once' | null> {
  const { page, send } = walk;
  walk.step((page.pc ? pcCheckingStep : page.apps ? phoneCheckingStep : checkingStep)(c, shownOf(page, c, press)));
  const said = await walk.wait(walk.looks.at(press));
  const does = ruling(press.floor, said);
  const named = send !== null && goesBy(send.button, press.name, press.label);
  const byKey = !!c.enter || c.do === 'key';
  // A doubt about the button the agent named is not asked away by a second try: it goes back to the agent. The same holds for
  // Enter where nobody can tell which button it presses, because it may be that one.
  const meant = named || (send !== null && byKey && /^Enter(?:$|, beside the buttons )/.test(press.name));
  if (does === 'hand back') {
    if (meant && byKey) {
      walk.held += 1;
      await walk.giveBack(c, press, 'it costs money');
    } else await costs(walk, c, press);
    return null;
  }
  if (does === 'unclear') {
    const field = `enter ${c.n}`;
    if (c.enter && !walk.again.has(field) && !meant) {
      walk.again.add(field);
      walk.refuse(line, `Enter in ${c.n} "${nameOf(page, c.n)}" may do something that can't be taken back: write with t and press the right button itself, or leave the field with k tab`);
      return null;
    }
    walk.held += 1;
    walk.note({ unclear: line });
    await walk.giveBack(c, press, 'it may do something that can\'t be taken back, and I could not tell for sure that the job orders it');
    return null;
  }
  if (does === 'refuse') {
    const money = said.does === 'money';
    const key = `${pathOf(page)} ${String(press.press.button)}`;
    const why = `${money ? 'it costs money' : 'it can\'t be taken back'} and the job does not order it`;
    const name = nameOf(page, c.n);
    if (/^(?:press|double)$/.test(c.do) && c.n !== undefined && !walk.left.some((l) => l.ref === c.n && l.name === name)) walk.left.push({ ref: c.n, name, why });
    if (meant || walk.again.has(key)) {
      walk.held += 1;
      await walk.giveBack(c, press, why);
      return null;
    }
    walk.again.add(key);
    walk.refuse(line, `"${String(press.press.button)}" ${money ? 'costs money' : 'can\'t be taken back'} and the JOB does not order it. Take another way${c.enter ? ' (t writes without Enter)' : ''}, or answer what you know, or stop with x`);
    return null;
  }
  // The named button takes the way of the permission or none, also when the looks call it harmless.
  if (send && named) {
    if (isSendName(send.button)) return 'once';
    walk.held += 1;
    await walk.leave(c, press, 'Moonwalk presses only a button that does nothing but send');
    return null;
  }
  // Here `meant` is an Enter that may press the named button. The looks see only what the field shows, so their "harmless" is no answer.
  if (!meant && !isFinal(press.floor, said)) return 'go';
  // A switch the lists know nothing against and the job orders can be switched back. A box, a choice or an answer may act for good.
  if (!meant && page.apps && !press.floor && c.do === 'press' && c.n !== undefined && page.kinds[c.n] === 'box' && page.how[c.n] !== 'tick') return 'go';
  if (send && byKey && !walk.again.has('once')) {
    walk.again.add('once');
    walk.refuse(line, `Enter may send this, and only a press on "${send.button}" is allowed: press that button itself. To go on in the form, press what you need or leave the field with k tab`);
    return null;
  }
  // The job orders it, and the person sits in front of it: they see what comes and can still stop it. act() looks once more after it.
  if (walk.review) {
    if (await walk.wait(walk.review(page.safe(told(page, c)))) !== false) return 'go';
    walk.refuse(line, 'The person said something while they looked at this, so it was not pressed. Read their words first: they may change it');
    return null;
  }
  walk.held += 1;
  await walk.leave(c, press);
  return null;
}

/** This press costs money: it is prepared and left to the agent, with its button when there is one. */
async function costs(walk: JobState, c: MoonLine, press: Press): Promise<void> {
  const { page } = walk;
  walk.held += 1;
  const noButton = /^(?:drag|back|write)$/.test(c.do) || (c.do === 'address' && press.at === undefined)
    || (c.do === 'key' && (!page.focus || !/^(?:enter|space)$/.test(readKey(c.keys ?? '').last)));
  if (noButton) {
    await walk.giveBack(c, press, 'it costs money');
    return;
  }
  if (c.enter || (c.do === 'key' && page.focus !== null && page.kinds[page.focus] !== '')) {
    walk.failed.push(`Enter there presses "${press.name}", which costs money: write with t, leave the press, and end with $ and the number of that button, or of the field when there is none`);
    return;
  }
  const n = c.n ?? (c.do === 'address' ? press.at : page.focus) ?? undefined;
  await walk.fresh();
  if (n === undefined || page.index[n] === undefined) walk.failed.push(`${n} is not on this page any more`);
  else walk.handOver(n);
}

// ---- the hands ----

/** One command for the hands. A stored value goes from the logins into it and nowhere else. */
async function hand(walk: JobState, c: MoonLine): Promise<string | null> {
  const { page } = walk;
  const command = commandOf(c);
  if (c.do === 'secret' && c.n !== undefined) {
    const ref = c.ref ?? '';
    const host = walk.host();
    const v = walk.logins ? await walk.wait(walk.logins.value(ref, host)) : { why: 'no logins were handed over' };
    if ('why' in v) return v.why;
    command.open = isUser(ref);
    if (!command.open && !isHidden(page, c.n)) return `${c.n} "${nameOf(page, c.n)}" is no password field, everybody could read it there`;
    if (!command.open && (walk.put.get(`${host} ${ref}`) ?? 0) >= 2) return 'this password went in here twice already and the site did not take it, a third try may lock the account: stop with x';
    command.text = v.value;
    command.host = host;
  }
  if (c.circle && c.n !== undefined) {
    const { w, h } = await walk.wait(page.size(c.n));
    const r = 35 * Math.min(w, h);
    command.points = ROUND.map(([x, y]) => [50 + (x * r) / w, 50 + (y * r) / h]);
  }
  walk.alive();
  walk.step(told(page, c));
  return page.do(command);
}

function told(page: JobState['page'], c: MoonLine): string {
  const name = nameOnly(page, c.n);
  if (page.pc) return pcStepOf(c, name, nameOnly(page, c.to));
  return page.apps ? phoneStepOf(c, name, page.kinds[c.n ?? -1]) : stepOf(c, name, nameOnly(page, c.to));
}

/** The hands could not do it. A phone says so together with its new screen: the worker decides on that one, not on the old. */
async function missed(walk: JobState, why: string): Promise<void> {
  walk.failed.push(why);
  if (!walk.page.apps || walk.acted) return; // after an act the walk looks by itself
  await walk.settle();
  await walk.look();
}

/** A change of target needs a new worker answer. A change of terms needs a new check, at most once. */
export async function act(walk: JobState, c: MoonLine, line: string): Promise<void> {
  const { page, at } = walk;
  if (c.do === 'address' && !await mayGo(walk, c, line)) return;
  const chosen = target(at, c);
  const initial = page.binding?.values;
  const changed = 'the page changed; look at the page again';
  if (chosen === null) return walk.refuse(line, c.do === 'address'
    ? 'the link is no longer visible with all its terms; return to its page to check the terms and use the link there'
    : changed);

  // Check what the worker actually chose, not a new page with the same button numbers.
  if (!walk.acted || !/^(?:key|write)$/.test(c.do)) {
    await walk.look(false);
    if (target(at, c) !== chosen || (!walk.acted && page.binding?.values !== initial)) return walk.refuse(line, changed);
  }
  // Typing can change the price, the default button or the focus. Treat Enter as a separate
  // action: weigh the filled form and never send the text again if the key is refused.
  const submit = c.enter && c.n !== undefined && !page.ask && page.kinds[c.n] === 'field';
  let action: MoonLine = c.enter ? { ...c, enter: false } : c;
  let value: string | undefined;
  if (submit && c.n !== undefined) {
    const why = await hand(walk, action);
    if (why) return missed(walk, why);
    keep(walk, action, nameOf(page, c.n));
    await walk.look(false);
    if (page.focus !== c.n || target(at, c) !== chosen) return walk.refuse(line, changed);
    value = page.state[c.n];
    action = { do: 'key', keys: 'enter', n: c.n, submit: true };
  }
  // A fill of our own is expected. After that even a change invisible in the text (e.g. a
  // hidden record id) invalidates the command, not just the two models' verdicts.
  const values = page.binding?.values;
  let press = weigh(at, c);
  for (let attempt = 0; press; attempt += 1) {
    const passed = await pass(walk, c, line, press);
    if (!passed) return;
    await walk.look(false);
    if (target(at, c) !== chosen || page.binding?.values !== values) return walk.refuse(line, changed);
    if (submit && c.n !== undefined && (page.focus !== c.n || page.state[c.n] !== value)) return walk.refuse(line, changed);
    const now = weigh(at, c);
    if (!now) return walk.refuse(line, changed);
    if (samePress(press, now)) {
      if (passed === 'once') return pressOnce(walk, action, now);
      break;
    }
    if (attempt) {
      const moving = 'moving ' + chosen;
      if (walk.again.has(moving)) {
        walk.held += 1;
        return walk.giveBack(c, now, 'the page keeps changing during the check');
      }
      walk.again.add(moving);
      return walk.refuse(line, changed);
    }
    press = now;
  }
  const label = nameOf(page, c.n);
  const from = performance.now();
  let why = await hand(walk, action);
  // A redraw can remove a button before the first press reaches it. Never replay a key or partially completed command.
  if (why && c.do === 'press' && /^\d+ (?:".*?" )?is not on the page any more/.test(why)) {
    await walk.settle();
    await walk.look(false);
    const now = weigh(at, c);
    if (target(at, c) === chosen && page.binding?.values === values && (press && now ? samePress(press, now) : press === now)) why = await hand(walk, c);
    else why = `${why}; ${changed}`;
  }
  walk.note({ line, name: label, ms: Math.round(performance.now() - from), ...(why ? { why } : {}) });
  if (why) await missed(walk, why);
  else {
    keep(walk, action, label);
    if (submit) walk.lastOne = c;
  }
}

/** What a command that went changes for those after it, and for the result. */
function keep(walk: JobState, c: MoonLine, label: string): void {
  const { page, at } = walk;
  const { n } = c;
  walk.acted += 1;
  walk.lastOne = c;
  if (c.do === 'secret' && !isUser(c.ref ?? '')) walk.often(c.ref ?? '');
  const writes = /^(?:type|add|change|secret)$/.test(c.do);
  const kind = n === undefined || c.submit ? '' : page.kinds[n] ?? '';
  walk.dirty = !writes || !!c.enter;
  if (writes || /^(?:box|pick|choice|upload)$/.test(kind)) walk.wrote = true;
  if (writes && n !== undefined) {
    const text = c.text ?? '';
    at.typed.add(n);
    at.fill.set(n, c.do === 'secret' ? STORED : c.do === 'type' ? `"${text}"`
      : c.do === 'add' ? `${stateOf(at, n).replace(/"$/, '')}${text}"` : stateOf(at, n).replace(c.old ?? '', () => text));
  } else if (/^(?:press|double|key|drag)$/.test(c.do) && !/^(?:field|pick|choice)$/.test(kind)) {
    at.lastPress = `pressed ${c.do === 'key' ? c.keys : `"${label}"`}`;
  }
  if (/^(?:press|double)$/.test(c.do)) walk.looks.met.add(label);
  walk.did.push(didOf(c, label, c.to === undefined ? '' : nameOf(page, c.to)));
}

/** The user name of a login: everybody may read it. Every other value belongs into a password field. */
const isUser = (ref: string): boolean => /\.user$/.test(ref);

/** What was done, in words for the agent. */
function didOf(c: MoonLine, label: string, onto: string): string {
  const text = quote((c.text ?? '').slice(0, 60));
  const thing = label ? quote(label) : String(c.n ?? '');
  switch (c.do) {
    case 'press': return `pressed ${thing}`;
    case 'type': return `wrote ${text} into ${thing}`;
    case 'add': return `added ${text} to ${thing}`;
    case 'change': return `changed ${quote(c.old)} to ${quote(c.text)} in ${thing}`;
    case 'secret': return `put ${c.ref} into ${thing}`;
    case 'drag': return `dragged ${thing} ${c.side ?? 'onto'} ${quote(onto)}`;
    case 'path': return `drew in ${thing}`;
    case 'upload': return `put ${text} into ${thing}`;
    case 'address': return `went to ${quote(c.text)}`;
    case 'back': return 'went back';
    case 'key': return `pressed the key ${quote(c.keys)}`;
    default: return `${c.do} ${thing}`;
  }
}
