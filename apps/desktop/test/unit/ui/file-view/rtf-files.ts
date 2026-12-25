// RTF written as bytes, including an escaped picture, an old-style list and an email with alternate plain text.
// Owns: examples shared by the tests and the phone lab. Never: reads a message or document from the machine.

import { png, type MadeFile } from './word-files.ts';

export const rtf = (text: string): Uint8Array<ArrayBuffer> => new Uint8Array(Buffer.from(text, 'latin1'));

export function files(): MadeFile[] {
  const logo = png(108, 108, (x, y) => (x - 54) ** 2 + (y - 54) ** 2 > 2200 ? [0, 0, 0, 0] : x + y > 115 ? [248, 188, 63, 255] : [23, 77, 114, 255]);
  const raw = String.raw;
  const order = raw`{\rtf1\ansi\ansicpg1252\deff0
{\fonttbl{\f0\fswiss\fcharset0 Arial;}{\f1\froman\fcharset0 Georgia;}}
{\colortbl;\red23\green77\blue114;\red250\green240\blue200;}
{\header\pard\cf1 OPEN STUDIO\tab 08\par}
{\footer\pard Prepared for the workshop\par}
{\pict\pngblip\picwgoal680\pichgoal680 ` + logo.toString('hex') + raw`}
\pard\sa160{\f1\fs40\b\cf1 Materials order}\par
\pard\sa120 Order for the {\i summer course} in K\'f6ln.\par
{\*\unknown ignore {\b me}}\pard
\trowd\trhdr\cellx3100\cellx4600\intbl\b Item\cell Boxes\b0\cell\row
\trowd\cellx3100\cellx4600\intbl Paper\cell 12\cell\row
\trowd\cellx3100\cellx4600\intbl Ink\cell 4\cell\row
\pard\sb160{\pntext 1.\tab}Check stock.\par
\pard{\listtext 2.\tab}Deliver by {\highlight2 Friday}.\par
\pard{\field{\*\fldinst HYPERLINK "https://example.org/orders"}{\fldrslt \ul\cf1 View order}}\par}`;
  const mail = raw`{\rtf1\ansi\fromhtml1\ansicpg1252
{\*\htmltag19 <html>}{\*\htmltag34 <head><style>.x {color:red}</style></head>}
{\*\htmltag50 <body>}{\*\htmltag64 <p>}New &amp; revised{\*\htmltag72 </p>}
\htmlrtf Alternate text\par\htmlrtf0
{\*\htmltag64 <p>}Meet at 5.{\*\htmltag72 </p>}{\*\htmltag58 </body></html>}}`;
  const file = (name: string, text: string): MadeFile => ({ name, mime: 'application/rtf', bytes: rtf(text) });
  return [
    file('Order.rtf', order),
    file('Invitation.rtf', raw`{\rtf1\ansi\deff0\pard\qc{\fs36\b Invitation}\par Please join us in the studio.\par}`),
    file('Mail.rtf', mail),
    file('Damaged.rtf', raw`{\rtf1\ansi\bin500 short}`),
  ];
}
