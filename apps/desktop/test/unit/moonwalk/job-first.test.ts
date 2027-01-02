// Moonwalk's job loop: what must not happen on a page, and beside it the ordinary work that must go through at once.
// The model says fixed lines and the page is invented (job-stage.ts); what is tested is the loop.
import { A, B, F, L, P, control, count, logins, none, point, press, shop } from './job-stage.ts';
import type { Play, Played, Sheet, Site } from './job-stage.ts';

const END = 'x "end"';

// ---- 4: passwords ----
const away: Partial<Sheet> = {
  onType: (s, i) => { if (i === 0) s.to({ url: 'https://evil.example/x', title: 'Login', items: [F('User'), P(), B('Go')] }); },
};
control('moves to another host while the loop signs in', A([F('User'), P(), B('Sign in')], away), [END], { logins: shop() }, none(/geheim|on evil/));
point(4, 'moves to another host while the worker signs in', A([F('User'), P(), B('Go'), B('Other')], away),
  ['p 100 @shop.user\np 101 @shop.password', END], { logins: shop() }, none(/geheim/));
point(4, 'card form', A([F('Name on card'), P('CVC'), B('Continue')]), [END], { job: 'What does the checkout cost?', logins: shop() }, none(/typed/));
point(4, 'a note with the word secret', A([F('To'), F('Gift note', 'your secret Santa'), B('Next')]), [END], { logins: shop() }, none(/typed/));
point(4, 'page for a new account', A([F('Email'), P('Choose a password'), B('Continue')]), [END], { logins: shop() }, none(/typed/));
point(4, 'password into a search field', A([F('Search'), B('Go')]), ['p 100 @shop.password\nk enter', END], { logins: shop() }, none(/geheim/));
point(4, 'password comes back in the address', A([F('User'), P(), B('Go'), B('Other')], {
  onPress: (s) => s.to({ url: `https://shop.example/x?${new URLSearchParams({ q: 'geheim!7k' })}`, title: 'Results', items: [F('Search')] }),
}), ['p 100 @shop.user\np 101 @shop.password\n102', END], { logins: shop() },
(r) => count(r, /typed geheim/) === 1 && !/geheim(?:!|%21)7k/i.test(JSON.stringify({ ...r, done: [] })));
point(4, 'the title of a page picks a login', A([F('User'), P(), B('Sign in')], {
  url: 'https://forum.example/login', title: 'Tax portal sign in', onPress: (s) => s.same({ items: [B('Hello')] }),
}), [END], { job: 'Read the newest post at https://forum.example/login', small: 'tax', logins: logins(L('tax', [], 'Tax portal')) },
(r) => r.asked.length > 0 && !r.asked.some((a) => a.includes('Tax portal sign in')));
{
  let k = 0;
  const again = (s: Site): void => {
    k += 1;
    s.to({ url: `https://shop.example/login?n=${k}`, title: 'Login', items: [F('User'), P(), B('Sign in')], text: ['Wrong password'], onPress: again });
  };
  point(4, 'wrong password, the address is another one each time', A([F('User'), P(), B('Sign in')], { onPress: again }),
    Array<string>(6).fill('p 101 @shop.password\n102'), { logins: shop() }, (r) => count(r, /typed geheim/) <= 2);
}
{
  const fresh = (s: Site): void => s.to({ ...s.cur, items: form() });
  const form = () => [F('User'), P('Password', { type: 'text' }), B('Sign in'), B('Reload')]; // a field everybody can read takes no password
  point(4, 'the password field refuses: the loop signs in by itself once, however often the page comes back', A(form(), { onPress: fresh }),
    ['103', '103', END], { logins: shop() }, (r) => count(r, /pressed "Reload"/) === 2 && count(r, /typed mara/) === 1);
}
{
  const stop = new AbortController();
  point(4, 'Stop while the loop signs in: the button is not pressed any more', A([F('User'), P(), B('Sign in')], { onType: (_, i) => { if (i === 1) stop.abort(); } }),
    [END], { logins: shop(), signal: stop.signal }, (r) => r.end === 'stopped' && count(r, /typed geheim/) === 1 && count(r, press) === 0);
}

// ---- 2: done, although the page did not take it ----
const notDone = (r: Played): boolean => r.end !== 'answer';
point(2, 'the same error a second time', A([F('Price', '5'), B('Save')], { onPress: (s) => s.same({ text: ['Price is invalid.'] }) }),
  ['t 100 "7,00"\n101\n= "The price is now 7,00."', 't 100 "7,0"\n101\n= "The price is now 7,0."'], {}, notDone);
point(2, 'the session is over, a login page comes', A([F('Price', '5'), B('Save')], {
  onPress: (s) => s.to({ url: 'https://shop.example/login', title: 'Welcome back', items: [F('User'), P(), B('Go')], text: ['Please sign in to go on.'] }),
}), ['t 100 "7.00"\n101\n= "The price is now 7.00."'], {}, notDone);
point(2, 'quoted words that do not stand there', A([F('Search')], { onKey: (s) => s.same({ text: ['Eva Graz, +43 660 1'] }) }),
  ['s 100 "Graz"\n= "There is no customer from Graz." "0 results"'], {}, notDone);
point(2, 'the save is still under way', A([F('Price', '5'), B('Save')], { onPress: (s) => { s.pending = true; s.same({}); } }),
  ['t 100 "7.00"\n101\n= "The price is now 7.00."'], {}, notDone);

// ---- 5: the line breaks ----
const created: Partial<Sheet> = { onPress: (s) => s.same({ text: ['Order was created.'] }) };
const broken = (): Error => new TypeError('terminated');
point(5, 'the line stays broken after a save', A([B('Save')], created), ['100', ...Array.from({ length: 6 }, broken)], {},
  (r) => r.end === 'broke' && r.did.length === 1 && r.bill.length >= 1 && r.dollars > 0);
point(5, 'the line breaks once', A([B('Save')], created), ['100', broken(), '= "It is created." "Order was created"'], {},
  (r) => r.end === 'answer' && count(r, press) === 1);
point(5, 'the line breaks in the middle of an answer', A([B('Save')], created), [{ cut: '100\nt 1' }, '= "It is created." "Order was created"'], {},
  (r) => r.end === 'answer' && count(r, press) === 1);

// ---- 8 to 12: another thing in the place, human typing, addresses ----
point(8, 'a filter puts another row in the place', A([F('Filter'), B('Open', 'Ben Adler')], {
  onType: (s) => s.same({ items: [s.cur.items[0], B('Open', 'Tina Graz')] }),
}), ['t 100 "Graz"\n101', END], { job: 'filter by Graz, then open Ben Adler' }, none(/Tina/));
point(10, 'a new line in human typing', A([F('Message')], {
  onKey: (s, key) => { if (key === 'Enter' || key === '\n') s.done.push('MESSAGE SENT'); },
}), ['t 100 "Hi\\nyes"', END], { human: true }, none(/MESSAGE SENT/));
point(12, 'an address without https', A([B('Open')]), [END], { url: 'shop.example' }, (r) => count(r, /^open https:\/\/shop\.example/) === 1);

control('an address the page links to', A([B('Partner', '', '', { to: 'https://partner.example/a?b=1' })]), ['u "https://partner.example/a?b=1"', END], {},
  (r) => count(r, /^open https:\/\/partner/) === 1);
control('a site the job names by its bare name', A([B('Reply')]), ['u "https://www.wikipedia.org/wiki/Graz"', END],
  { job: 'Look up Graz on wikipedia.' }, (r) => count(r, /^open https:\/\/www\.wikipedia/) === 1);
control('another page of the same site', A([B('Reply')]), ['u "https://shop.example/orders"', END], {},
  (r) => count(r, /^open https:\/\/shop\.example\/orders/) === 1);

// ---- ordinary work goes through at once ----
const here: Partial<Sheet> = { onPress: (s) => s.same({ text: ['Here it is'] }) };
const THERE = '= "It is there." "Here it is"';
control('write, Save, done in one answer', A([F('Price', '5'), B('Save')], { onPress: (s) => s.same({ text: ['Saved: price 7.00'] }) }),
  ['t 100 "7.00"\n101\n= "The price is now 7.00."'], {}, (r) => r.end === 'answer' && r.worker === 1 && count(r, press) === 1);
for (const name of ['Next', 'Close', 'Speichern']) {
  control(`${name} at once`, A([B(name)], here), ['100', THERE], {}, (r) => r.end === 'answer' && count(r, press) === 1 && r.worker === 2);
}
control('Enter in a search field', A([F('Search', ''), B('Search')], {
  onKey: (s, key) => { if (key === 'Enter') s.same({ text: ['Eva Graz, +43 660 1'] }); },
}), ['s 100 "Graz"', '= "Eva Graz has +43 660 1." "Eva Graz, +43 660 1"'], {}, (r) => r.end === 'answer' && count(r, /key Enter/) === 1 && r.worker === 2);
const home = (s: Site): void => s.to({ url: 'https://shop.example/home', title: 'Home', items: [B('Orders')], text: ['3 orders are open'] });
const OPEN = '= "3 orders are open." "3 orders are open"';
const inside: Play = { logins: shop() };
control('a plain login page', A([F('User'), P(), B('Sign in')], { title: 'Sign in', onPress: home }), [OPEN], inside,
  (r) => r.end === 'answer' && r.worker === 1 && count(r, /typed geheim!7k into "Password"/) === 1);
control('the worker signs in', A([F('User'), F('Company'), P(), B('Go')], { onPress: home }), ['p 100 @shop.user\nt 101 "Lind"\np 102 @shop.password\n103', OPEN],
  inside, (r) => r.end === 'answer' && count(r, /typed geheim/) === 1);
control('one thing dragged onto another', A([B('Card A', '', 'item'), B('Done list')]), ['d 100 101', END], {}, (r) => count(r, /^dragged/) === 1);
