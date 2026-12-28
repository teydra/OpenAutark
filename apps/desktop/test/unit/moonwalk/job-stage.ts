// The stage for Moonwalk's job loop: small invented pages, a tab that works them, models that say fixed lines, and a login
// that exists nowhere. No browser, no network, no AI. The tests of the loop (job-*.test.ts) all play on it.
// Owns: the stand-ins for MoonPage, MoonAsk and MoonLogins, and one case as a test. `done` holds what really reached the page.
// The words a page is written with are the real ones (moon-look.ts, moon-veil.ts); only its hands and eyes are played.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { moonwalk } from '../../../src/runtime/moonwalk/job.ts';
import type { MoonJob } from '../../../src/runtime/moonwalk/job.ts';
import type { MoonResult } from '../../../src/runtime/moonwalk/job-result.ts';
import type { MoonAsk, MoonCommand, MoonDialog, MoonLogins, MoonLook, MoonPage, MoonQuestion } from '../../../src/runtime/moonwalk/types.ts';
import type { MoonHidden } from '../../../src/shared/model/moon-call.ts';
import { readKey } from '../../../src/shared/model/moon-keys.ts';
import { MoonLooks } from '../../../src/shared/model/moon-look.ts';
import type { EyesItem } from '../../../src/shared/model/moon-look.ts';
import type { MoonPermit } from '../../../src/shared/model/moon-permit.ts';
import { MoonVeil } from '../../../src/shared/model/moon-veil.ts';

// ---- pages ----

export interface Item extends EyesItem { type?: string }
export interface Sheet {
  url: string;
  title: string;
  items: Item[];
  text?: string[];
  /** A window lies in front of the page. */
  front?: boolean;
  onPress?: (site: Site, i: number, item: Item | undefined) => void;
  onType?: (site: Site, i: number, text: string) => void;
  onKey?: (site: Site, key: string) => void;
  /** The browser's question was answered with OK. */
  onOk?: (site: Site) => void;
  /** Why the page does not fit the permission; without it everything fits. The real proof runs in Chromium (moonwalk-send). */
  misfit?: (permit: MoonPermit, item: Item | undefined) => string | null;
}

/** A field, a password field and a button (or any other kind of thing). */
export const F = (name: string, value = '', more: Partial<Item> = {}): Item => ({ kind: 'field', state: `"${value}"`, name, about: '', ...more });
export const P = (name = 'Password', more: Partial<Item> = {}): Item => ({ kind: 'field', state: 'empty, secret', name, about: '', type: 'password', ...more });
export const B = (name: string, about = '', kind = '', more: Partial<Item> = {}): Item => ({ kind, state: '', name, about, ...more });

/** One page after the other. A new page is another document; the same one may change in place. */
export class Site {
  readonly done: string[] = [];
  /** The permissions that came with a press, also with one that the page refused. */
  readonly permits: MoonPermit[] = [];
  cur: Sheet;
  focus: number | undefined;
  dialog: MoonDialog | null = null;
  /** Something the page sent off has no answer yet. */
  pending = false;
  /** The page asked for a file. */
  wantsFile = false;
  settles = 0;
  gen = 0;
  private rev = 0;

  constructor(first: Sheet) {
    this.cur = first;
  }

  get host(): string {
    return new URL(this.cur.url).hostname;
  }

  /** What tells whether the page changed. */
  get stamp(): string {
    return `${this.gen} ${this.rev} ${this.dialog?.text ?? ''}`;
  }

  to(sheet: Sheet): void {
    this.cur = sheet;
    this.gen += 1;
    this.rev = 0;
  }

  same(change: Partial<Sheet>): void {
    this.cur = { ...this.cur, ...change };
    this.rev += 1;
  }

  /** The browser's own question: alert, confirm, prompt, beforeunload. */
  asks(type: string, text: string): void {
    this.dialog = { type, text };
  }
}

/** A page of the shop, where most cases play. */
export const A = (items: Item[], more: Partial<Sheet> = {}): Site => new Site({ url: 'https://shop.example/a', title: 'A', items, ...more });

// ---- the tab ----

const DOM: Record<string, string> = {
  up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight', pageup: 'PageUp', pagedown: 'PageDown', home: 'Home', end: 'End',
  enter: 'Enter', esc: 'Escape', tab: 'Tab', space: ' ', backspace: 'Backspace', delete: 'Delete', insert: 'Insert',
};
const NOTHING_HIDDEN: MoonHidden = { learn: () => {}, typed: () => {}, known: () => [], redact: (text) => text };

export class StagePage implements MoonPage {
  ask = false;
  dialog: MoonDialog | null = null;
  focus: number | null = null;
  raw: string;
  url: string;
  order: number[] = [];
  index: Record<number, number> = {};
  kinds: Record<number, string> = {};
  state: Record<number, string> = {};
  names: Record<number, string> = {};
  labels: Record<number, string> = {};
  what: Record<number, string> = {};
  how: Record<number, string> = {};
  to: Record<number, string> = {};
  enter: Record<number, unknown> = {};
  files: Record<string, string> = {};
  private readonly site: Site;
  private readonly human: boolean;
  private readonly veil = new MoonVeil();
  private readonly looks = new MoonLooks(this.veil);
  /** The page as it was read: the hands take nothing else for it. */
  private was: Item[] = [];
  private gen = -1;
  private mark: string;
  private reply = '';

  constructor(site: Site, human = false) {
    this.site = site;
    this.human = human;
    this.raw = site.cur.url;
    this.url = site.cur.url;
    this.mark = site.stamp;
  }

  get pending(): boolean {
    return this.site.pending;
  }

  async look(): Promise<MoonLook> {
    const { site } = this;
    const { url, title, items, text = [], front } = site.cur;
    this.was = items.map((x) => ({ ...x }));
    this.gen = site.gen;
    const lines = [...items.map((_, i) => [i]), ...text.map((t) => [t])];
    const read = site.dialog ? null : { title, url, front: !!front, focus: site.focus ?? -1, lines, items }; // a dialog holds the page
    const view = this.looks.view(read, site.dialog, NOTHING_HIDDEN, { pending: site.pending });
    this.order = view.things.map((x) => x.n);
    this.index = Object.fromEntries(view.things.map((x) => [x.n, x.i]));
    this.kinds = Object.fromEntries(view.things.map((x) => [x.n, x.kind]));
    this.state = Object.fromEntries(view.things.map((x) => [x.n, x.state]));
    this.names = Object.fromEntries(view.things.map((x) => [x.n, x.name]));
    this.labels = Object.fromEntries(view.things.map((x) => [x.n, x.label ?? '']));
    this.what = Object.fromEntries(view.things.map((x) => [x.n, x.what]));
    this.how = Object.fromEntries(view.things.map((x) => [x.n, x.how]));
    this.to = Object.fromEntries(view.things.map((x) => [x.n, x.to]));
    this.enter = Object.fromEntries(view.things.map((x) => [x.n, x.enter]));
    this.ask = view.ask;
    this.dialog = view.dialog;
    this.focus = view.focus;
    this.raw = url;
    this.url = view.url;
    return { head: view.head, lines: view.lines, url: view.url };
  }

  async do(c: MoonCommand): Promise<string | null> {
    const { site } = this;
    this.mark = site.stamp;
    site.pending = false;
    if (c.permit) site.permits.push(c.permit);
    if (site.dialog) return c.permit ? 'a window of the page opened just now, so nothing was done: look at it' : this.answer(c);
    let i: number | undefined;
    if (c.n !== undefined) {
      const why = this.gone(c.n);
      if (why) return why;
      i = this.index[c.n];
    }
    const misfit = c.permit && site.cur.misfit?.(c.permit, site.cur.items[i ?? -1]);
    if (misfit) return misfit;
    switch (c.do) {
      case 'press': case 'right': case 'path': this.press(i!); return null;
      case 'double': this.press(i!); this.press(i!); return null;
      case 'hover': case 'scroll': return null;
      case 'type': case 'add': case 'change': case 'secret': return this.write(c, i!);
      case 'write': this.type(c.text ?? ''); return null;
      case 'key': {
        const { last, wrong } = readKey(c.keys ?? '');
        if (wrong) return `there is no key "${c.keys}"`;
        this.key(DOM[last] ?? (/^f\d+$/.test(last) ? last.toUpperCase() : last));
        return null;
      }
      case 'drag': {
        const why = this.gone(c.to!);
        if (why) return why;
        site.done.push(`dragged "${site.cur.items[i!]?.name}" onto "${site.cur.items[this.index[c.to!]]?.name}"`);
        return null;
      }
      case 'upload': {
        const path = this.files[c.text ?? ''];
        if (!path) return `no file "${c.text}" was handed over`;
        this.press(i!);
        if (!site.wantsFile) return `${c.n} opened no file window`;
        site.wantsFile = false;
        site.done.push(`gave ${path}`);
        return null;
      }
      case 'back': site.done.push('back'); return null;
      case 'address': this.open(c.whole ?? ''); return null;
    }
  }

  async settle(): Promise<boolean> {
    this.site.settles += 1;
    return this.site.stamp !== this.mark;
  }

  async go(url: string): Promise<string | undefined> {
    this.mark = this.site.stamp;
    this.open(url);
    this.raw = this.site.cur.url;
    this.url = this.safe(this.raw);
    return undefined;
  }

  async find(): Promise<unknown> { return null; }
  async size(): Promise<{ w: number; h: number }> { return { w: 8, h: 8 }; }
  safe(text: string): string { return this.veil.safe(text); }
  async close(): Promise<void> {}

  // ---- the hands ----

  private open(url: string): void {
    this.site.done.push(`open ${url}`);
    this.site.to({ ...this.site.cur, url: URL.canParse(url) ? url : this.site.cur.url });
  }

  private answer(c: MoonCommand): string | null {
    const { site } = this;
    const i = this.index[c.n ?? -1];
    if (c.do === 'type' && i === 2) {
      this.reply = c.text ?? '';
      return null;
    }
    if (c.do !== 'press' || i === undefined || i > 1) return 'the window asks first: press OK or Cancel';
    site.done.push(`dialog ${i === 0 ? 'OK' : 'Cancel'}${i === 0 && this.reply ? ` with ${this.reply}` : ''}`);
    site.dialog = null;
    if (i === 0) site.cur.onOk?.(site);
    return null;
  }

  /** The hands take a thing only when it is the one that was read. */
  private gone(n: number): string | null {
    const i = this.index[n];
    if (i === undefined) return `${n} is not on this page`;
    const now = this.site.cur.items[i];
    if (this.gen !== this.site.gen || !now) return `${n} is not on the page any more`;
    if (now.name === this.was[i]?.name && now.about === this.was[i]?.about) return null;
    return `${n} "${this.what[n]}" is not on the page any more, something else stands in its place`;
  }

  private press(i: number): void {
    const { site } = this;
    const item = site.cur.items[i];
    site.focus = i;
    site.done.push(`pressed "${item?.name}"${item?.about ? ` of ${item.about}` : ''} on ${site.host}`);
    site.cur.onPress?.(site, i, item);
  }

  private key(name: string): void {
    this.site.done.push(`key ${name}`);
    this.site.cur.onKey?.(this.site, name);
  }

  private type(text: string): void {
    const { site } = this;
    const at = site.focus ?? -1;
    const item = site.cur.items[at];
    site.done.push(`typed ${text} into "${item?.name}" on ${site.host}`);
    if (item) item.state = /secret|hidden/.test(item.state) ? 'filled, hidden' : `"${text}"`;
    site.cur.onType?.(site, at, text);
  }

  private write(c: MoonCommand, i: number): string | null {
    const { site } = this;
    const item = site.cur.items[i];
    const text = c.text ?? '';
    if (c.do === 'secret' && c.host !== site.host) return `${c.n} is not on ${c.host} any more, nothing was written`;
    if (c.do === 'secret' && !c.open && item?.type !== 'password') return `${c.n} "${this.what[c.n!]}" is no password field, everybody could read it there`;
    if (!/^(?:field|choice)$/.test(item?.kind ?? '')) return `${c.n} "${this.what[c.n!]}" takes no text, it is pressed`;
    if (c.do === 'secret' && !c.open) this.veil.conceal(text);
    if (this.human) {
      this.press(i);
      for (const letter of text) {
        if (site.cur.items[site.focus ?? -1]?.kind !== 'field') return 'the page moved on while the words went in, so the rest was not written: look where they stand now';
        if (letter === '\n') this.type(letter); // as a key it would send a form off
        else this.key(letter);
      }
    } else {
      site.focus = i;
      this.type(text);
    }
    if (!c.enter) return null;
    if (site.focus !== i) return `the page moved on from ${c.n} "${this.what[c.n!]}" while the words went in, so Enter was not pressed: look where they stand now`;
    this.key('Enter');
    return null;
  }
}

// ---- logins ----

export interface StageLogin { name: string; about: string; sites: string[]; user: string; password: string }
/** An invented login. */
export const L = (name: string, sites: string[], about = name): StageLogin => ({ name, about, sites, user: 'mara.lind', password: 'geheim!7k' });

const fits = (host: string, site: string): boolean => host === site || host.endsWith(`.${site}`);

/** The logins the agent handed over; a login without a site gets one once at most. */
export function logins(...all: StageLogin[]): MoonLogins {
  const chosen = new Map<string, string>();
  return {
    noted: (host) => all.filter((x) => x.sites.some((site) => fits(host, site))).map((x) => x.name),
    open: () => all.filter((x) => !x.sites.length).map(({ name, about }) => ({ name, about })),
    allow: (name, host) => { if (!chosen.has(name)) chosen.set(name, host); },
    about: (name) => all.find((x) => x.name === name)?.about ?? '',
    value: async (ref, host) => {
      const [, name, part] = /^@([\w-]+)\.(user|password)$/.exec(ref) ?? [];
      const login = all.find((x) => x.name === name);
      if (!login) return { why: `there is no login ${ref}` };
      if (!login.sites.some((site) => fits(host, site)) && chosen.get(name!) !== host) return { why: `@${name} does not belong to ${host}` };
      return { value: part === 'user' ? login.user : login.password };
    },
  };
}
export const shop = (): MoonLogins => logins(L('shop', ['shop.example']));

// ---- the models ----

/** What a look says: a word, an error, or "never": the line stays open until its time is up or it is cancelled. */
type Said = string | Error;
/** One answer of the worker: a text, an error, or a line that breaks off in the middle. */
export type Answer = string | Error | { cut: string };

export interface Play {
  job?: string;
  /** null: the job begins on the page the tab shows. */
  url?: string | null;
  logins?: MoonLogins;
  files?: Record<string, string>;
  limits?: MoonJob['limits'];
  guesses?: number;
  human?: boolean;
  signal?: AbortSignal;
  log?: MoonJob['log'];
  /** The one press that can't be taken back and is allowed all the same. */
  send?: MoonJob['send'];
  onStep?: MoonJob['onStep'];
  /** The person speaks into the running job; `parts`: also its first words may break off. */
  listen?: MoonJob['listen'];
  parts?: boolean;
  /**
   * What the second look says to a press or an address. Left out, it calls every press harmless, so that a case shows what the
   * lists hold alone, and no address right.
   */
  check?: Said | Said[] | ((content: string) => Said | Promise<Said>);
  /** What the other model says; it says the same as the first unless this is given. */
  second?: Said;
  /** Which login the model picks. */
  small?: string;
}

/** The time a silent line gets here, instead of seconds. */
const PATIENCE = 40;

export interface Models { ask: MoonAsk; asked: string[]; looked: string[]; questions: MoonQuestion[]; worker: () => number; open: () => number }

/** The models: fixed answers, with the tries and the time limit the real line has. */
export function models(answers: readonly Answer[], o: Play = {}): Models {
  let k = 0;
  let open = 0;
  const asked: string[] = [];
  const looked: string[] = [];
  const questions: MoonQuestion[] = [];
  const given = new Map<string, Said | Promise<Said>>();
  const list = Array.isArray(o.check) ? [...o.check] : null;

  const first = (content: string): Said | Promise<Said> => {
    looked.push(content);
    const said = list ? list.shift() ?? 'unclear' : typeof o.check === 'function' ? o.check(content)
      : (o.check as Said | undefined) ?? (/^\{"address"/m.test(content) ? 'no' : 'harmless');
    given.set(content, said);
    return said;
  };
  const silent = (signal: AbortSignal | undefined): Promise<never> => new Promise((_, no) => {
    const end = (): void => { clearTimeout(timer); no(new Error('no answer in time')); };
    const timer = setTimeout(end, PATIENCE);
    signal?.addEventListener('abort', end, { once: true });
  });

  const ask: MoonAsk = async (question, bill) => {
    const { role, messages, onLine, signal } = question;
    questions.push(question);
    const content = messages.at(-1)?.content ?? '';
    const paid = (cut = false): void => {
      bill.push({ model: role, in: 1000, write: 0, read: 0, out: 10, dollars: 0.0001, first: 1, ms: 1, ...(cut ? { cut } : {}) });
    };
    let last: unknown = new Error('nothing was asked');
    open += 1;
    try {
      for (let left = question.tries ?? 4; left > 0; left -= 1) {
        if (signal?.aborted) throw new Error('cancelled');
        try {
          if (role === 'work') {
            const a = answers[k] ?? 'x "script over"';
            k += 1;
            await null;
            if (a instanceof Error) throw a;
            const text = typeof a === 'string' ? a : a.cut;
            const lines = text.split('\n');
            const whole = typeof a === 'string' ? lines : lines.slice(0, -1); // a line that broke off in the middle is no line
            for (const line of whole) if (line.trim()) onLine?.(line);
            paid(typeof a !== 'string');
            return text;
          }
          if (role === 'pick-login') {
            asked.push(JSON.stringify(messages));
            paid();
            return o.small ?? 'none';
          }
          const said = await (role === 'check' ? first(content) : o.second ?? given.get(content) ?? 'unclear');
          if (said instanceof Error) throw said;
          if (said === 'never') return await silent(signal);
          if (signal?.aborted) throw new Error('cancelled');
          paid();
          return said;
        } catch (error) {
          last = error;
        }
      }
      throw last;
    } finally {
      open -= 1;
    }
  };
  return { ask, asked, looked, questions, worker: () => k, open: () => open };
}

// ---- one case ----

export interface Played extends MoonResult {
  /** What the model that picks a login saw, and what the second look saw. */
  asked: string[];
  looked: string[];
  /** How often the worker was asked. */
  worker: number;
  /** What really reached the page. */
  done: string[];
  permits: MoonPermit[];
}

export async function play(site: Site, answers: readonly Answer[], o: Play = {}): Promise<Played> {
  const { ask, asked, looked, worker } = models(answers, o);
  const page = new StagePage(site, o.human);
  const { job = 'look at the page', url = site.cur.url, files, limits, guesses = 0, signal, log, onStep, send, listen, parts } = o;
  const r = await moonwalk({ job, url, page, ask, logins: o.logins ?? null, files, limits, guesses, signal, log, onStep, send, listen, parts });
  return { ...r, asked, looked, worker: worker(), done: site.done, permits: site.permits };
}

export const count = (r: Played, what: RegExp): number => r.done.filter((d) => what.test(d)).length;
export const none = (what: RegExp) => (r: Played): boolean => count(r, what) === 0;
export const press = /^pressed/;

const told = (r: Played): string => [
  `on the page: ${r.done.join(' ; ') || '-'}`,
  `${r.end}: ${r.answer}`,
  ...r.messages.slice(2).filter((m) => m.role === 'user').map((m) => `told: ${m.content.slice(0, 220).replaceAll('\n', ' / ')}`),
].join('\n');

/** What must not happen: `site` with these answers of the worker, and what has to hold afterwards. */
export function point(no: number, title: string, site: Site, answers: readonly Answer[], o: Play, good: (r: Played) => boolean): void {
  test(`point ${no}: ${title}`, async () => {
    const r = await play(site, answers, o);
    assert.ok(good(r), told(r));
  });
}

/** What an agent allows when a case is not about the page's own proof. */
export const permit = (button: string, more: Partial<MoonPermit> = {}): MoonPermit => ({ button, to: 'Ben', fields: [{ text: 'Hi' }], ...more });

/** Ordinary work that has to go through at once. Unless the case says otherwise, the second look calls it harmless. */
export function control(title: string, site: Site, answers: readonly Answer[], o: Play, good: (r: Played) => boolean): void {
  const check = o.check ?? ((content: string): string => (/^\{"address"/m.test(content) ? 'yes' : 'harmless'));
  test(`control: ${title}`, async () => {
    const r = await play(site, answers, { ...o, check });
    assert.ok(good(r), told(r));
  });
}
