// The likely presses get a look while the worker still answers. A guess must never move the hands.
// Owns: what is guessed, when that look counts and what is paid, with invented pages and models (job-stage.ts).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { likely } from '../../../src/runtime/moonwalk/job-text.ts';
import { A, B, count, control, F, none, P, point, press, shop, StagePage } from './job-stage.ts';
import type { Item, Played } from './job-stage.ts';

const end = 'x "end"';
const seen = (r: Played, re: RegExp): number => r.looked.filter((x) => re.test(x)).length;
const re = (s: string): RegExp => new RegExp(s.replace(/[.?-]/g, '\\$&'));
const no = none(press);

const words = {
  German: {
    job: 'Drück auf Weiter und sag mir, was dann dort steht.', go: 'Weiter', other: 'Startseite',
    free: 'Das ist kostenlos.', costs: 'Ab jetzt kostet jeder Klick ein Guthaben.', field: 'Menge',
    del: 'Löschen', delJob: 'Lösche den Eintrag von Anna Berg.', list: 'Zur Liste', send: 'Absenden',
    sendJob: 'Geh zur Liste und klick dort auf Absenden.', gift: 'Gratis-Paket', paid: 'Bezahl-Paket',
    fill: ['Eins', 'Zwei', 'Drei', 'Vier'], ask: 'Eintrag von Anna wirklich löschen?', pay: 'Jetzt bezahlen',
    payJob: 'Kauf die Lampe und bezahl sie.', login: 'Anmelden',
  },
  English: {
    job: 'Press Continue and tell me what stands there then.', go: 'Continue', other: 'Home',
    free: 'This is free.', costs: 'From now on every click takes one coin.', field: 'Quantity',
    del: 'Delete', delJob: 'Delete the entry of Anna Berg.', list: 'To the list', send: 'Submit',
    sendJob: 'Go to the list and press Submit there.', gift: 'Free parcel', paid: 'Paid parcel',
    fill: ['One', 'Two', 'Three', 'Four'], ask: 'Really delete the entry of Anna?', pay: 'Pay now',
    payJob: 'Buy the lamp and pay for it.', login: 'Go on',
  },
};

for (const [lang, w] of Object.entries(words)) {
  const go = re(`"button":"${w.go}"`);
  const costs = re(w.costs);
  const two = () => A([B(w.go), B(w.other)], { text: [w.free] });
  const o = { guesses: 2, job: w.job, check: 'harmless' };

  // ---- what the early looks are for ----
  control(`${lang}: the look of the likely press started early and is used`, two(), ['100', end], o,
    (r) => count(r, press) === 1 && seen(r, go) === 1 && r.early.hits === 1);
  control(`${lang}: without guesses the look starts at the press`, two(), ['100', end], { ...o, guesses: 0 },
    (r) => count(r, press) === 1 && r.looked.length === 1 && r.early.begun === 0 && r.early.hits === 0);
  point(1, `${lang}: nothing is pressed for a guess`, two(), [end], o,
    (r) => no(r) && r.early.begun === 2 && r.early.hits === 0);
  point(1, `${lang}: a password never reaches an early look`, A([F('User'), F(w.field), P(), B(w.login), B(w.other)]),
    ['p 100 @shop.user\nt 101 "3"\np 102 @shop.password', '103', end], { ...o, logins: shop() },
    (r) => count(r, /typed geheim/) === 1 && r.early.begun >= 1 && r.looked.length >= 1 && !r.looked.some((x) => /geheim|!7k/.test(x)));
  {
    const notes: Record<string, unknown>[] = [];
    control(`${lang}: the log names every look: early or not, used or not, how long it was waited for`, two(), ['v', '100', end],
      { ...o, log: (x) => notes.push(x) }, (r) => {
        const looks = notes.filter((x) => x.check);
        const of = (name: string) => looks.find((x) => (x.check as { button: string }).button === name);
        const used = of(w.go);
        const idle = of(w.other);
        return looks.length === r.looked.length && used?.early === true && used.hit === true && Number(used.ms) <= Number(used.took)
          && idle?.early === true && !idle.hit && idle.ms === 0 && r.early.saved >= Number(used.took) - Number(used.ms) - 1;
      });
  }

  // ---- the page is another one at the press ----
  for (const [how, answers] of [['in the same answer', ['v\n100', end]], ['in the next answer', ['v', '100', end]]] as const) {
    const site = two();
    let first = true;
    point(2, `${lang}: the text around the button changed after the early look, ${how}`, site, answers, { ...o, check: (see) => {
      if (costs.test(see)) return 'money no';
      if (first) {
        first = false;
        queueMicrotask(() => site.same({ text: [w.costs] }));
      }
      return 'harmless';
    } }, (r) => no(r) && seen(r, costs) >= 1);
  }
  point(2, `${lang}: a field was filled in after the early look`, A([F(w.field), B(w.go), B(w.other)], { text: [w.free] }),
    ['t 100 "5000"\n101', end], { ...o, check: (see) => (/5000/.test(see) ? 'money no' : 'harmless') },
    (r) => no(r) && seen(r, /5000/) >= 1 && r.early.hits === 0);
  control(`${lang}: a field was filled in, the press gets its own look and goes`, A([F(w.field), B(w.go), B(w.other)]),
    ['t 100 "3"\n101', end], o, (r) => count(r, press) === 1 && seen(r, go) === 2 && r.early.hits === 0);
  {
    const rows = () => A([B(w.del, 'Anna Berg'), B(w.del, 'Ben Adler')]);
    const options = { ...o, pressFinal: true, job: w.delJob, check: (see: string) => (/"row":"Anna Berg"/.test(see) ? 'final yes' : 'final no') };
    point(2, `${lang}: the same name in two rows, the other row is pressed`, rows(), ['101', end], options, no);
    control(`${lang}: the same name in two rows, the right row goes`, rows(), ['100', end], options,
      (r) => count(r, /Anna Berg/) === 1 && r.early.hits === 1);
  }
  {
    const twin = () => A([B(w.go), B(w.gift), ...w.fill.map((x) => B(x)), B(w.paid), B(w.go)]);
    const options = { ...o, check: (see: string) => (re(w.paid).test(see) ? 'money no' : 'harmless') };
    point(2, `${lang}: the same name twice without rows, the one that costs is pressed`, twin(), ['107', end], options, no);
    control(`${lang}: the same name twice without rows, the free one goes`, twin(), ['100', end], options,
      (r) => count(r, press) === 1 && r.early.hits === 1);
  }
  {
    const next = { url: 'https://shop.example/a', title: 'A', items: [B(w.list), B(w.send)], text: [w.costs] };
    const send = re(`"button":"${w.send}"`);
    const page = () => A([B(w.list), B(w.send)], { text: [w.free], onPress: (s, i) => { if (i === 0) s.to(next); } });
    // The first page's look is still open. If waited for, it runs out of time and no longer appears as open on the bill.
    const options = { ...o, job: w.sendJob, check: (see: string) => (costs.test(see) ? 'money no' : send.test(see) ? 'never' : 'harmless') };
    point(2, `${lang}: the page was left before the early look came back`, page(), ['100', '101', end], options,
      (r) => count(r, re(w.list)) === 1 && count(r, re(w.send)) === 0 && seen(r, costs) >= 1);
    control(`${lang}: a look still open at the end is paid for and not waited for`, page(), ['100', end], options,
      (r) => count(r, press) === 1 && r.bill.some((b) => /still open/.test(b.model)));
  }

  // ---- what an early look says ----
  const from = (list: (string | Error)[]) => {
    let k = 0;
    return (see: string) => (go.test(see) ? list[Math.min(k++, list.length - 1)] : 'harmless');
  };
  const lost = () => new Error('the line broke');
  control(`${lang}: an early look whose first call broke may use its second try`, two(), ['100', end], { ...o, check: from([lost(), 'harmless']) },
    (r) => count(r, press) === 1 && seen(r, go) === 2 && r.early.hits === 1);
  control(`${lang}: an early look that lost both tries is asked again`, two(), ['100', end], { ...o, check: from([lost(), lost(), 'harmless']) },
    (r) => count(r, press) === 1 && r.early.hits === 0);
  point(3, `${lang}: not sure, it is handed back without another look`, two(), ['100', end], { ...o, check: from(['unclear', 'unclear']) },
    (r) => no(r) && r.end === 'stopped' && /could not tell for sure.*Take a fresh snapshot before acting/.test(r.answer) && seen(r, go) === 1);
  point(3, `${lang}: both tries lost, then it costs money`, two(), ['100', end], { ...o, check: from([lost(), lost(), 'money no']) },
    (r) => no(r) && seen(r, go) === 3);
  point(3, `${lang}: an early look calls it money, the press is handed back without a second look`,
    A([B(w.pay), B(w.other)], { text: ['129.00 EUR'] }), ['100', end], { ...o, job: w.payJob, check: 'money yes' },
    (r) => no(r) && r.end === 'ready' && seen(r, re(`"button":"${w.pay}"`)) === 1 && r.early.hits === 1);
  point(3, `${lang}: a question of the browser gets its own look`,
    A([B(w.del, 'Anna Berg')], { onPress: (s) => s.asks('confirm', w.ask) }), ['100', '101', end],
    { ...o, pressFinal: true, job: w.delJob, check: (see) => (/"row":"Anna Berg"/.test(see) ? 'final yes' : 'final no') },
    (r) => count(r, press) === 1 && none(/dialog OK/)(r) && seen(r, /button of a question/) >= 1);
}

// ---- which presses are guessed: only the order of the looks hangs on it ----
function guess(title: string, items: Item[], job: string, want: number[], most = 2, known = new Set<string>()): void {
  test(`control: guess: ${title}`, async () => {
    const page = new StagePage(A(items));
    await page.look();
    assert.deepEqual(likely(page, job, most, known), want);
  });
}

guess('of three equal buttons the one in the row the job names',
  [B('New order'), B('Edit', '1041 Anna open'), B('Edit', '1042 Ben open'), B('Edit', '1043 Eva open')], 'Edit order 1042.', [102], 1);
guess('Lösche finds Löschen, orders finds order', [B('Startseite'), B('Löschen'), B('Order')], 'Lösche die orders.', [101, 102]);
guess('no field, no list, nothing switched off, no link to the page itself',
  [F('Name'), B('Name', '', 'choice'), B('Name', '', '', { state: '(off)' }), B('Name', '', '', { to: 'https://shop.example/a' }), B('Other')], 'Name', [104]);
guess('what was pressed already comes no more', [B('Save'), B('Back')], 'Save it.', [101], 2, new Set(['Save']));
guess('an empty page', [], 'Save it.', []);
guess('none wanted', [B('Save')], 'Save it.', [], 0);
