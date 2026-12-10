// The `draft` block (a mail the person sends themselves) outside its card: its plain text and its mailto link.
// Owns: those two forms. Never: sends anything.

/** "To", "Subject" and the text – what Copy takes (without "To") and what a messenger shows (with it). */
export function draftText({ to, subject, text }: Record<string, unknown>): string {
  const head = [to ? `To: ${to}` : '', subject ? `Subject: ${subject}` : ''].filter(Boolean).join('\n');
  return [head, String(text ?? '')].filter(Boolean).join('\n\n');
}

/** The longest mailto link: Windows cuts or drops long ones (its limit is about 2000 characters). */
const MAILTO_MAX = 1800;
const ADDRESS = /[^\s<>(),;:"']+@[^\s<>(),;:"']+/g;

/**
 * The mailto link of a draft; undefined when `to` holds no address. A text that does not fit ends with "…" and `cut` is
 * true: the card says so, and Copy has the whole text.
 */
export function mailtoLink(to: string, subject: string, text: string): { url: string; cut: boolean } | undefined {
  const addresses = to.match(ADDRESS);
  if (!addresses) return undefined;
  const list = addresses.map((address) => encodeURIComponent(address).replace('%40', '@')).join(',');
  const head = `mailto:${list}?${subject ? `subject=${encodeURIComponent(subject.replace(/\s+/g, ' '))}&` : ''}body=`;
  const encode = (value: string) => encodeURIComponent(value.replace(/\r?\n/g, '\r\n')); // RFC 6068: CRLF
  const whole = head + encode(text);
  if (whole.length <= MAILTO_MAX) return { url: whole, cut: false };
  const mark = encodeURIComponent('…');
  let url = head;
  for (const char of text) { // by character: an emoji is never halved
    const next = encode(char);
    if (url.length + next.length + mark.length > MAILTO_MAX) break;
    url += next;
  }
  return { url: url + mark, cut: true };
}
