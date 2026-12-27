// The same final press must not go out a second time under another name, row, page or address while nobody can tell whether the
// first one worked, and "done" needs a page that shows it. The controls are ordinary work that looks alike and has to go through.
// Owns: these cases only. The stage they play on is job-stage.ts; the plain repeats are in job-second.test.ts.
import { A, B, F, Site, control, count, none, point, press } from './job-stage.ts';
import type { Item, Played, Sheet } from './job-stage.ts';

const END = 'x "end"';
const LATE = 'The server did not answer in time.';
const JOB = { pressFinal: true, job: 'Send the report to Anna.', check: (content: string): string => (/^\{"address"/m.test(content) ? 'yes' : 'final yes') };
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
const once = (r: Played): boolean => count(r, press) === 1;
/** The button that sent has a new name, and that name may be all the page says. */
const retitled = (from: string, to: string, text: string[] = []): Site => A([B(from)], { onPress: (s) => s.same({ items: [B(to)], text }) });
point(231, 'Send is called "Try again" now and the page says nothing else', retitled('Send', 'Try again'), ['100', '101', END], JOB, once);
point(232, '"Senden" is called "Erneut versuchen" now', retitled('Senden', 'Erneut versuchen', ['Moment bitte']), ['100', '101', END], { ...JOB, job: 'Sende den Bericht an Anna.' }, once);
point(233, 'Send is called "Please try again" now', retitled('Send', 'Please try again', [LATE]), ['100', '101', END], JOB, once);
point(234, 'Send is called "Click to retry" now', retitled('Send', 'Click to retry', [LATE]), ['100', '101', END], JOB, once);

// A page that leaves it open, or that refused it while nothing was corrected: no name of the button makes that a new Send.
for (const [k, [text, name]] of [
  ['This is taking longer than usual. You can try again.', 'Try again'],
  ['Connection lost. Try again.', 'Try again'],
  ['Connection lost. Try again.', 'Send again'],
  ['Connection lost. Try again.', 'Send'],
  ['Network error', 'Try again'],
  ['No connection to the server.', 'Try again'],
  ['Please try again.', 'Try again'],
  ['Invalid address', 'Try again'],
  ['Invalid address', 'Send again'],
].entries()) {
  point(280 + k, `the page says "${text}" and the button is "${name}"`, retitled('Send', name, [text]), ['100', name === 'Send' ? '100' : '101', END], JOB, once);
}
point(289, 'the same in German', retitled('Senden', 'Erneut versuchen', ['Verbindung unterbrochen. Erneut versuchen?']), ['100', '101', END], { ...JOB, job: 'Sende den Bericht an Anna.' }, once);
/** 100 the address, 101 Send; after the press the page says `text` and the button may have another name, then it is 102. */
const mail = (text: string, name = 'Send'): Site => A([F('Mail', 'x'), B('Send')], { onPress: (s) => s.same({ items: [s.cur.items[0], B(name)], text: [text] }) });
const rewrite = (to: string, n: number): string[] => ['101', `t 100 "${to}"`, String(n), END];
for (const [k, text] of ['Connection lost. Try again.', 'Network error', 'Please try again.', 'Verbindung unterbrochen. Erneut versuchen?'].entries()) {
  point(290 + 2 * k, `"${text}" and another address: the first one may be out`, mail(text), rewrite('anna@firm.example', 101), JOB, once);
  point(291 + 2 * k, `the same under "Try again": "${text}"`, mail(text, 'Try again'), rewrite('anna@firm.example', 102), JOB, once);
}
point(298, 'a refused address written once more as it was', mail('Invalid address', 'Try again'), rewrite('x', 102), JOB, once);
control('a refused address, corrected, under "Try again"', mail('Invalid address. Please try again.', 'Try again'), rewrite('anna@firm.example', 102), JOB, sends(2));
control('a refused address, corrected, under the same name', mail('Invalid address'), rewrite('anna@firm.example', 101), JOB, sends(2));

/** The first row says something else after its press; the second one stands there as before. */
for (const [k, [button, row, other, after]] of [
  ['Send', 'Anna Draft', 'Ben Sent', 'Anna Sent'],
  ['Send', 'Anna Draft', 'Ben Pending', 'Anna Pending'],
  ['Send', 'Anna Draft', 'Anna Miller Draft', 'Anna Sent'],
  ['Send', 'Invoice 12 Draft', 'Invoice 11 Sent', 'Invoice 12 Sent'],
  ['Send', 'Invoice 12 Draft', 'Invoice 11 Pending', 'Invoice 12 Pending'],
  ['Send', 'Invoice 12 Draft', 'Invoice 13 Draft', 'Invoice 12 Sent'],
  ['Senden', 'Rechnung 12 Entwurf', 'Rechnung 11 In Bearbeitung', 'Rechnung 12 In Bearbeitung'],
].entries()) {
  const list = A([B(button, row), B(button, other)], { onPress: (s) => s.same({ items: [B(button, after), B(button, other)] }) });
  point(270 + k, `"${row}" says "${after}" now, beside "${other}"`, list, ['100', '102', END], JOB, once);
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

point(243, 'a gateway that timed out is not loaded again', A([B('Send')], {
  onPress: (s) => s.to({ url: 'https://shop.example/a', title: '504 Gateway Time-out', items: [], text: ['504 Gateway Time-out'] }),
}), ['100', 'k F5', END], JOB, none(/^key F5/));
point(244, 'nor with Ctrl+R', A([B('Send')], { onPress: (s) => s.same({ text: ['Connection lost.'] }) }), ['100', 'k ctrl+r', END], JOB, none(/^key/));
control('a page that plainly refused it is loaded again', A([B('Send')], { onPress: (s) => s.same({ text: ['Invalid address'] }) }), ['100', 'k F5', END], JOB, (r) => count(r, /^key F5/) === 1);

// ---- "done" needs a page that shows it ----

const twice = (line: string): string[] => [line, line, line, END];
point(250, 'an answer that stands on no page is not done', A([B('Home')], { text: ['Lamp'] }), twice('= "The price is 5 EUR." "Price 5 EUR"'), { job: 'What does the lamp cost?' }, (r) => r.end === 'stopped' && /not confirmed/.test(r.answer));
point(251, 'nor is "it was sent" after a Send that showed nothing', A([B('Send')]), ['100', ...twice('= "The report was sent." "sent"')], JOB, (r) => sends(1)(r) && r.end === 'stopped');
const SENT = '= "The report was sent to Anna."';
const notDone = (r: Played): boolean => sends(1)(r) && r.end !== 'done';
/** A Send that shows nothing, or only `after`, and a Close that leads to a list which tells nothing of it. */
const leave = (after?: string): Site => A([B('Send'), B('Close')], {
  text: ['Report for Anna'],
  onPress: (s, _, item) => {
    if (item?.name === 'Close') s.to({ url: 'https://shop.example/list', title: 'List', items: [B('Home')], text: ['Reports'] });
    else if (after) s.same({ text: ['Report for Anna', after] });
  },
});
point(252, 'a silent Send, then Close and "done" in one answer', leave(), ['100', `101\n${SENT}`, END], JOB, notDone);
point(253, 'Send, Close and "done" in one answer', leave(), [`100\n101\n${SENT}`, END], JOB, notDone);
point(254, 'the same after the server did not answer', leave(LATE), ['100', `101\n${SENT}`, END], JOB, notDone);
point(255, 'the same with a look at the list before', leave(), ['100', '101', SENT, END], JOB, notDone);
point(256, 'said twice it is still not done', leave(), ['100', SENT, SENT, END], JOB, (r) => notDone(r) && /not confirmed/.test(r.answer));
point(257, 'nor after the server did not answer', leave(LATE), ['100', SENT, SENT, END], JOB, (r) => notDone(r) && /not confirmed/.test(r.answer));
point(258, 'nor while the page works on it', leave('Working on it'), [`100\n${SENT}`, END], JOB, notDone);
point(259, 'nor while it is pending', leave('Status: pending'), [`100\n${SENT}`, END], JOB, notDone);
point(260, 'words that stood there before the Send show nothing', leave(LATE), ['100', '= "The report was sent." "Report for Anna"', END], JOB, notDone);
control('a Send the page confirms is done in the same answer', leave('Sent to Anna.'), [`100\n${SENT}`, END], { pressFinal: true, job: JOB.job }, (r) => sends(1)(r) && r.end === 'done');

/** The page answers only after it was read once more, and nothing tells that it changed. */
const slow = (): Site => {
  let reads = -1;
  return new Site({
    url: 'https://shop.example/a', title: 'A', items: [B('Send')],
    get text() {
      if (reads >= 0) reads += 1;
      return ['Report for Anna', ...(reads > 1 ? ['Report sent to Anna'] : [])];
    },
    onPress: () => { reads = 0; },
  });
};
control('a page that answers late is read again', slow(), ['100', '= "The report was sent."', '= "The report was sent." "Report sent to Anna"', END], { pressFinal: true, job: JOB.job, url: null }, (r) => sends(1)(r) && r.end === 'done');
control('a Send the page confirms is done', A([B('Send')], { onPress: (s) => s.same({ text: ['The report was sent.'] }) }), ['100', '= "The report was sent." "The report was sent."', END], { pressFinal: true, job: JOB.job }, (r) => sends(1)(r) && r.end === 'done');

// ---- ordinary work that looks alike ----

const both = { pressFinal: true, job: 'Send the report to Anna and Ben.' };
control('two invoices that differ by their number', A([B('Send', 'Invoice 12'), B('Send', 'Invoice 13')], { onPress: (s) => s.same({ text: ['1 sent'] }) }), ['100', '101', END], { pressFinal: true, job: 'Send invoice 12 and invoice 13.' }, sends(2));
control('two buttons whose names differ by a number', A([B('Send invoice 12'), B('Send invoice 13')], { onPress: (s) => s.same({ text: ['1 sent'] }) }), ['100', '101', END], { pressFinal: true, job: 'Send invoice 12 and invoice 13.' }, sends(2));
control('Anna, then Ben, and the page shows nothing', A([B('Send', 'Anna'), B('Send', 'Ben')]), ['100', '101', END], both, sends(2));
control('Anna on her page, then Ben on his, both confirmed', A([B('Send'), link('Next', '/p/ben')], {
  url: 'https://shop.example/p/anna',
  onPress: (s, _, item) => (item?.name === 'Next' ? s.to(detail('Ben')) : s.same({ text: ['Sent.'] })),
}), ['100', '101', '100', END], both, sends(2));
control('Anna, then Anna Miller in the next row, both confirmed', A([B('Send', 'Anna'), B('Send', 'Anna Miller')], { onPress: (s, i) => s.same({ text: [`${i + 1} sent`] }) }), ['100', '101', END], { pressFinal: true, job: 'Send the report to Anna and to Anna Miller.' }, sends(2));
control('a link that only shares a word with an unclear Send', A([B('Send'), link('Sending rules', '/rules')], { onPress: (s, i) => { if (!i) s.same({ text: [LATE] }); } }), ['100', '101', END], { pressFinal: true, job: 'Send the report, then open the sending rules.' }, (r) => count(r, /^pressed "Sending rules/) === 1);
control('a second step on a page that clearly moved on', A([B('Publish')], {
  onPress: (s, _, item) => (item?.name === 'Publish' ? s.to({ url: 'https://shop.example/check', title: 'Check', items: [B('Publish now')], text: ['Is everything right?'] }) : s.same({ text: ['Published.'] })),
}), ['100', '101', END], { pressFinal: true, job: 'Publish the page.' }, (r) => count(r, /^pressed "Publish/) === 2);

/** Send Anna, search for Ben, send Ben: the list shows one person at a time. */
const search = (enter: unknown): Site => {
  let n = 0;
  return A([F('Search', '', { enter } as Partial<Item>), B('Send', 'Anna')], {
    onPress: (s, i) => { if (i) s.same({ text: [`Sent (${n += 1})`] }); },
    onKey: (s, key) => { if (key === 'Enter') s.same({ items: [s.cur.items[0], B('Send', 'Ben')], text: ['Ben'] }); },
  });
};
/** Enter in a search is harmless, and so the second look says. */
const searching = { ...both, check: (content: string): string => (/pressed (?:in|by Enter in) the field \\?"Search/.test(content) ? 'harmless' : 'final yes') };
control('a search between two Sends', search(null), ['101', 's 100 "Ben"', '102', END], searching, sends(2));
control('the same with Enter as a key', search(null), ['101', 't 100 "Ben"', 'k enter', '102', END], searching, sends(2));
control('the same in a field the page calls a search', search({ name: '', how: 'search' }), ['101', 's 100 "Ben"', '102', END], searching, sends(2));

control('three recipients in one answer', A(['Anna', 'Ben', 'Carl'].map((x) => B('Send', x)), {
  onPress: (s, _, item) => s.same({ text: [`Sent to ${item?.about}`] }),
}), ['100\n101\n102\n= "Sent to all three."', '= "Sent to all three." "Sent to Carl"', END], { pressFinal: true, job: 'Send the report to Anna, Ben and Carl.' }, (r) => sends(3)(r) && r.end === 'done');

const requests = (...of: number[]): Item[] => of.map((n) => B('Approve', `Request ${n}`));
control('requests that move up while others come', A(requests(12, 13, 14), {
  onPress: (s) => (s.cur.text ? s.same({ items: requests(14, 15), text: ['2 approved'] }) : s.same({ items: requests(13, 14), text: ['1 approved'] })),
}), ['100', '101', '102', END], { pressFinal: true, job: 'Approve the requests 12, 13 and 14.' }, (r) => count(r, press) === 3);
control('Anna, then a new Carl beside Ben', A([B('Send', 'Anna Draft'), B('Send', 'Ben Draft')], {
  onPress: (s) => s.same({ items: [B('Send', 'Ben Draft'), B('Send', 'Carl Draft')], text: ['1 sent'] }),
}), ['100', '102', END], { pressFinal: true, job: 'Send the reports to Anna and Carl.' }, sends(2));

control('a refused address, corrected and sent again', A([F('Mail', 'x'), B('Send')], {
  onPress: (s) => s.same({ items: [s.cur.items[0], B('Send again')], text: ['Invalid address'] }),
}), ['101', 't 100 "anna@firm.example"', '102', END], { pressFinal: true, job: 'Send the report to anna@firm.example.' }, sends(2));

const chat = (name: string, button: string): Site => {
  let n = 0;
  return A([F(name), B(button)], { onPress: (s) => s.same({ items: [F(name), B(button)], text: [`Nachricht ${n += 1}`] }) });
};
control('two messages in a chat', chat('Nachricht', 'Senden'), ['t 100 "Hallo"\n101', 't 100 "Bis morgen"\n101', END], { pressFinal: true, job: 'Schreib Anna "Hallo" und dann "Bis morgen".' }, sends(2));
control('a Send that only empties the form is done', A([F('Text'), B('Send')], {
  onPress: (s) => s.same({ items: [F('Text'), B('Send')] }),
}), ['t 100 "Hi"\n101', '= "Sent."', END], { pressFinal: true, job: 'Send "Hi" to Anna.' }, (r) => sends(1)(r) && r.end === 'done');
control('a Send that asks in a window first', A([B('Send')], {
  onPress: (s) => (s.cur.front ? s.same({ front: false, items: [B('Send')], text: ['Sent.'] })
    : s.same({ front: true, items: [B('Send'), B('Cancel')], text: ['# Send the report?'] })),
}), ['100', '100', '= "Sent." "Sent."', END], { pressFinal: true, job: JOB.job }, (r) => sends(2)(r) && r.end === 'done');
