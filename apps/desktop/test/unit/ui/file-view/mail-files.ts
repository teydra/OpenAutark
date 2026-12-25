// Mails and saved pages made here, byte by byte, for mail.test.ts and for the pictures of the view (24.12.2026): an ordinary answer, a
// newsletter with everything, signed, locked, cut off, very long, and web pages. Every name and address in them is invented.
// Owns: these files. Never: reads a real mail.

import { crc32, deflateSync } from 'node:zlib';

export const lines = (...rows: string[]): string => rows.join('\r\n');
export const utf8 = (text: string): Uint8Array<ArrayBuffer> => new TextEncoder().encode(text);
export const latin1 = (text: string): Uint8Array<ArrayBuffer> => Uint8Array.from(text, (letter) => letter.charCodeAt(0));
export const base64 = (bytes: Uint8Array): string => Buffer.from(bytes).toString('base64').replace(/.{76}(?=.)/g, '$&\r\n');
const hex = (byte: number): string => `=${byte.toString(16).toUpperCase().padStart(2, '0')}`;

/** Quoted-printable, with lines broken in the middle of words as mail programs do. */
export function quoted(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('latin1').split('\n').map((line) => {
    const signs = [...line].map((sign) => (sign === '=' || sign > '~' ? hex(sign.charCodeAt(0)) : sign));
    if (signs.at(-1) === ' ') signs[signs.length - 1] = '=20';
    let out = ''; let row = '';
    for (const sign of signs) { if (row.length + sign.length > 75) { out += `${row}=\r\n`; row = ''; } row += sign; }
    return out + row;
  }).join('\r\n');
}

const u32 = (value: number): Buffer => { const four = Buffer.alloc(4); four.writeUInt32BE(value); return four; };
/** A picture of coloured stripes. */
export function png(width: number, height: number, colours: [number, number, number][]): Uint8Array<ArrayBuffer> {
  const chunk = (type: string, body: Buffer): Buffer => { const all = Buffer.concat([Buffer.from(type, 'latin1'), body]); return Buffer.concat([u32(body.length), all, u32(crc32(all))]); };
  const rows = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) rows.set(colours[Math.floor(((x + y) / (width + height)) * colours.length)]!, y * (width * 3 + 1) + 1 + x * 3);
  return Uint8Array.from(Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), chunk('IHDR', Buffer.concat([u32(width), u32(height), Buffer.from([8, 2, 0, 0, 0])])), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]));
}
export const LOGO = png(120, 40, [[38, 110, 84], [74, 160, 120], [38, 110, 84]]);
const PHOTO = png(900, 600, [[240, 196, 92], [226, 142, 90], [170, 92, 110], [80, 84, 130]]);

/** One page with one line of text. */
export function pdf(words: string): Uint8Array<ArrayBuffer> {
  const stream = `BT /F1 24 Tf 60 740 Td (${words}) Tj ET`;
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  let out = '%PDF-1.4\n';
  const places = objects.map((object, index) => { const at = out.length; out += `${index + 1} 0 obj\n${object}\nendobj\n`; return at; });
  return latin1(`${out}xref\n0 6\n0000000000 65535 f \n${places.map((at) => `${String(at).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${out.length}\n%%EOF\n`);
}

/** A value of a sealed mail (DER). */
export function der(tag: number, ...inside: (Uint8Array | number[])[]): Uint8Array<ArrayBuffer> {
  const body = Buffer.concat(inside.map((each) => Buffer.from(each)));
  const size = body.length < 128 ? [body.length] : body.length < 256 ? [0x81, body.length] : [0x82, body.length >> 8, body.length & 255];
  return Uint8Array.from([tag, ...size, ...body]);
}
const PKCS7 = [0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x07];
export const signedAround = (mail: Uint8Array): Uint8Array<ArrayBuffer> => der(0x30, der(0x06, [...PKCS7, 2]), der(0xa0, der(0x30, der(0x02, [1]), der(0x31), der(0x30, der(0x06, [...PKCS7, 1]), der(0xa0, der(0x04, mail))), der(0x31))));
export const LOCKED = der(0x30, der(0x06, [...PKCS7, 3]), der(0xa0, der(0x30, der(0x02, [0]), der(0x31), der(0x30, der(0x06, [...PKCS7, 1]), der(0x80, Array.from({ length: 90 }, (_, at) => (at * 37) & 255))))));

export const ordinary = (): Uint8Array<ArrayBuffer> => utf8(lines(
  'Received: from mail.example.org (mail.example.org [192.0.2.7])', '\tby mx.example.com with ESMTPS; Thu, 10 Dec 2026 09:14:03 +0100',
  'From: =?iso-8859-1?Q?J=FCrgen_Example?= <juergen@example.org>', 'To: Anna Example <anna@example.com>', 'Subject: Re: =?windows-1252?Q?Schl=FCssel_f=FCr_das_B=FCro_=96_wer_hat_ihn=3F?=',
  'Date: Thu, 10 Dec 2026 09:14:02 +0100', 'MIME-Version: 1.0', 'Content-Type: text/plain; charset=windows-1252', 'Content-Transfer-Encoding: quoted-printable', '',
  quoted(latin1('Hallo Anna,\n\nich habe ihn. Er liegt unten beim Empfang, im blauen Umschlag, die Kaution war 25 \x80.\nDie Hausordnung steht hier: https://www.example.org/haus/ordnung?teil=2&seite=1 (Seite 3).\nFragen bitte an hausverwaltung@example.org.\n\nGr\xfc\xdfe\nJ\xfcrgen\n\nAm 9. Dezember schrieb Anna Example:\n> Guten Morgen,\n> wei\xdft du, wer den Schl\xfcssel f\xfcr das B\xfcro hat?\n> \n> Danke\n> Anna\n'))));

const NEWS = `<!DOCTYPE html><html><head><title>Garden news</title><style>@import url("https://fonts.example.net/garden.css"); @font-face{font-family:Garden;src:url(https://fonts.example.net/garden.woff2)}
.button{background:#266e54;color:#ffffff;padding:12px 22px;border-radius:6px;text-decoration:none;display:inline-block}</style><link rel="stylesheet" href="https://www.example.net/mail.css"></head>
<body bgcolor="#eef3ee" style="margin:0"><!--[if mso]><p>Only for one program</p><![endif]-->
<table width="100%" cellpadding="0" cellspacing="0"><tr><td align="center">
<table width="600" cellpadding="0" cellspacing="0" style="width:600px;background:#ffffff;font-family:Garden,Arial,sans-serif;color:#24322b">
<tr><td style="padding:20px 24px"><img src="cid:logo@garden.example" width="120" height="40" alt="Garden shop"></td></tr>
<tr><td><img src="https://pictures.example.net/hero.jpg?reader=4711" width="600" height="220" alt="Tulips in the morning sun"></td></tr>
<tr><td style="padding:24px"><h1 style="margin:0 0 12px;font-size:26px">Fr&uuml;hling f&uuml;r dich &ndash; 20&nbsp;% auf alles</h1>
<p style="line-height:1.5">Dear Anna, the first tulips are here. Everything for your balcony costs less until Sunday, and the big bags come to your door for free.</p>
<p><a class="button" href="https://click.example.net/r?to=shop&amp;id=4711">Open the shop</a></p></td></tr>
<tr><td><table width="600" cellpadding="0" cellspacing="0"><tr>
<td width="300" valign="top" style="width:300px;padding:0 12px 24px 24px"><img src="cid:photo@garden.example" width="264" style="display:block"><b>Terracotta pot</b><br>from 12,90 &euro;</td>
<td width="300" valign="top" style="width:300px;padding:0 24px 24px 12px"><table width="100%" border="1" cellpadding="6" style="border-collapse:collapse"><tr><th align="left">Size</th><th align="right">Price</th></tr><tr><td>Small</td><td align="right">12,90 &euro;</td></tr><tr><td>Large</td><td align="right">24,50 &euro;</td></tr></table></td>
</tr></table></td></tr>
<tr><td style="padding:16px 24px;font-size:12px;color:#66756c;background:url('https://pictures.example.net/leaves.png')">You get this mail because you asked for it. <a href="mailto:stop@garden.example?subject=stop">Stop these mails</a> or <a href="javascript:alert(1)">change them</a>.</td></tr>
</table></td></tr></table><img src="https://count.example.net/open.gif?reader=4711" width="1" height="1" alt=""><script>document.title='ran'</script></body></html>`;

export const newsletter = (): Uint8Array<ArrayBuffer> => {
  const subject = utf8('Frühling für dich – 20 % auf alles 🌷');
  const words = (from: number, to: number) => `=?utf-8?B?${Buffer.from(subject.subarray(from, to)).toString('base64')}?=`;
  const inside = lines('From: Garden shop <news@garden.example>', 'To: Anna Example <anna@example.com>', 'Subject: Your order', 'Date: Mon, 7 Dec 2026 08:00:00 +0000', 'Content-Type: text/plain; charset=utf-8', '', 'Your order is on its way.');
  return utf8(lines(
    'From: "Garden shop, balcony team" <news@garden.example>',
    `To: ${Array.from({ length: 14 }, (_, at) => `"Reader ${at + 1}" <reader${at + 1}@example.com>`).join(',\r\n ')}`,
    'Cc: Team <team@garden.example>', `Subject: ${words(0, 3)}`, ` ${words(3, 20)}`, ` ${words(20, subject.length)}`, // the first cut goes through the "ü"
    'Date: Fri, 11 Dec 2026 06:30:00 GMT', 'MIME-Version: 1.0', 'Content-Type: multipart/mixed;', ' boundary="outer=_1"', '', 'This is a mail in several parts.', '',
    '--outer=_1', 'Content-Type: multipart/alternative; boundary=choice', '',
    '--choice', 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: 8bit', '', 'Frühling für dich: 20 % auf alles', '',
    '--choice', 'Content-Type: multipart/related; boundary=page; type="text/html"', '',
    '--page', 'Content-Type: text/html; charset=utf-8', 'Content-Transfer-Encoding: quoted-printable', '', quoted(utf8(NEWS)),
    '--page', 'Content-Type: image/png; name=logo.png', 'Content-ID: <logo@garden.example>', 'Content-Disposition: inline', 'Content-Transfer-Encoding: base64', '', base64(LOGO),
    '--page', 'Content-Type: image/png; name=photo.png', 'Content-ID: <photo@garden.example>', 'Content-Transfer-Encoding: base64', '', base64(PHOTO), '--page--', '', '--choice--', '',
    '--outer=_1', 'Content-Type: application/pdf', 'Content-Disposition: attachment;', " filename*0*=utf-8''Preisliste%20f%C3%BCr%20;", ' filename*1*=den%20Fr%C3%BChling;', ' filename*2=".pdf"', 'Content-Transfer-Encoding: base64', '', base64(pdf('Price list')),
    '--outer=_1', 'Content-Type: text/csv; charset=utf-8; name="=?utf-8?Q?Gr=C3=B6=C3=9Fen.csv?="', 'Content-Disposition: attachment', '', 'Size;Price', 'Small;12,90', 'Large;24,50',
    '--outer=_1', 'Content-Type: message/rfc822', '', inside, '--outer=_1--', ''));
};

export const signed = (): Uint8Array<ArrayBuffer> => utf8(lines(
  'From: Office <office@example.com>', 'To: anna@example.com', 'Subject: Signed offer', 'Date: Wed, 9 Dec 2026 15:20:00 +0100', 'Content-Type: multipart/signed; protocol="application/pkcs7-signature"; micalg=sha-256; boundary=s', '',
  '--s', 'Content-Type: text/plain; charset=utf-8; format=flowed', '', 'The offer holds until the end of the year, and the price ', 'includes delivery to your door.', '', '> Is delivery ', '> included?',
  '--s', 'Content-Type: application/pkcs7-signature; name=smime.p7s', 'Content-Disposition: attachment; filename=smime.p7s', 'Content-Transfer-Encoding: base64', '', base64(signedAround(utf8('x'))), '--s--', ''));

const sealedMail = (name: string, subject: string, bytes: Uint8Array): Uint8Array<ArrayBuffer> => utf8(lines(
  'From: Office <office@example.com>', 'To: Anna Example <anna@example.com>', `Subject: ${subject}`, 'Date: Wed, 9 Dec 2026 15:20:00 +0100', `Content-Type: application/pkcs7-mime; ${name}; name=smime.p7m`, 'Content-Disposition: attachment; filename=smime.p7m', 'Content-Transfer-Encoding: base64', '', base64(bytes), ''));
export const locked = (): Uint8Array<ArrayBuffer> => sealedMail('smime-type=enveloped-data', 'Confidential figures', LOCKED);
export const sealed = (): Uint8Array<ArrayBuffer> => sealedMail('smime-type=signed-data', 'Sealed, not locked', signedAround(utf8(lines('Content-Type: text/plain; charset=utf-8', '', 'These words stand inside the seal: Grüße.'))));

/** Cut off while its picture was still arriving; the end mark never came. */
export const damaged = (): Uint8Array<ArrayBuffer> => {
  const whole = utf8(lines('From: Anna Example <anna@example.com>', 'To: office@example.com', 'Subject: Photo of the damage', 'Date: Tue, 8 Dec 2026 18:02:00 +0100', 'Content-Type: multipart/mixed; boundary=b', '',
    '--b', 'Content-Type: text/plain; charset=utf-8', '', 'Here is the photo you asked for.', '--b', 'Content-Type: image/png; name=damage.png', 'Content-Transfer-Encoding: base64', '', base64(PHOTO), '--b--', ''));
  return whole.slice(0, whole.length - 900);
};

export const long = (): Uint8Array<ArrayBuffer> => utf8(lines(
  'From: Reports <reports@example.com>', `To: ${Array.from({ length: 400 }, (_, at) => `reader${at + 1}@example.com`).join(',\r\n ')}`, 'Subject: Every booking of the year', 'Date: Thu, 31 Dec 2026 23:00:00 +0100', 'Content-Type: multipart/mixed; boundary=m', '',
  '--m', 'Content-Type: text/html; charset=utf-8', '', '<html><body><h1>Bookings</h1><table>', ...Array.from({ length: 15_000 }, (_, at) => `<tr><td>${at + 1}</td><td>Booking number ${at + 1}</td><td align="right">${(at * 7) % 1000},00</td></tr>`), '</table><p>The last line</p></body></html>',
  ...Array.from({ length: 30 }, (_, at) => lines('--m', `Content-Type: text/plain; name="Part ${at + 1}.txt"`, 'Content-Disposition: attachment', '', `Words of part ${at + 1}`)), '--m--', ''));

export const onlyFiles = (): Uint8Array<ArrayBuffer> => utf8(lines(
  'From: scanner@example.com', 'To: anna@example.com', 'Subject:', 'Date: Tue, 8 Dec 2026 07:10:00 +0100', 'Content-Type: multipart/mixed; boundary=f', '', '--f', 'Content-Type: text/html', '', '<html><body><div>&nbsp;</div></body></html>',
  '--f', 'Content-Type: application/octet-stream; name="Scan 0001.pdf"', 'Content-Transfer-Encoding: base64', '', base64(pdf('Scan')), '--f--', ''));

const SAVED = `<!DOCTYPE html><html><head><link rel="stylesheet" href="css/look.css"><title>Opening hours</title></head><body><div class="top"><img src="../pictures/logo.png" alt="Garden shop"></div>
<h1>Opening hours</h1><p>We are open on every day of the week, also on public holidays.</p><table class="hours"><tr><th>Monday to Friday</th><td>9:00–18:00</td></tr><tr><th>Saturday</th><td>9:00–13:00</td></tr></table>
<p><a href="contact.html">How to find us</a></p><img src="https://pictures.example.net/map.png" width="400" height="200" alt="Map"><iframe src="cid:frame-1@mhtml.blink"></iframe></body></html>`;

/** As a browser saves a page. */
export const savedPage = (): Uint8Array<ArrayBuffer> => utf8(lines(
  'From: <Saved by Blink>', 'Snapshot-Content-Location: https://www.example.org/shop/hours.html', 'Subject: Opening hours', 'Date: Sat, 5 Dec 2026 12:00:00 -0000', 'MIME-Version: 1.0', 'Content-Type: multipart/related; type="text/html"; boundary="----B"', '', '',
  '------B', 'Content-Type: text/html', 'Content-ID: <frame-0@mhtml.blink>', 'Content-Transfer-Encoding: quoted-printable', 'Content-Location: https://www.example.org/shop/hours.html', '', quoted(utf8(SAVED)),
  '------B', 'Content-Type: text/css', 'Content-Transfer-Encoding: quoted-printable', 'Content-Location: https://www.example.org/shop/css/look.css', '', quoted(utf8('@charset "utf-8"; body{font-family:Georgia,serif;margin:0 auto;max-width:640px;padding:20px;color:#24322b}\n.top{background:url(../../pictures/logo.png) right / 60px no-repeat #eef3ee;padding:12px} .hours th{text-align:left;padding-right:20px}')),
  '------B', 'Content-Type: image/png', 'Content-Transfer-Encoding: base64', 'Content-Location: https://www.example.org/pictures/logo.png', '', base64(LOGO),
  '------B', 'Content-Type: text/html', 'Content-ID: <frame-1@mhtml.blink>', '', '<p>A page in the page</p>', '------B--', ''));

export function files(): { name: string; mime: string; bytes: Uint8Array }[] {
  const mail = (name: string, bytes: Uint8Array) => ({ name, mime: 'message/rfc822', bytes });
  return [
    mail('Answer.eml', ordinary()), mail('Newsletter.eml', newsletter()), mail('Signed.eml', signed()), mail('Sealed.eml', sealed()), mail('Encrypted.eml', locked()),
    mail('Cut off.eml', damaged()), mail('Very long.eml', long()), mail('Only files.eml', onlyFiles()),
    mail('No mail.eml', Uint8Array.from({ length: 600 }, (_, at) => (at * 73) & 255)), mail('Empty.eml', new Uint8Array(0)),
    { name: 'Opening hours.mhtml', mime: 'multipart/related', bytes: savedPage() },
  ];
}
