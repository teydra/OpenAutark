// A saved mail (.eml) or a saved web page (.mht, .mhtml) opened in the Media tab (24.12.2026).
// Owns: the way from the file to its drawing. Never: parses (parse-mail.ts) or draws (MailPage.tsx) itself.

import { Parsed } from '../Parsed.tsx';
import type { ViewFile, ViewProps } from '../view-file.ts';
import { MailPage } from './MailPage.tsx';
import { parseMail } from './parse-mail.ts';

const parse = (bytes: Uint8Array<ArrayBuffer>, file: ViewFile) => parseMail(bytes, file.name);

export default function MailView({ file, onOpen }: ViewProps) {
  return <Parsed file={file} parse={parse}>{(mail) => <MailPage mail={mail} onOpen={onOpen} />}</Parsed>;
}
