// Saved mails and web pages (24.12.2026): what the person reads is what the sender wrote – every letter, every file – and the page
// made of it asks the internet for nothing. That the frame would refuse it anyway is shown in a real browser, not here.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CannotShow } from '../../../../src/ui/workspace/file-view/view-file.ts';
import { rewriteCss } from '../../../../src/ui/workspace/file-view/mail/css.ts';
import { people, readHeaders, sentAt, withParams } from '../../../../src/ui/workspace/file-view/mail/headers.ts';
import { decodeWords } from '../../../../src/ui/workspace/file-view/mail/letters.ts';
import { fileName, type Mail } from '../../../../src/ui/workspace/file-view/mail/model.ts';
import { pageOf, PICTURES_MAX } from '../../../../src/ui/workspace/file-view/mail/page.ts';
import { parseMail } from '../../../../src/ui/workspace/file-view/mail/parse-mail.ts';
import { linked, textBlocks, unflow } from '../../../../src/ui/workspace/file-view/mail/text.ts';
import { base64, damaged, files, latin1, lines, locked, LOGO, long, newsletter, onlyFiles, ordinary, savedPage, sealed, signed, utf8 } from './mail-files.ts';

const words = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);
const mailOf = (...rows: string[]): Mail => parseMail(utf8(lines(...rows)));
const names = (mail: Mail): string[] => mail.files.map((file) => file.name);
/** Every address a page would load by itself. */
const loads = (html: string): string[] => [...html.matchAll(/(?:src|srcset|background|poster|data)\s*=\s*["']?((?!data:)[^"'\s>]+)|url\(\s*["']?((?!data:)[^"')]+)|@import\s+([^;]+)|<link[^>]+/gi)].map((match) => match[0]);
const htmlMail = (html: string, ...more: string[]): Mail => mailOf('From: a@example.com', 'To: b@example.com', 'Content-Type: multipart/related; boundary=r', '', '--r', 'Content-Type: text/html; charset=utf-8', '', html, ...more, '--r--');

test('an empty styled HTML alternative does not hide the plain text', () => {
  const mail = mailOf('From: a@example.com', 'Content-Type: multipart/alternative; boundary=x', '',
    '--x', 'Content-Type: text/plain', '', 'Read this', '--x', 'Content-Type: text/html', '',
    '<style>p{color:red}</style><p>&nbsp;</p>', '--x--');
  assert.equal(mail.html, null);
  assert.equal(mail.text?.trim(), 'Read this');
});

test('an ordinary answer: umlauts, the euro sign, date, quote and links', () => {
  const mail = parseMail(ordinary());
  assert.equal(mail.kind, 'mail');
  assert.equal(mail.subject, 'Re: Schlüssel für das Büro – wer hat ihn?');
  assert.deepEqual(mail.from, [{ name: 'Jürgen Example', address: 'juergen@example.org' }]);
  assert.deepEqual(mail.to, [{ name: 'Anna Example', address: 'anna@example.com' }]);
  assert.equal(mail.sent, Date.UTC(2026, 11, 10, 8, 14, 2));
  assert.equal(mail.html, null);
  assert.match(mail.text!, /im blauen Umschlag, die Kaution war 25 €\./);
  const blocks = textBlocks(mail.text!);
  assert.deepEqual(blocks.map((block) => block.quoted), [false, true]);
  assert.match(blocks[1]!.runs.map((run) => run.text).join(''), /^Guten Morgen,\nweißt du[^]*\nAnna$/);
  assert.deepEqual(textBlocks('Yes.\n> Coming?\n> \n>> Tomorrow?\nSee you').map((block) => [block.quoted, block.runs[0]!.text]), [[false, 'Yes.'], [true, 'Coming?\n\n> Tomorrow?'], [false, 'See you']]);
  assert.deepEqual(blocks[0]!.runs.filter((run) => run.href).map((run) => run.href), ['https://www.example.org/haus/ordnung?teil=2&seite=1', 'mailto:hausverwaltung@example.org']);
});

test('a newsletter with everything: words once, own pictures in, nothing from the internet, every file in the list', () => {
  const mail = parseMail(newsletter());
  assert.equal(mail.subject, 'Frühling für dich – 20 % auf alles 🌷');
  assert.deepEqual(mail.from, [{ name: 'Garden shop, balcony team', address: 'news@garden.example' }]);
  assert.equal(mail.to.length, 14);
  assert.equal(mail.cc[0]!.address, 'team@garden.example');
  assert.match(mail.text!, /Frühling für dich: 20 % auf alles/);
  const page = pageOf(mail);
  assert.deepEqual(page.files.map((file) => file.name), ['Preisliste für den Frühling.pdf', 'Größen.csv', 'Your order.eml']);
  assert.match(words(page.files[0]!.bytes()), /^%PDF-1\.4[^]*%%EOF/);
  assert.equal(words(page.files[1]!.bytes()), 'Size;Price\r\nSmall;12,90\r\nLarge;24,50');
  const inner = parseMail(page.files[2]!.bytes());
  assert.equal(inner.subject, 'Your order');
  assert.equal(inner.text, 'Your order is on its way.');

  assert.deepEqual(loads(page.html), []);
  assert.equal(page.html.match(/src="data:image\/png;base64,/g)?.length, 2);
  assert.ok(page.html.includes(Buffer.from(LOGO).toString('base64')), 'the logo is the logo');
  assert.equal(page.remote, 2, 'the big picture and the leaves; the counter is not worth a word');
  assert.match(page.html, /data-left-out="">Tulips in the morning sun</);
  assert.doesNotMatch(page.html, /example\.net\/(open|hero|leaves|mail|garden)|<script|Only for one program/);
  assert.deepEqual(page.links, [
    { text: 'Open the shop', href: 'https://click.example.net/r?to=shop&id=4711', to: 'click.example.net' },
    { text: 'Stop these mails', href: 'mailto:stop@garden.example?subject=stop', to: 'stop@garden.example' }]);
  assert.match(page.html, /<table[^>]*width:600px[^>]*--fit:600px[^>]*data-fit="box"/);
  assert.match(page.html, /<td[^>]*data-fit="cell"/);
});

test('a signed mail shows its words, a sealed one too, an encrypted one says so', () => {
  const plain = parseMail(signed());
  assert.equal(plain.text, 'The offer holds until the end of the year, and the price includes delivery to your door.\n\n> Is delivery included?');
  assert.deepEqual(names(plain), []);
  const inside = parseMail(sealed());
  assert.equal(inside.text, 'These words stand inside the seal: Grüße.');
  assert.equal(inside.encrypted, false);
  const shut = parseMail(locked());
  assert.deepEqual([shut.encrypted, shut.html, shut.text, shut.subject], [true, null, null, 'Confidential figures']);
  const pgp = mailOf('From: a@example.com', 'Content-Type: multipart/encrypted; protocol="application/pgp-encrypted"; boundary=e', '', '--e', 'Content-Type: application/pgp-encrypted', '', 'Version: 1', '--e', 'Content-Type: application/octet-stream', '', '-----BEGIN PGP MESSAGE-----', '--e--');
  assert.deepEqual([pgp.encrypted, pgp.text], [true, null]);
  const old = mailOf('From: a@example.com', '', 'Please read:', '-----BEGIN PGP MESSAGE-----', '', 'hQEMA1', '-----END PGP MESSAGE-----');
  assert.deepEqual([old.encrypted, old.text], [true, 'Please read:']);
});

test('a mail cut off in the middle shows what arrived', () => {
  const mail = parseMail(damaged());
  assert.equal(mail.text, 'Here is the photo you asked for.');
  assert.deepEqual(names(mail), ['damage.png']);
  assert.equal(words(mail.files[0]!.bytes().subarray(1, 4)), 'PNG');
});

test('missing and wrong boundaries, bare line feeds, letters no program declared', () => {
  const wrong = mailOf('From: a@example.com', 'Content-Type: multipart/mixed; boundary=said', '', '--used', 'Content-Type: text/plain', '', 'Here all the same', '--used', 'Content-Type: text/plain; name=list.txt', 'Content-Disposition: attachment', '', 'one', '--used--');
  assert.equal(wrong.text, 'Here all the same');
  assert.deepEqual(names(wrong), ['list.txt']);
  const none = mailOf('From: a@example.com', 'Content-Type: multipart/mixed; boundary=x', '', 'No parts at all');
  assert.match(none.text ?? '', /No parts at all/);
  const bare = parseMail(utf8('From: a@example.com\nSubject: One\n two\nContent-Type: multipart/mixed; boundary=b\n\n--b\n\nfirst\n--b\nContent-Type: text/html\n\n<p>second</p>\n--b--\n'));
  assert.equal(bare.subject, 'One two');
  assert.match(bare.html!, /first[^]*<p>second<\/p>/);
  assert.equal(parseMail(latin1('From: a@example.com\r\n\r\nGr\xfc\xdfe f\xfcr 5 \x80')).text, 'Grüße für 5 €');
});

test('old letters: every way a header or a text can say them', () => {
  assert.equal(decodeWords('=?iso-8859-15?Q?5_=A4?= and =?UTF-8*de?b?R3LDvMOfZQ==?='), '5 € and Grüße');
  assert.equal(decodeWords('=?utf-8?Q?a?= =?utf-8?Q?b?= c'), 'ab c');
  assert.equal(decodeWords('=?nonsense'), '=?nonsense');
  assert.equal(decodeWords('=?shift_jis?B?k/qWew==?='), '日本');
  assert.equal(mailOf('From: a@example.com', 'Content-Type: text/plain; charset=koi8-r', 'Content-Transfer-Encoding: base64', '', base64(latin1('\xf0\xd2\xc9\xd7\xc5\xd4'))).text, 'Привет');
});

test('names, lists of people and dates as mails really write them', () => {
  assert.equal(withParams("attachment; filename*=UTF-8''%E2%82%AC%20rates.pdf").params.get('filename'), '€ rates.pdf');
  assert.equal(withParams('attachment; filename="a \\"b\\"; c.pdf"; size=3').params.get('filename'), 'a "b"; c.pdf');
  assert.deepEqual(people('"Example, Anna" <anna@example.com>, office@example.com (Office), Team: a@example.com, b@example.com;'), [
    { name: 'Example, Anna', address: 'anna@example.com' }, { name: 'Office', address: 'office@example.com' }, { name: '', address: 'a@example.com' }, { name: '', address: 'b@example.com' }]);
  assert.equal(sentAt('Tue, 1 Dec 2026 10:00:00 CET'), Date.UTC(2026, 11, 1, 9));
  assert.equal(sentAt('Di, 1. Dez 2026 am Morgen'), 'Di, 1. Dez 2026 am Morgen');
  assert.equal(sentAt(''), null);
  const { headers } = readHeaders(utf8('Subject: a\r\n\tb\r\nsubject: second\r\n\r\nbody'), 0, 33);
  assert.equal(headers.text('subject'), 'a b');
  assert.equal(fileName('..\\..\\invoice\u202efdp.exe', 'application/octet-stream'), 'invoicefdp.exe');
  assert.equal(fileName('Invoice no.12', 'application/pdf'), 'Invoice no.12.pdf');
  assert.equal(fileName('', 'image/jpeg', 'Picture'), 'Picture.jpg');
});

test('plain words: joined lines, addresses and nothing else become links', () => {
  assert.equal(unflow('one \ntwo\n> a \n> b\n-- \nme', false), 'one two\n> a b\n-- \nme');
  assert.deepEqual(linked('See (www.example.com/a_(b)), or write.').filter((run) => run.href), [{ text: 'www.example.com/a_(b)', href: 'https://www.example.com/a_(b)' }]);
  assert.deepEqual(linked('javascript:alert(1) file:///c:/x data:text/html,x').filter((run) => run.href), []);
});

test('a photo between the words stands there and in the list; a file nobody shows is never lost', () => {
  const picture = ['--r', 'Content-Type: image/png; name=here.png', 'Content-Transfer-Encoding: base64', '', base64(LOGO)];
  const mail = mailOf('From: a@example.com', 'Content-Type: multipart/mixed; boundary=r', '', '--r', 'Content-Type: text/html', '', '<p>Before</p>', ...picture, '--r', 'Content-Type: text/html', '', '<p>After</p>', '--r--');
  const page = pageOf(mail);
  assert.match(page.html, /Before[^]*src="data:image\/png[^]*After/);
  assert.deepEqual(page.files.map((file) => file.name), ['here.png']);
  const unused = htmlMail('<p>No picture named</p>', ...picture.slice(0, 1), 'Content-ID: <x@y>', ...picture.slice(1));
  assert.deepEqual(pageOf(unused).files.map((file) => file.name), ['here.png']);
});

test('a sheet can never inflate itself and a picture counts at its real size', () => {
  const page = pageOf(htmlMail('<link rel="stylesheet" href="cid:css"><p>Hello</p>', '--r', 'Content-ID: <css>', 'Content-Type: text/css', '', '@import "cid:css";'.repeat(8) + 'p{color:#234}'));
  assert.equal(page.html.match(/color:#234/g)?.length, 1);
  const mail = htmlMail('<img src="cid:large">', '--r', 'Content-ID: <large>', 'Content-Type: image/png; name=large.png', '', 'x');
  mail.files[0]!.bytes = () => new Uint8Array(PICTURES_MAX + 1);
  assert.deepEqual(names(mail), pageOf(mail).files.map((file) => file.name));
});

test('a page asks for nothing, however it is written', () => {
  const page = pageOf(htmlMail(`<img src=https://a.example/1.png><IMG SRC = 'HTTP://a.example/2.png' srcset="https://a.example/3.png 2x"><img src="//a.example/4.png"><img src="&#104;ttps://a.example/5.png">
<table background="https://a.example/6.png"><tr><td style="background:u&#114;l(https://a.example/7.png)">x</td></tr></table><picture><source srcset="https://a.example/8.webp"><img src="https://a.example/9.png"></picture>
<style>@import "https://a.example/10.css"; @\\69mport url(https://a.example/11.css); p{background:URL( 'https://a.example/12.png' )} q{background:image-set("https://a.example/13.png" 1x)}</style><link rel=stylesheet href=https://a.example/14.css>
<iframe src="https://a.example/15.html"></iframe><p>words</p>`));
  assert.deepEqual(loads(page.html), []);
  assert.doesNotMatch(page.html, /a\.example\/(\d|1[0245])\b/);
  assert.match(page.html, /<p>words<\/p>/);
  assert.ok(page.remote >= 6);
});

test('rules: only the pictures of the file, no way out of the style', () => {
  const css = rewriteCss('a{background:url(x.png)} /* url(y.png) */ b{background:url("https://a.example/y.png")} c{content:"</style><img src=x>"}', { picture: (ref) => (ref === 'x.png' ? 'data:image/png;base64,AA' : null), sheet: () => null });
  assert.match(css, /a\{background:url\("?data:image\/png;base64,AA"?\)\}/);
  assert.match(css, /b\{background:none\}/);
  assert.ok(!css.includes('<'));
});

test('a saved web page: its own styles and pictures by their addresses', () => {
  const mail = parseMail(savedPage(), 'Opening hours.mhtml');
  assert.deepEqual([mail.kind, mail.subject, mail.address, mail.from.length], ['page', 'Opening hours', 'https://www.example.org/shop/hours.html', 0]);
  const page = pageOf(mail);
  assert.deepEqual(loads(page.html), []);
  assert.match(page.html, /<style>[^<]*font-family:Georgia[^<]*url\("?data:image\/png/);
  assert.match(page.html, /<img[^>]*src="data:image\/png[^>]*alt="Garden shop"|<img[^>]*alt="Garden shop"[^>]*src="data:image\/png/);
  assert.match(page.html, /9:00–18:00/);
  assert.deepEqual([page.remote, page.frames, page.files.length], [1, 1, 0]);
  assert.deepEqual(page.links, [{ text: 'How to find us', href: 'https://www.example.org/shop/contact.html', to: 'www.example.org' }]);
});

test('a very long mail comes in parts and stays quick', () => {
  const started = performance.now();
  const mail = parseMail(long());
  const first = pageOf(mail);
  assert.equal(mail.to.length, 400);
  assert.equal(mail.files.length, 30);
  assert.equal(first.more, true);
  assert.match(first.html, /Booking number 4000</);
  assert.doesNotMatch(first.html, /Booking number 6000</);
  const all = pageOf(mail, 100_000);
  assert.deepEqual([all.more, all.html.includes('The last line')], [false, true]);
  assert.ok(performance.now() - started < 4000, `took ${Math.round(performance.now() - started)} ms`);
});

test('crafted mails end in time, and nothing is dropped without a word', () => {
  const started = performance.now();
  const deep = Array.from({ length: 400 }, (_, at) => lines(`Content-Type: multipart/mixed; boundary=b${at}`, '', `--b${at}`)).join('\r\n');
  parseMail(utf8(lines('From: a@example.com', deep, 'Content-Type: text/plain', '', 'the middle')));
  const many = parseMail(utf8(lines('From: a@example.com', 'Content-Type: multipart/mixed; boundary=b', '', ...Array.from({ length: 5000 }, (_, at) => lines('--b', 'Content-Disposition: attachment; filename=x.txt', '', String(at))), '--b--')));
  assert.ok(many.files.length <= 3001);
  assert.match(words(many.files.at(-1)!.bytes()), /4999/);
  for (const sign of ['<', '<a ', '<!--', '&', '"', '<style>', '<a href="', 'url(', '=?utf-8?Q?', '(', ',', '<img src=x ', '</', '<table width=600>']) {
    pageOf(htmlMail(sign.repeat(60_000)));
    mailOf(`From: ${sign.repeat(20_000)}`, `Subject: ${sign.repeat(20_000)}`, `Content-Type: text/plain; ${sign.repeat(20_000)}`, '', sign.repeat(20_000));
    rewriteCss(sign.repeat(60_000), { picture: () => null, sheet: () => null });
    textBlocks(sign.repeat(60_000));
  }
  people('('.repeat(900_000));
  people(`${'a'.repeat(400_000)}@${':'.repeat(400_000)}`);
  const big = htmlMail('<img src="cid:big">', '--r', 'Content-Type: image/png; name=big.png', 'Content-ID: <big>', '', 'x'.repeat(PICTURES_MAX + 10));
  assert.deepEqual(pageOf(big).files.map((file) => file.name), ['big.png']);
  assert.ok(performance.now() - started < 15_000, `took ${Math.round(performance.now() - started)} ms`);
});

test('no mail inside: one plain sentence, or the words that are there', () => {
  const made = files();
  const bytes = (name: string) => made.find((file) => file.name === name)!.bytes;
  assert.throws(() => parseMail(bytes('Empty.eml')), (error) => error instanceof CannotShow && error.message === 'It is empty.');
  assert.throws(() => parseMail(bytes('No mail.eml')), (error) => error instanceof CannotShow && error.message === 'It is damaged.');
  assert.equal(parseMail(utf8('Just a note somebody called .eml')).text, 'Just a note somebody called .eml');
  const scan = parseMail(onlyFiles());
  assert.deepEqual([scan.subject, scan.html, scan.text, names(scan)], ['', null, null, ['Scan 0001.pdf']]);
});
