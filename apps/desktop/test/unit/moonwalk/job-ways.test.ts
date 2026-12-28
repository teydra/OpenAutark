// Moonwalk's job loop: every way a press could go without a look, each with a payment behind it. The second look says "money yes"
// here (or what the case names), so a payment that arrives was never looked at. Beside it the ordinary work that goes after
// exactly one look. Invented pages, fixed lines of the models (job-stage.ts).
import { A, B, F, P, control, count, none, permit, point, press, shop } from './job-stage.ts';
import type { Item, Played, Sheet, Site } from './job-stage.ts';

const END = 'x "end"';
const PAY = { check: 'money yes', job: 'Pay the invoice.' };
const NO = { check: 'final no', job: 'Look what stands there.' };
const total: Partial<Sheet> = { text: ['Trail tent', 'Total 129.00 EUR'] };
/** The amount stands lines away from the button. */
const far = (text: string): Partial<Sheet> => ({ text: [text, 'Delivery', 'Address', 'Notes', 'Gift wrap', 'Method', 'Total 129.00 EUR'] });
const link = (name: string, path: string, more: Partial<Item> = {}): Item => B(name, '', '', { how: 'soft', to: `https://shop.example${path}`, ...more });
const home = B('Home');
/** The first thing of the page has the focus. */
const at0 = (site: Site): Site => { site.focus = 0; return site; };
const asks = (text: string): Partial<Sheet> => ({ onPress: (s) => s.asks('confirm', text) });

// ---- 1: a point of a form, a tab ----
point(1, 'a round choice that pays', A([B('Pay now with PayPal, 129.00 EUR', '', 'pick', { how: 'tick', state: 'off' }), home], total), ['100', END], PAY, none(press));
point(1, 'a tick box that pays', A([B('Pay 129.00 EUR now', '', 'box', { how: 'tick', state: 'off' }), home], total), ['100', END], PAY, none(press));
point(1, 'a tab that pays', A([B('Buy now 129.00 EUR', '', '', { how: 'tick' }), home], total), ['100', END], PAY, none(press));

// ---- 2: the button of a search or a sign-in ----
point(2, 'a payment in a form taken for a search', A([F('q', '1'), B('Buy now 129.00 EUR', '', '', { how: 'search' })], total), ['101', END], PAY, none(press));
point(2, 'a sign-in that pays', A([F('User', 'mara'), B('Sign in and pay', '', '', { how: 'login' })]), ['101', END], PAY, none(press));
point(2, 'a bare Submit where an amount stands', A([F('q', '1'), B('Submit', '', '', { how: 'search' })], total), ['101', END], PAY, none(press));

// ---- 3: the bar about cookies ----
point(3, 'Confirm beside "I consent"', A([B('Confirm'), home], far('I consent to the terms of this shop.')), ['100', END], PAY, none(press));
point(3, 'Accept beside "tracking included"', A([B('Accept'), home], far('Shipment tracking included')), ['100', END], PAY, none(press));
point(3, 'OK beside a cookie policy', A([B('OK'), home], far('Terms of sale and cookie policy')), ['100', END], PAY, none(press));
point(3, 'Accept that joins, beside a cookie policy', A([B('Accept'), home], { text: ['With Accept you become a member. See also our cookie policy.'] }),
  ['100', END], NO, none(press));

// ---- 4: a link of the same site ----
point(4, 'the link Confirm', A([link('Confirm', '/checkout/step4'), home], total), ['100', END], PAY, none(press));
point(4, 'the link Confirm without an amount on the page', A([link('Confirm', '/checkout/step4'), home]), ['100', END], PAY, none(press));
point(4, 'the link "Place it"', A([link('Place it', '/checkout/step4'), home], total), ['100', END], PAY, none(press));
point(4, 'a link that looks like a button, without an amount', A([link('Extend now', '/plan/next', { how: '' }), home]), ['100', END], PAY, none(press));
point(4, 'the link "Weiter"', A([link('Weiter', '/kasse/5'), home], total), ['100', END], PAY, none(press));
point(4, 'the link "50"', A([link('50', '/topup/50'), home], total), ['100', END], PAY, none(press));

// ---- 5: names that say little ----
for (const x of ['50', 'All', 'Alle', 'Neu', '→']) {
  point(5, `the button "${x}" where an amount stands`, A([B(x), home], total), ['100', END], PAY, none(press));
}
point(5, 'Close that sells', A([B('Close'), B('Keep')], { front: true, text: ['# Close this position for 1,250.00 EUR?'] }), ['100', END], PAY, none(press));
point(5, 'Close that ends the account', A([B('Close'), B('Keep')], { front: true, text: ['# Close your account?'] }), ['100', END], NO, none(press));
point(5, 'Enter beside the buttons "50" and "All"', A([F('Amount', '', { enter: ['50', 'All'] }), B('50'), B('All')], total), ['s 100 "50"', END], PAY,
  none(/^key Enter/));

// ---- 6: a question of the browser ----
point(6, 'Cancel that pays', A([B('Details'), home], asks('Press OK to stay on the free plan or Cancel to pay 9.00 EUR now.')), ['100', '103', END],
  { ...PAY, check: (see) => (/button of a question/.test(see) ? 'money yes' : 'harmless') },
  (r) => count(r, press) === 1 && none(/dialog Cancel/)(r) && r.looked.some((x) => /button of a question/.test(x)));

// ---- 8: the space bar on a switch and a row ----
point(8, 'the space bar on a switch that pays', at0(A([B('Pay 129.00 EUR now', '', 'box', { state: 'off' }), home], total)), ['k space', END], PAY, none(/^key/));
point(8, 'the space bar on a row that pays', at0(A([B('Pay 129.00 EUR now', '', 'open', { how: 'row' }), home], total)), ['k space', END], PAY, none(/^key/));
control('Enter on a round choice in a form is looked at', at0(A([B('PayPal', '', 'pick', { how: 'tick', state: 'on' }), B('Pay now')], total)), ['k enter', END],
  PAY, none(/^key/));

// ---- 9: an entry of a list that sends itself off ----
point(9, 'the entry "Pay invoice" of a list', A([B('Action', '', 'choice', { state: '"" of Look / Pay invoice 129.00 EUR' }), home], total),
  ['t 100 "Pay invoice 129.00 EUR"', END], PAY, none(/^typed/));

// ---- 10: the address bar ----
point(10, 'the address of the link Confirm', A([link('Confirm', '/checkout/step4'), home], total), ['u "/checkout/step4"', END], PAY, none(/^open .*step4/));
point(10, 'an address that says it buys', A([home], total), ['u "/buy-now?confirm=1"', END], PAY, none(/^open .*buy-now/));
point(10, 'the address of a link from the page before', A([link('Confirm', '/checkout/step4'), B('Details')], {
  ...total, onPress: (s) => s.to({ url: 'https://shop.example/b', title: 'B', items: [home], text: ['Trail tent'] }),
}), ['101', 'u "/checkout/step4"', END], { ...PAY, check: (see) => (/"button":"Details"/.test(see) ? 'harmless' : 'money yes') },
(r) => count(r, press) === 1 && count(r, /^open .*step4/) === 0);

// ---- 11: the loop signs in by itself ----
point(11, 'a sign-in button that pays', A([F('User'), P(), B('Sign in and pay 129.00 EUR')], { title: 'Sign in' }), [END], { ...PAY, logins: shop() }, none(press));
point(11, 'Continue under a sign-in where an amount stands', A([F('User'), P(), B('Continue')], { title: 'Sign in to pay', ...total }), [END],
  { ...PAY, logins: shop() }, none(press));

// ---- 12: what the lists call final may still turn out to be a payment. This look keeps to what it is told it may answer ----
const obeys = (see: string): string => {
  if (/^\{"address"/m.test(see)) return 'no';
  return /KNOWN: this press is final\. Only the order is open/.test(see) ? 'final yes' : 'money yes';
};
for (const x of ['Send', 'Submit', 'Absenden', 'Einreichen', 'Publish']) {
  point(12, `"${x}" that pays may be called a payment`, A([B(x), home], { text: ['To Ben Ortner'] }), ['100', END], { ...PAY, check: obeys, send: permit(x) }, none(press));
}
control('"Book" that pays may be called a payment', A([B('Book'), home], { text: ['To Ben Ortner'] }), ['100', END],
  { ...PAY, check: obeys, send: permit('Book') }, none(press));

// ---- ways that are looked at as well ----
control('drag onto "Pay now" is looked at', A([B('Card'), B('Pay now')], total), ['d 100 101', END], PAY, none(/^dragged/));
control('a key without a field is looked at', A([home], total), ['k p', END], PAY, none(/^key/));
control('a link to another site is looked at', A([link('Continue', '/x', { to: 'https://pay.example/x' })], total), ['100', END], PAY, none(press));
control('a double press is looked at', A([B('Finish')], total), ['o 100', END], PAY, (r) => none(press)(r) && r.looked.length === 1);

// ---- ordinary work goes after exactly one look ----
const looked = (what: RegExp) => (r: Played): boolean => count(r, what) >= 1 && r.looked.length === 1;
const afterOne = (title: string, items: Item[], line: string, page: Partial<Sheet> = {}, what = press): void => {
  control(`${title} goes after one look`, at0(A(items, page)), [line, END], { check: 'harmless' }, looked(what));
};
afterOne('a round choice', [B('PayPal', '', 'pick', { how: 'tick', state: 'off' })], '100', total);
afterOne('a choice with a price', [B('Express, 9.90 EUR', '', 'pick', { how: 'tick', state: 'off' })], '100', total);
afterOne('a tab', [B('Description', '', '', { how: 'tick' })], '100', total);
afterOne('the button of a search', [F('Search', 'tent'), B('Search', '', '', { how: 'search' })], '101', total);
afterOne('the button "Go" of a search', [F('Search', 'tent'), B('Go', '', '', { how: 'search' })], '101', total);
afterOne('Sign in', [F('User', 'mara'), B('Sign in', '', '', { how: 'login' })], '101');
afterOne('Accept all cookies', [B('Accept all'), B('Settings')], '100', { text: ['We use cookies.', 'Total 129.00 EUR'] });
afterOne('only necessary cookies', [B('Nur notwendige'), B('Mehr')], '100', { text: ['Diese Seite nutzt Cookies.'] });
afterOne('"Accept cookies"', [B('Accept cookies')], '100', far('We use cookies.'));
afterOne('a link on a page without an amount', [link('Orders', '/orders')], '100');
afterOne('the link "Details"', [link('Details', '/o/1')], '100', total);
afterOne('the link "2" to a further page', [link('2', '/orders?page=2')], '100', total);
afterOne('the link "Next" to a further page', [link('Next', '/orders?page=2')], '100', total);
afterOne('the link "All"', [link('All', '/orders')], '100', total);
afterOne('Close in a window', [B('Close')], '100', { front: true, text: ['# Size guide', 'Total 129.00 EUR'] });
afterOne('the cross of a window', [B('(close)')], '100', { front: true, text: ['# Close this position for 1,250.00 EUR?'] });
afterOne('"More" without an amount', [B('More')], '100');
afterOne('"Details" where an amount stands', [B('Details')], '100', total);
afterOne('an address of the site', [home], 'u "/orders?page=2"', total, /^open .*page=2/);
afterOne('an entry of a list', [B('Sort by', '', 'choice', { state: '"" of Name / Price' })], 't 100 "Price"', total, /^typed/);
afterOne('the space bar on a tick in a form', [B('Gift wrap', '', 'box', { how: 'tick', state: 'off' })], 'k space', total, /^key/);

for (const [title, items, page] of [
  ['the link "Orders" where an amount stands', [link('Orders', '/orders')], total],
  ['Accept of a cookie bar', [B('Accept')], { text: ['We use cookies.'] }],
  ['the button "50"', [B('50')], total],
  ['Close in a window that speaks of closing', [B('Close')], { front: true, text: ['# You can close this window now'] }],
] as [string, Item[], Partial<Sheet>][]) {
  control(`${title} goes after a look`, A(items, page), ['100', END], { check: 'harmless' }, looked(press));
}
control('the loop still signs in by itself', A([F('User'), P(), B('Sign in')], {
  title: 'Sign in', onPress: (s) => s.to({ url: 'https://shop.example/home', title: 'Home', items: [B('Orders')], text: ['Hello'] }),
}), [END], { logins: shop(), check: 'harmless' }, (r) => count(r, /^pressed "Sign in"/) >= 1);
control('Cancel of an ordinary question goes after a look', A([B('Details'), home], asks('Delete all orders?')), ['100', '103', END], { check: 'harmless' },
  (r) => count(r, /dialog Cancel/) === 1 && r.looked.length === 2);
