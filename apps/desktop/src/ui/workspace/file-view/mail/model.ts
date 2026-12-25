// A mail as the person sees it (24.12.2026), whatever file it came out of: a saved mail and a saved web page (parse-mail.ts) fill it,
// and so can the reader of Outlook's own files. MailPage.tsx draws it. Files keep their bytes packed until somebody opens them, so a
// mail with 30 MB of photos opens as fast as one without.
// Owns: what a mail is, and a safe name for a file in it. Never: reads a format, or draws.

export interface MailAddress {
  /** '' when the mail gives only the address. */
  name: string;
  /** '' when the mail gives only a name. */
  address: string;
}

export interface MailFile {
  name: string;
  /** Its type in small letters, without parameters. */
  mime: string;
  /** Bytes once unpacked; may be a close estimate. */
  size: number;
  /** The content id the mail's page names it by ("cid:…"), without its angle brackets; '' for none. */
  id: string;
  /** The address a saved web page names it by; '' for none. */
  place: string;
  /** Stays in the list of files although the page shows it (a photo sent between the words). Else a picture the page uses is not listed. */
  listed?: boolean;
  /** Unpacks it. Throws, or gives what is left of it, when it is damaged. */
  bytes(): Uint8Array<ArrayBuffer>;
}

export interface Mail {
  /** A saved web page has a title and an address in place of sender and recipients. */
  kind: 'mail' | 'page';
  subject: string;
  from: MailAddress[];
  to: MailAddress[];
  cc: MailAddress[];
  bcc: MailAddress[];
  /** When it was sent, in milliseconds; the file's own words when they are no date a computer knows; null for none (a draft). */
  sent: number | string | null;
  /** Where the page lay, also a folder on somebody's disk; '' for none. Pictures it names without a full address are looked up from here. */
  address: string;
  /** Its words as a page; pictures out of the mail stand in it as "cid:<id>". null when it has only plain words. */
  html: string | null;
  /** Its plain words; null when it has none. */
  text: string | null;
  /** Its words are locked with a key only the recipient's mail app has: html and text hold at most what stands outside the lock. */
  encrypted: boolean;
  files: MailFile[];
}

/** Pictures a page can draw; any other stays in the list of files. */
export const DRAWN = /^image\/(png|x-png|apng|jpeg|jpg|pjpeg|gif|webp|avif|bmp|svg\+xml|x-icon|vnd\.microsoft\.icon)$/;

const ENDINGS: Record<string, string> = {
  'application/pdf': 'pdf', 'application/zip': 'zip', 'application/json': 'json', 'application/rtf': 'rtf', 'application/msword': 'doc', 'application/vnd.ms-excel': 'xls', 'application/vnd.ms-powerpoint': 'ppt',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx', 'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
  'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/pjpeg': 'jpg', 'image/png': 'png', 'image/x-png': 'png', 'image/gif': 'gif', 'image/webp': 'webp', 'image/svg+xml': 'svg', 'image/bmp': 'bmp', 'image/tiff': 'tiff', 'image/heic': 'heic', 'image/avif': 'avif',
  'text/plain': 'txt', 'text/html': 'html', 'text/csv': 'csv', 'text/calendar': 'ics', 'application/ics': 'ics', 'text/vcard': 'vcf', 'text/x-vcard': 'vcf', 'text/markdown': 'md',
  'message/rfc822': 'eml', 'message/delivery-status': 'txt', 'text/rfc822-headers': 'txt', 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/wav': 'wav', 'audio/ogg': 'ogg', 'video/mp4': 'mp4', 'video/quicktime': 'mov',
};

/** Characters that turn the reading direction or hide: they make "invoice-fdp.exe" read as another file. */
const HIDDEN = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g;

/** One line of a stranger's words, safe to show as a name or a title. */
export const oneLine = (text: string, max = 1000): string => text.slice(0, max * 4).replace(/[\r\n\t]+/g, ' ').replace(HIDDEN, '').replace(/ {2,}/g, ' ').trim().slice(0, max);

/** The name a file in a mail is shown and saved by: no folders, nothing hidden, and with an ending its type gives when it has none. */
export function fileName(given: string, mime: string, instead = 'Attachment'): string {
  const plain = oneLine(given, 500);
  const name = plain.slice(Math.max(plain.lastIndexOf('/'), plain.lastIndexOf('\\')) + 1).trim().slice(-200) || instead;
  const ending = ENDINGS[mime];
  return ending && !/\.\d{0,7}[a-z][a-z0-9]{0,7}$/i.test(name) ? `${name}.${ending}` : name; // "Invoice no.12" has none
}
