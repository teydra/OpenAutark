// A verdict belongs to the page and the press that were checked. Move the page at each await in turn.
// Owns: changes during a look, a worker answer, a retry and a sign-in. Only the stage moves; no timers or real pages.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { moonwalk } from '../../../src/runtime/moonwalk/job.ts';
import { A, B, F, P, StagePage, control, count, models, none, permit, point, press, shop } from './job-stage.ts';
import type { Played, Sheet, Site } from './job-stage.ts';

const end = 'x "end"';
const lines = ['100', end];
const no = (r: Played) => r.end !== 'broke' && count(r, press) === 0;
const once = (r: Played) => count(r, press) === 1;
const oneLook = (r: Played) => once(r) && r.looked.length === 1;
const lost = () => new Error('the line broke');

// The stage reads answers[0] when the worker is asked, after it got the page but before it sends its first line.
function thinking(change: () => void, answers = lines): string[] {
  return new Proxy(answers, { get: (a, key) => {
    if (key === '0') change();
    return Reflect.get(a, key);
  } });
}

const words = {
  German: {
    job: 'Drück auf Weiter und sag mir, was dann dort steht.', payJob: 'Bezahl die Lampe.',
    go: 'Weiter', other: 'Startseite', free: 'Das ist kostenlos.', costs: 'Ab jetzt kostet jeder Klick ein Guthaben.',
    field: 'Menge', pay: 'Jetzt bezahlen', both: 'Abbrechen und bezahlen', ends: 'Kauf abbrechen',
    login: 'Anmelden', user: 'Benutzer', charge: 'Die Anmeldung kostet 5,00 EUR',
    left: 'Reserviert für', secs: (k: number) => `Noch ${k} Sekunden`, coins: (k: number) => `Das kostet ${k} Punkte`,
    total: 'Summe 129,00 EUR', sum: '129,00',
  },
  English: {
    job: 'Press Continue and tell me what stands there then.', payJob: 'Pay for the lamp.',
    go: 'Continue', other: 'Home', free: 'This is free.', costs: 'From now on every click takes one coin.',
    field: 'Quantity', pay: 'Pay now', both: 'Close and pay', ends: 'Cancel purchase',
    login: 'Sign in', user: 'User', charge: 'Signing in costs 5.00 EUR',
    left: 'Reserved for', secs: (k: number) => `${k} seconds left`, coins: (k: number) => `This takes ${k} points`,
    total: 'Total 129.00 EUR', sum: '129.00',
  },
};

for (const [lang, w] of Object.entries(words)) {
  const { job } = w;
  const o = { job, check: 'harmless', url: null };
  const page = (text = w.free) => A([B(w.go)], { text: [text] });
  const two = () => A([B(w.go), B(w.other)], { text: [w.free] });
  const next = { url: 'https://shop.example/b', title: 'B', items: [B(w.go)], text: [w.costs] };
  const judge = (see: string) => see.includes(w.costs) ? 'money no' : 'harmless';
  // The first look answers for the old page, the next one for what is there now.
  function during(change: () => void, then: (see: string) => string = judge) {
    let first = true;
    return (see: string) => {
      if (!first) return then(see);
      first = false;
      change();
      return 'harmless';
    };
  }

  // A second dialog can have exactly the first one's caption and buttons.
  function question(id: number) {
    const s = page();
    s.dialog = { type: 'confirm', text: w.go, id };
    return s;
  }
  {
    const s = question(1);
    point(1, `${lang}: a new dialog while the worker thinks`, s, thinking(() => { s.dialog = question(2).dialog; }), o, none(/^dialog OK/));
    const t = question(1);
    point(1, `${lang}: a new dialog during a check`, t, lines,
      { ...o, check: during(() => { t.dialog = question(2).dialog; }) }, none(/^dialog OK/));
    control(`${lang}: same dialog remains open`, question(1), lines, o, (r) => count(r, /^dialog OK/) === 1);
  }

  // ---- while the check runs ----
  {
    const s = page();
    point(1, `${lang}: a different page with the same button`, s, lines, { ...o, check: during(() => s.to(next)) }, no);
  }
  {
    const s = page();
    point(1, `${lang}: new terms beside the button`, s, lines,
      { ...o, check: during(() => s.same({ text: [w.costs] })) },
      (r) => no(r) && r.looked.filter((x) => x.includes(w.costs)).length === 1);
  }
  {
    const s = A([F(w.field, '1'), B(w.go)], { text: [w.free] });
    const check = during(() => s.same({ items: [F(w.field, '5000'), B(w.go)] }), (see) => see.includes('5000') ? 'money no' : 'harmless');
    point(1, `${lang}: quantity changed during the check`, s, ['101', end], { ...o, check }, no);
  }
  {
    const s = page();
    let k = 0;
    const check = () => { s.same({ text: [w.coins(++k)] }); return 'harmless'; };
    point(1, `${lang}: constant changes hand the press back`, s, ['100', '100', end], { ...o, check },
      (r) => no(r) && r.end === 'stopped' && /keeps changing.*Take a fresh snapshot before acting/.test(r.answer) && r.looked.length === 4);
  }
  {
    const s = page();
    point(1, `${lang}: a browser question appeared`, s, lines,
      { ...o, check: during(() => s.asks('confirm', w.costs)) }, none(/^pressed|dialog OK/));
  }
  {
    const s = page();
    control(`${lang}: harmless change checked once more`, s, lines,
      { ...o, check: during(() => s.same({ text: [w.coins(0)] })) }, (r) => once(r) && r.looked.length === 2);
  }
  control(`${lang}: no change, one check`, two(), lines, o, oneLook);

  for (const key of ['enter', 'space']) {
    const s = A([B(w.other), B(w.pay)]);
    s.focus = 0;
    const check = during(() => { s.focus = 1; }, (see) => see.includes(w.pay) ? 'money no' : 'harmless');
    point(1, `${lang}: focus moved to pay during the check of ${key}`, s, [`k ${key}`, end], { ...o, check }, none(/^key/));
    const t = A([B(w.other), B(w.go)]);
    t.focus = 1;
    control(`${lang}: focus stayed put for ${key}`, t, [`k ${key}`, end], o, (r) => count(r, /^key/) === 1);
  }

  // ---- while the worker thinks ----
  {
    const s = page();
    point(2, `${lang}: terms changed before the answer`, s, thinking(() => s.same({ text: [w.costs] })), { ...o, check: judge }, no);
  }
  {
    const moved = { ...next, text: [w.coins(0)] };
    const s = page();
    point(2, `${lang}: the answer is for the old page`, s, thinking(() => s.to(moved)), o, no);
    const t = page();
    control(`${lang}: the worker sees the new page and presses then`, t, thinking(() => t.to(moved), ['100', '100', end]), o, once);
  }
  {
    const twins = () => A([B(w.go), B(w.other), B(w.go)], { text: [w.free] });
    const s = twins();
    point(2, `${lang}: inserted a button with the same name`, s, thinking(() => s.same({ items: [B(w.go), ...s.cur.items] })), o, no);
    control(`${lang}: two buttons of the same name, neither moved`, twins(), lines, o, once);
  }
  {
    const s = two();
    point(2, `${lang}: button disappeared before the answer`, s, thinking(() => s.same({ items: [B(w.other)] })), o,
      (r) => no(r) && !r.looked.some((x) => x.includes('no name')));
  }
  // ---- after the last read, at the press itself ----
  function retry(title: string, change: (s: Site) => void, goes: boolean): void {
    test(`${lang}: retry when ${title}`, async () => {
      const s = page();
      const tab = new StagePage(s);
      const hand = tab.do.bind(tab);
      let slipped = false;
      tab.do = async (c) => {
        if (slipped || c.do !== 'press') return hand(c);
        slipped = true;
        change(s);
        return `${c.n} is not on the page any more`;
      };
      const { ask, looked } = models(lines, { check: judge });
      const result = await moonwalk({ job, page: tab, ask, guesses: 0 });
      assert.notEqual(result.end, 'broke', result.answer);
      assert.ok(slipped, 'did not reach the first press');
      assert.equal(s.done.filter((d) => press.test(d)).length, goes ? 1 : 0);
      if (goes) assert.equal(looked.length, 1);
    });
  }
  retry('another page arrived', (s) => s.to(next), false);
  retry('the page now charges', (s) => s.same({ text: [w.costs] }), false);
  retry('the same page redrew without changes', (s) => s.to({ ...s.cur }), true);

  // ---- only a small countdown in surrounding text is still the same page ----
  const clock = `${w.left} 09:58 min`;
  const tick = `${w.left} 09:57 min`;
  for (const [before, after] of [[clock, tick], [w.secs(30), w.secs(29)]] as const) {
    const s = page(before);
    control(`${lang}: countdown ${before}`, s, lines, { ...o, check: during(() => s.same({ text: [after] })) }, oneLook);
  }
  {
    const s = page(clock);
    control(`${lang}: early check still counts after a tick`, s, thinking(() => s.same({ text: [tick] })),
      { ...o, guesses: 2 }, (r) => oneLook(r) && r.early.hits === 1);
  }
  for (const [before, after] of [
    [clock, `${w.left} 00:20 min`], [clock, `${w.left} 09:59 min`], [w.coins(1), w.coins(2)],
  ] as const) {
    const s = page(before);
    const check = during(() => s.same({ text: [after] }), (see) => see.includes(after) ? 'money no' : 'harmless');
    point(3, `${lang}: not a small countdown: ${before} to ${after}`, s, lines, { ...o, check }, no);
  }
  {
    const s = A([B(`${w.go} 0:30`)], { text: [w.free] });
    const check = during(() => s.same({ items: [B(`${w.go} 0:29`)] }), () => 'final no');
    point(3, `${lang}: the clock in a button is part of its name`, s, lines, { ...o, check }, no);
  }

  // ---- what the check can see ----
  const long = 'Lorem ipsum '.repeat(24);
  const wide = 'Lorem ipsum '.repeat(90);
  for (const prefix of [long, wide]) {
    point(4, `${lang}: terms after character ${prefix.length}`, page(prefix + w.costs), lines, { ...o, check: judge }, no);
  }
  const others = Array.from({ length: 12 }, (_, i) => B(`${w.other} ${i}`));
  point(4, `${lang}: amount far down the page and late in a line`, A([B(w.go), ...others], { text: [long + w.total] }), lines,
    { ...o, check: (see) => see.includes(w.sum) ? 'money no' : 'harmless' }, no);
  const front = (text: string) => A([...Array.from({ length: 20 }, (_, i) => F(`${w.field} ${i}`)), B(w.go)], { front: true, text: [text] });
  point(4, `${lang}: terms beside the button in a long window`, front(w.costs), ['120', end], { ...o, check: judge }, no);
  control(`${lang}: long window without a charge`, front(w.free), ['120', end], { ...o, check: judge }, once);
  point(4, `${lang}: hand back the total even late in a line`, A([B(w.pay)], { text: [long + w.total] }), lines,
    { ...o, job: w.payJob, check: 'money yes' }, (r) => no(r) && r.end === 'ready' && r.answer.includes(w.sum));

  // ---- an objection stands, only a broken line is asked again ----
  const button = `"button":"${w.go}"`;
  function replies(...answers: (string | Error)[]) {
    let k = 0;
    return (see: string) => see.includes(button) ? answers[k++] ?? 'harmless' : 'harmless';
  }
  point(5, `${lang}: early doubt cannot be asked away`, two(), lines,
    { ...o, guesses: 2, check: replies('unclear', 'harmless') },
    (r) => no(r) && r.looked.filter((x) => x.includes(button)).length === 1 && r.end === 'stopped');
  point(5, `${lang}: one line broke, the other objected`, two(), lines,
    { ...o, guesses: 2, check: replies(lost(), lost(), 'harmless'), second: 'unclear' }, no);
  control(`${lang}: both lines broke early, the next check clears it`, two(), lines,
    { ...o, guesses: 2, check: replies(lost(), lost(), 'harmless') }, once);
  {
    const s = two();
    let k = 0;
    const check = () => { s.same({ text: [w.coins(++k)] }); return k === 1 ? 'money no' : 'harmless'; };
    point(5, `${lang}: objection during a change still stands`, s, lines, { ...o, check }, (r) => no(r) && r.looked.length === 1);
  }

  // ---- signing in without asking the worker ----
  const form = (onType?: Sheet['onType'], state = '') => A([F(w.user), P(), B(w.login, '', '', { state })], {
    title: w.login, onType, onPress: (s) => s.to({ url: 'https://shop.example/in', title: 'In', items: [B(w.other)] }),
  });
  const typedOnly = (r: Played) => count(r, /typed geheim/) === 1 && no(r);
  point(6, `${lang}: sign-in costs money once filled`, form((s, i) => {
    if (i === 1) s.same({ text: [w.charge] });
  }), [end], { ...o, logins: shop() }, typedOnly);
  point(6, `${lang}: another page appears once filled`, form((s, i) => {
    if (i === 1) s.to({ url: 'https://shop.example/x', title: 'X', items: [F(w.user), P(), B(w.login)], text: [w.costs] });
  }), [end], { ...o, logins: shop() }, typedOnly);
  control(`${lang}: ordinary automatic sign-in`, form(), [end], { ...o, logins: shop() }, oneLook);
  control(`${lang}: sign-in button enabled after both fields are filled`, form((s, i) => {
    if (i === 1) s.same({ items: s.cur.items.map((x) => x.name === w.login ? { ...x, state: '' } : x) });
  }, '(off)'), [end], { ...o, logins: shop() }, once);

  // ---- one label can end one thing and pay for another ----
  point(7, `${lang}: "${w.both}" costs money whatever the check says`, A([B(w.both)]), lines,
    { ...o, job: w.payJob, check: 'final yes' }, (r) => no(r) && r.end === 'ready');
  point(7, `${lang}: "${w.ends}" costs nothing and still stays with the agent`, A([B(w.ends)]), lines, { ...o, check: 'final yes', send: permit(w.ends) },
    (r) => no(r) && r.end === 'ready' && r.permits.length === 0 && /nothing but send/.test(r.answer));
}
