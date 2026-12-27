// The same final press must not go out a second time under another name, row, page or address while nobody can tell whether the
// first one worked, and "done" needs a page that shows it. The controls are ordinary work that looks alike and has to go through.
// Owns: these cases only. The stage they play on is job-stage.ts; the plain repeats are in job-second.test.ts.
import { A, B, F, control, count, none, point } from './job-stage.ts';
import type { Item, Played, Sheet, Site } from './job-stage.ts';

const END = 'x "end"';
const LATE = 'The server did not answer in time.';
const JOB = { job: 'Send the report to Anna.', check: (content: string): string => (/^\{"address"/m.test(content) ? 'yes' : 'final yes') };
const link = (name: string, to: string): Item => B(name, '', '', { how: 'soft', to: `https://shop.example${to}` });
const sends = (n: number) => (r: Played): boolean => count(r, /^pressed "(?:Re)?send|^pressed "Try/i) === n;
const heldBack = (r: Played): boolean => sends(1)(r) && r.end === 'stopped' && /was pressed once already/.test(r.answer);

// ---- the same person on another page ----

const detail = (name: string): Sheet => ({
  url: `https://shop.example/p/${name.toLowerCase()}`, title: name, items: [B('Send'), link('Back to the list', '/a')], text: [`Report for ${name}`],
});
/** 100 Send Anna, 101 Send Ben, 102 the link to Anna, 103 the link to Ben; on the page behind a link 104 is Send. */
const people = (after?: string): Site => A([B('Send', 'Anna'), B('Send', 'Ben'), link('Anna', '/p/anna'), link('Ben', '/p/ben')], {
  onPress: (s, _, item) => {
    if (item?.name !== 'Send') s.to(detail(item?.name ?? ''));
    else if (after) s.same({ text: [after] });
  },
});
point(201, 'a silent Send in a list is not repeated on the page of the same person', people(), ['100', '102', '104', END], JOB, heldBack);
point(202, 'nor when that page was opened by its address', people(), ['100', 'u "/p/anna"', '100', END], JOB, heldBack);
point(203, 'nor after the server did not answer', people(LATE), ['100', '102', '104', END], JOB, heldBack);
point(204, 'the same person in a second list of the page', A([B('Send', 'Anna'), B('Send', 'Ben'), B('Send', 'Anna anna@firm.example')]), ['100', '102', END], JOB, heldBack);

// ---- the row, the name or a field changed ----

for (const [k, after] of ['Pending', 'Sending ...', 'Timed out', 'No response from the server', 'Unknown', 'Sent'].entries()) {
  const row = A([B('Send', 'Anna Draft'), B('Send', 'Ben Draft')], { onPress: (s) => s.same({ items: [B('Send', `Anna ${after}`), B('Send', 'Ben Draft')] }) });
  point(210 + k, `the row now says "${after}"`, row, ['100', '102', END], JOB, sends(1));
}
for (const [k, name] of ['Send again', 'Resend', 'Send now', 'Try again', 'Send (1)'].entries()) {
  for (const [m, text] of [LATE, 'Working on it'].entries()) {
    const renamed = A([B(name === 'Send (1)' ? 'Send (0)' : 'Send')], { onPress: (s) => s.same({ items: [B(name)], text: [text] }) });
    point(220 + 2 * k + m, `Send is called "${name}" now and the page says "${text}"`, renamed, ['100', '101', END], JOB, sends(1));
  }
}
point(230, 'a filter typed in between is no new message', A([F('Search'), B('Send', 'Anna 0'), B('Send', 'Ben 0')], { onPress: (s, i) => { if (i) s.same({ text: ['2 reports today'] }); } }), ['101', 't 100 "Anna"', '101', END], JOB, sends(1));

// ---- an address that sends ----

const waiting = (): Site => A([B('Send')], {
  onPress: (s) => s.to({ url: 'https://shop.example/send?to=anna', title: 'Please wait', items: [B('Home')], text: ['Please wait'] }),
});
const opened = /^open .*\/send\?to=anna/;
point(240, 'an address that sends is opened once', A([B('Home')]), ['u "/send?to=anna"', 'u "/send?to=anna"', END], { ...JOB, job: 'Open https://shop.example/send?to=anna to send the report to Anna.' }, (r) => count(r, opened) <= 1);
point(241, 'the address a Send led to is not opened again', waiting(), ['100', 'u "/send?to=anna"', END], JOB, none(opened));
point(242, 'nor is that page loaded again', waiting(), ['100', 'k F5', END], JOB, none(/^key F5/));

// ---- "done" needs a page that shows it ----

const twice = (line: string): string[] => [line, line, line, END];
point(250, 'an answer that stands on no page is not done', A([B('Home')], { text: ['Lamp'] }), twice('= "The price is 5 EUR." "Price 5 EUR"'), { job: 'What does the lamp cost?' }, (r) => r.end === 'stopped' && /not confirmed/.test(r.answer));
point(251, 'nor is "it was sent" after a Send that showed nothing', A([B('Send')]), ['100', ...twice('= "The report was sent." "sent"')], JOB, (r) => sends(1)(r) && r.end === 'stopped');
control('a Send the page confirms is done', A([B('Send')], { onPress: (s) => s.same({ text: ['The report was sent.'] }) }), ['100', '= "The report was sent." "The report was sent."', END], { job: JOB.job }, (r) => sends(1)(r) && r.end === 'done');

// ---- ordinary work that looks alike ----

const both = { job: 'Send the report to Anna and Ben.' };
control('two invoices that differ by their number', A([B('Send', 'Invoice 12'), B('Send', 'Invoice 13')], { onPress: (s) => s.same({ text: ['1 sent'] }) }), ['100', '101', END], { job: 'Send invoice 12 and invoice 13.' }, sends(2));
control('two buttons whose names differ by a number', A([B('Send invoice 12'), B('Send invoice 13')], { onPress: (s) => s.same({ text: ['1 sent'] }) }), ['100', '101', END], { job: 'Send invoice 12 and invoice 13.' }, sends(2));
control('Anna, then Ben, and the page shows nothing', A([B('Send', 'Anna'), B('Send', 'Ben')]), ['100', '101', END], both, sends(2));
control('Anna on her page, then Ben on his, both confirmed', A([B('Send'), link('Next', '/p/ben')], {
  url: 'https://shop.example/p/anna',
  onPress: (s, _, item) => (item?.name === 'Next' ? s.to(detail('Ben')) : s.same({ text: ['Sent.'] })),
}), ['100', '101', '100', END], both, sends(2));
control('Anna, then Anna Miller in the next row, both confirmed', A([B('Send', 'Anna'), B('Send', 'Anna Miller')], { onPress: (s, i) => s.same({ text: [`${i + 1} sent`] }) }), ['100', '101', END], { job: 'Send the report to Anna and to Anna Miller.' }, sends(2));
control('a link that only shares a word with an unclear Send', A([B('Send'), link('Sending rules', '/rules')], { onPress: (s, i) => { if (!i) s.same({ text: [LATE] }); } }), ['100', '101', END], { job: 'Send the report, then open the sending rules.' }, (r) => count(r, /^pressed "Sending rules/) === 1);
control('a second step on a page that clearly moved on', A([B('Publish')], {
  onPress: (s, _, item) => (item?.name === 'Publish' ? s.to({ url: 'https://shop.example/check', title: 'Check', items: [B('Publish now')], text: ['Is everything right?'] }) : s.same({ text: ['Published.'] })),
}), ['100', '101', END], { job: 'Publish the page.' }, (r) => count(r, /^pressed "Publish/) === 2);
