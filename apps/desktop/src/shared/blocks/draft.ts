// The `draft` block (a mail the person sends themselves) outside its card: its plain text and its mailto link.
// Owns: those two forms and who `to` names. Never: sends anything.

/** "To", "Subject" and the text – what a messenger shows. */
export function draftText({ to, subject, text }: Record<string, unknown>): string {
  const head = [to ? `To: ${to}` : '', subject ? `Subject: ${subject}` : ''].filter(Boolean).join('\n');
  return [head, String(text ?? '')].filter(Boolean).join('\n\n');
}

/** The longest mailto link: Windows cuts or drops long ones (its limit is about 2000 characters). */
const MAILTO_MAX = 1800;
const ADDRESS = /[^\s<>(),;:"']+@[^\s<>(),;:"']+/g;

/**
 * Who `to` names: each address with the name written before it. A name left over without an address is kept as an entry
 * with an empty one; no address at all gives an empty list.
 */
export function recipients(to: string): { name: string; address: string }[] {
  const nameOf = (part: string) => part.replace(/^[\s>,;"']+|[\s<,;"']+$/g, '');
  const list: { name: string; address: string }[] = [];
  let end = 0;
  for (const match of to.matchAll(ADDRESS)) {
    list.push({ name: nameOf(to.slice(end, match.index)), address: match[0] });
    end = match.index + match[0].length;
  }
  const rest = nameOf(to.slice(end));
  if (list.length && rest) list.push({ name: rest, address: '' });
  return list;
}

/**
 * The mailto link of a draft; undefined when `to` holds no address, or when addresses and subject alone are too long for
 * one. A text that does not fit ends with "…" and `cut` is true: the card says so, and Copy has the whole text.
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
  if (head.length + mark.length > MAILTO_MAX) return undefined;
  let url = head;
  for (const char of text) { // by character: an emoji is never halved
    const next = encode(char);
    if (url.length + next.length + mark.length > MAILTO_MAX) break;
    url += next;
  }
  return { url: url + mark, cut: true };
}
