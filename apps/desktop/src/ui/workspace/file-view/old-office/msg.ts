// Saved Outlook messages store long properties as streams, short ones in a fixed-size table.
// Read just the fields the mail view needs. Nothing here interprets mail HTML or a link to a file.
// Owns: MSG addresses, body and files. Never: reads a remote attachment, or opens a nested mail eagerly.

import { lettersOf } from '../mail/letters.ts';
import { fileName, oneLine, type Mail, type MailAddress, type MailFile } from '../mail/model.ts';
import { paragraphsOf, wordsOf } from '../word/model.ts';
import { attached } from './attached.ts';
import { alphabet, check, large, u16, u32, wide, type Bytes } from './binary.ts';
import { stream, type Storage } from './cfb.ts';
import { expand } from './lzfu.ts';

function properties(folder: Storage, start: number, fallback = 'windows-1252') {
  const values = stream(folder, '__properties_version1.0');
  const offsets = new Map<number, number>();
  if (values) {
    if (values.length > 1024 * 1024) large();
    for (let at = start; at + 16 <= values.length; at += 16) offsets.set(u16(values, at + 2), at + 8);
  }
  function num(key: number) {
    const at = offsets.get(key);
    return at && values ? u32(values, at) : 0;
  }
  function when(key: number) {
    const at = offsets.get(key);
    if (!at || !values) return null;
    const time = Math.floor((u32(values, at + 4) * 4294967296 + num(key)) / 10000) - 11644473600000;
    return time > -11644473600000 && time < 253402300800000 ? time : null;
  }
  const charset = num(0x3ffd) ? alphabet(num(0x3ffd)) : fallback;
  const get = (tag: string) => stream(folder, '__substg1.0_' + tag);
  function text(tag: string, body = false) {
    const unicode = get(tag + '001F');
    const data = unicode ?? get(tag + '001E');
    if (!data) return '';
    if (data.length > (body ? 24 * 1024 * 1024 : 256 * 1024)) large();
    const raw = unicode ? wide(data) : lettersOf(data, charset);
    return body ? raw.replaceAll('\0', '') : oneLine(raw);
  }
  return { text, get, num, when, charset };
}

function address(name: string, email: string): MailAddress[] {
  const place = email.startsWith('/O=') || email.startsWith('/o=') ? '' : email;
  return name || place ? [{ name, address: place }] : [];
}

function attachment(folder: Storage, charset: string): MailFile | null {
  const { get, text } = properties(folder, 8, charset);
  const bytes = get('37010102');
  const embedded = folder.folders.get('__substg1.0_3701000D');
  const id = text('3712').replace(/^<|>$/g, '');
  const place = text('3713');
  const given = text('3707') || text('3704') || text('3001');
  if (embedded && stream(embedded, '__properties_version1.0')) {
    const name = fileName(given || properties(embedded, 24, charset).text('0037'), '', 'Message');
    let size = 0;
    function measure(node: Storage) {
      for (const data of node.streams.values()) size += data.length;
      for (const child of node.folders.values()) measure(child);
    }
    measure(embedded);
    return { name: /\.msg$/i.test(name) ? name : name + '.msg', id, place, size, mime: 'application/vnd.ms-outlook', bytes: () => attached(embedded) };
  }
  if (!bytes) return null;
  const type = text('370E').toLowerCase().split(';')[0];
  const inferred: Record<string, string> = { png: 'png', jpg: 'jpeg', jpeg: 'jpeg', gif: 'gif', webp: 'webp' };
  const ext = given.toLowerCase().split('.').pop()!;
  const mime = /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(type) ? type : Object.hasOwn(inferred, ext) ? 'image/' + inferred[ext] : 'application/octet-stream';
  return { name: fileName(given, mime), id, place, mime, size: bytes.length, bytes: () => bytes };
}

export async function readMsg(root: Storage): Promise<Mail> {
  const { text, get, num, when, charset } = properties(root, 32);
  const recipients = { to: [] as MailAddress[], cc: [] as MailAddress[], bcc: [] as MailAddress[] };
  const files: MailFile[] = [];
  let omitted = false;
  if (root.folders.size > 3000) large();
  for (const [name, folder] of root.folders) {
    if (/^__recip_version1\.0_#/i.test(name)) {
      const row = properties(folder, 8, charset);
      const kind = row.num(0x0c15);
      const line = kind === 2 ? recipients.cc : kind === 3 ? recipients.bcc : recipients.to;
      line.push(...address(row.text('3001'), row.text('39FE') || row.text('3003')));
    } else if (/^__attach_version1\.0_#/i.test(name)) {
      const file = attachment(folder, charset);
      if (file) files.push(file);
      else omitted = true;
    }
  }
  if (!recipients.to.length) recipients.to = address(text('0E04'), '');
  if (!recipients.cc.length) recipients.cc = address(text('0E03'), '');
  if (!recipients.bcc.length) recipients.bcc = address(text('0E02'), '');
  const raw = get('10130102');
  if (raw && raw.length > 24 * 1024 * 1024) large();
  const unicode = raw?.[0] === 255 && raw[1] === 254;
  const encoding = unicode ? 'utf-16le' : num(0x3fde) ? alphabet(num(0x3fde)) : '';
  let html = raw ? lettersOf(raw, encoding).replaceAll('\0', '') : text('1013', true);
  // Outlook can put an empty styled page beside the actual plain message.
  if (html.length < 4000 && !/<(img|svg|input)|background|url\(/i.test(html)) {
    const words = html.replace(/<(style|title)\b[^]*?<\/\1\s*>/gi, '').replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ');
    if (!words.trim()) html = '';
  }
  let plain = text('1000', true);
  if (!html.trim() && !plain.trim()) {
    const rtf = get('10090102');
    if (rtf) {
      const doc = await (await import('../word/rtf.ts')).readRtf(expand(rtf));
      plain = [...paragraphsOf(doc.blocks)].map(wordsOf).join('\n');
      if (doc.cut) plain += '\nOnly the beginning is shown.';
      if (doc.remarks.length) plain += '\n' + doc.remarks.join('\n');
    }
  }
  if (omitted) {
    const note = 'Some attachments are not stored in this message.';
    if (html.trim()) html = '<p>' + note + '</p>' + html;
    else plain += '\n' + note;
  }
  const from = address(text('0C1A') || text('0042'), text('5D01') || text('5D02') || text('0C1F') || text('0065'));
  const subject = text('0037') || text('0E1D');
  const encrypted = /^IPM\.Note\.SMIME$/i.test(text('001A'));
  check(subject || from.length || html || plain || files.length || encrypted);
  return {
    kind: 'mail', subject, from, ...recipients, sent: when(0x0039) ?? when(0x0e06) ?? when(0x3007),
    address: '', html: html.trim() ? html : null, text: plain || null, encrypted, files,
  };
}
