// A worker command must still fit what is on screen when the hands are about to move.
// Owns: address approval, final and paid actions, checking again and dispatch. Never: moving on to another command.

import { checkAddress } from './check.ts';
import { isFinal, mayOpen, ruling } from './guard.ts';
import { RETRY, isOpen, record, retried, sameValues, searches, twice } from './job-again.ts';
import type { Pressed } from './job-again.ts';
import { samePress, target } from './job-fresh.ts';
import { nameOf, pathOf, stateOf, weigh } from './job-press.ts';
import type { Press } from './job-press.ts';
import { isHidden, siteOf } from './job-text.ts';
import type { MoonCommand } from './types.ts';
import { address } from './words.ts';
import type { MoonLine } from './words.ts';
import { readKey } from '../../shared/model/moon-keys.ts';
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
  if (walk.page.apps) return true; // a phone: the words name an app, not a site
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

/** The same final press once more: refused once when the page moved on, else handed back. */
async function hold(walk: JobState, c: MoonLine, line: string, press: Press, same: Pressed): Promise<null> {
  if (isOpen(same) || same.repeated) {
    walk.held += 1;
    await walk.giveBack(c, press, `"${same.name}" was pressed once already and the page does not show clearly whether it worked`);
  } else {
    same.repeated = true;
    walk.refuse(line, `"${same.name}" was already pressed and ${same.refused ? 'the page refused it. Correct what it names first, or stop with x'
      : 'the page changed after it. Look whether it is done; if you can\'t tell, stop with x'}`);
  }
  return null;
}

/** Whether this press may go now. If not, the model or the agent has heard why. */
async function pass(walk: JobState, c: MoonLine, line: string, press: Press): Promise<{ once: Pressed | null } | null> {
  const { page, at } = walk;
  const now = record(at, c, press);
  const same = walk.pressed.find((p) => twice(p, now)) ?? (RETRY.test(press.name) ? retried(walk.pressed, now) : undefined);
  if (same && !searches(at, now, press)) return hold(walk, c, line, press, same);
  const said = await walk.wait(walk.looks.at(press));
  if (same && said.does !== 'harmless') return hold(walk, c, line, press, same);
  const does = ruling(press.floor, said);
  if (does === 'hand back') {
    await costs(walk, c, press);
    return null;
  }
  if (does === 'unclear') {
    const field = `enter ${c.n}`;
    if (c.enter && !walk.again.has(field)) {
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
    if (walk.again.has(key)) {
      walk.held += 1;
      await walk.giveBack(c, press, why);
      return null;
    }
    walk.again.add(key);
    walk.refuse(line, `"${String(press.press.button)}" ${money ? 'costs money' : 'can\'t be taken back'} and the JOB does not order it. Take another way${c.enter ? ' (t writes without Enter)' : ''}, or answer what you know, or stop with x`);
    return null;
  }
  if (!isFinal(press.floor, said)) return { once: null };
  // A switch the lists know nothing against and the job orders can be switched back.
  if (page.apps && !press.floor && c.do === 'press' && c.n !== undefined && /^(?:box|pick)$/.test(page.kinds[c.n] ?? '')) return { once: null };
  if (walk.pressFinal) return { once: now };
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
  return page.do(command);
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
    keep(walk, action, nameOf(page, c.n), null);
    await walk.look(false);
    if (page.focus !== c.n || target(at, c) !== chosen) return walk.refuse(line, changed);
    value = page.state[c.n];
    action = { do: 'key', keys: 'enter', n: c.n, submit: true };
  }
  // A fill of our own is expected. After that even a change invisible in the text (e.g. a
  // hidden record id) invalidates the command, not just the two models' verdicts.
  const values = page.binding?.values;
  let press = weigh(at, c);
  let once: Pressed | null = null;
  for (let attempt = 0; press; attempt += 1) {
    const passed = await pass(walk, c, line, press);
    if (!passed) return;
    await walk.look(false);
    if (target(at, c) !== chosen || page.binding?.values !== values) return walk.refuse(line, changed);
    if (submit && c.n !== undefined && (page.focus !== c.n || page.state[c.n] !== value)) return walk.refuse(line, changed);
    const now = weigh(at, c);
    if (!now) return walk.refuse(line, changed);
    if (samePress(press, now)) {
      once = passed.once;
      if (once && !sameValues(at, once)) return walk.refuse(line, changed);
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
  // A separate k Enter can send just like s. A final verdict permits the worker to try,
  // not to skip the person's Ask switch when the focused field has no visible submit button.
  if (once && action.do === 'key') action = { ...action, submit: true };
  const label = nameOf(page, c.n);
  const from = performance.now();
  let why = await hand(walk, action);
  // A redraw can remove a button before the first press reaches it. Never replay a key or partially completed command.
  if (why && c.do === 'press' && /^\d+ (?:".*?" )?is not on the page any more/.test(why)) {
    await walk.settle();
    await walk.look(false);
    const now = weigh(at, c);
    if (target(at, c) === chosen && page.binding?.values === values && (!once || sameValues(at, once)) && (press && now ? samePress(press, now) : press === now)) why = await hand(walk, c);
    else why = `${why}; ${changed}`;
  }
  walk.note({ line, name: label, ms: Math.round(performance.now() - from), ...(why ? { why } : {}) });
  if (why) await missed(walk, why);
  else {
    keep(walk, action, label, once);
    if (submit) walk.lastOne = c;
  }
}

/** What a command that went changes for those after it, and for the result. */
function keep(walk: JobState, c: MoonLine, label: string, once: Pressed | null): void {
  const { page, at } = walk;
  const { n } = c;
  walk.acted += 1;
  walk.lastOne = c;
  if (c.do === 'secret' && !isUser(c.ref ?? '')) walk.often(c.ref ?? '');
  const writes = /^(?:type|add|change|secret)$/.test(c.do);
  const kind = n === undefined || c.submit ? '' : page.kinds[n] ?? '';
  walk.dirty = !writes || !!c.enter;
  if (writes || /^(?:box|pick|choice|upload)$/.test(kind)) {
    walk.wrote = true;
    if (n !== undefined) for (const p of walk.pressed) p.edited.add(n);
  }
  if (/^(?:press|double|key|address|back|drag|upload)$/.test(c.do)) for (const p of walk.pressed) p.acted = true;
  if (writes && n !== undefined) {
    const text = c.text ?? '';
    at.typed.add(n);
    at.fill.set(n, c.do === 'secret' ? STORED : c.do === 'type' ? `"${text}"`
      : c.do === 'add' ? `${stateOf(at, n).replace(/"$/, '')}${text}"` : stateOf(at, n).replace(c.old ?? '', () => text));
  } else if (/^(?:press|double|key|drag)$/.test(c.do) && !/^(?:field|pick|choice)$/.test(kind)) {
    at.lastPress = `pressed ${c.do === 'key' ? c.keys : `"${label}"`}`;
  }
  if (/^(?:press|double)$/.test(c.do)) walk.looks.met.add(label);
  if (once) {
    once.since = walk.seen.length;
    walk.pressed.push(once); // A later send to Ben must not erase the one to Anna.
  }
  walk.did.push(didOf(c, label, c.to === undefined ? '' : nameOf(page, c.to)));
}

/** The user name of a login: everybody may read it. Every other value belongs into a password field. */
const isUser = (ref: string): boolean => /\.user$/.test(ref);

/** What was done, in words for the agent. */
function didOf(c: MoonLine, label: string, onto: string): string {
  const text = (c.text ?? '').slice(0, 60);
  switch (c.do) {
    case 'press': return `pressed ${label || c.n}`;
    case 'type': return `wrote "${text}" into ${label}`;
    case 'add': return `added "${text}" to ${label}`;
    case 'change': return `changed "${c.old}" to "${c.text}" in ${label}`;
    case 'secret': return `put ${c.ref} into ${label}`;
    case 'drag': return `dragged ${label} ${c.side ?? 'onto'} ${onto}`;
    case 'path': return `drew in ${label}`;
    case 'upload': return `put ${c.text} into ${label}`;
    case 'address': return `went to ${c.text}`;
    case 'back': return 'went back';
    case 'key': return `pressed ${c.keys}`;
    default: return `${c.do} ${label}`;
  }
}
