// A mail on the screen (24.12.2026), whatever file it came out of (model.ts): who wrote to whom and when, the files as a list, and
// the words. A mail laid out as a page stands in HtmlPage's locked frame, which cannot say how tall it is: so the head keeps to the
// upper part and the page scrolls below it. Links are dead in that frame, so they are offered as a list, each with the address it
// really leads to. Plain words scroll together with the head.
// Owns: that drawing, also for Outlook's files. Never: puts a mail's HTML anywhere but into HtmlPage, or loads anything from the internet.

import type { ComponentChildren } from 'preact';
import { useMemo, useState } from 'preact/hooks';
import { fileSize, fullDate } from '../../../lib/format.ts';
import { toastError } from '../../../lib/toasts.ts';
import { Icon } from '../../../lib/ui.tsx';
import { HtmlPage } from '../../HtmlPage.tsx';
import { TEXT_SHOWN } from '../PlainViews.tsx';
import type { ViewFile } from '../view-file.ts';
import type { Mail, MailAddress, MailFile } from './model.ts';
import { ELEMENTS_SHOWN, pageOf, type MailLink } from './page.ts';
import { textBlocks } from './text.ts';

/** Rows of a long list each tap adds. */
const STEP = 100;
const PEOPLE_SHOWN = 3;
const FILES_SHOWN = 4;

/** The first rows of a list, and the rest by taps. `all`: what the first tap says when it brings everything. */
function Rows<T>(props: { items: T[]; first: number; all?: string; row(item: T, index: number): ComponentChildren }) {
  const [shown, setShown] = useState(props.first);
  const { length } = props.items;
  return (
    <>
      {props.items.slice(0, shown).map(props.row)}
      {length > shown && (
        <button type="button" class="mail-row mail-rows-more" onClick={() => setShown((n) => n + STEP)}>{length - shown <= STEP && props.all ? props.all : 'Show more'}</button>
      )}
    </>
  );
}

function Fold(props: { label: ComponentChildren; children: ComponentChildren }) {
  const [open, setOpen] = useState(false);
  return (
    <div class="mail-fold">
      <button type="button" class="mail-row" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name={open ? 'caret-down' : 'caret-right'} size={14} /><span class="mail-row-name">{props.label}</span>
      </button>
      {open && <div class="mail-fold-in">{props.children}</div>}
    </div>
  );
}

const nameOf = (person: MailAddress): string => person.name || person.address;
const inFull = (person: MailAddress): string => (person.name && person.address ? `${person.name} <${person.address}>` : nameOf(person));

function People({ label, people }: { label: string; people: MailAddress[] }) {
  if (!people.length) return null;
  const word = <span class="mail-label">{label}</span>;
  if (people.length <= PEOPLE_SHOWN) return <p class="mail-people">{word} {people.map(inFull).join(', ')}</p>;
  return (
    <Fold label={<>{word} {people.slice(0, PEOPLE_SHOWN).map(nameOf).join(', ')} and {people.length - PEOPLE_SHOWN} more</>}>
      <Rows items={people} first={STEP} row={(person, index) => <p key={index} class="mail-people">{inFull(person)}</p>} />
    </Fold>
  );
}

function Files({ files, onOpen }: { files: MailFile[]; onOpen(inner: ViewFile): void }) {
  const open = (file: MailFile) => {
    try { onOpen({ name: file.name, mime: file.mime, blob: new Blob([file.bytes()], { type: file.mime }) }); } catch (error) { toastError(error, "Couldn't open the file"); }
  };
  if (!files.length) return null;
  return (
    <div class="mail-files">
      <Rows items={files} first={files.length > FILES_SHOWN ? FILES_SHOWN - 1 : FILES_SHOWN} all={`Show all ${files.length} files`} row={(file, index) => (
        <button key={index} type="button" class="mail-row" onClick={() => open(file)}>
          <Icon name="paperclip" size={18} /><span class="mail-row-name">{file.name}</span><span class="mail-size">{fileSize(file.size)}</span>
        </button>
      )} />
    </div>
  );
}

function Links({ links, where }: { links: MailLink[]; where: string }) {
  if (!links.length) return null;
  return (
    <Fold label={`Links ${where} (${links.length})`}>
      <Rows items={links} first={STEP} row={(link) => (
        <a key={link.href} class="mail-row mail-link" href={link.href} target="_blank" rel="noreferrer noopener">
          <span class="mail-row-name">{link.text || link.to}</span>{link.text && link.text !== link.to && <span class="mail-link-to">{link.to}</span>}
        </a>
      )} />
    </Fold>
  );
}

/** Where a saved page came from; null for a page saved from a disk. */
function webAddress(address: string): URL | null {
  try { const url = new URL(address); return url.protocol === 'https:' || url.protocol === 'http:' ? url : null; } catch { return null; }
}

function Who({ mail }: { mail: Mail }) {
  const sent = typeof mail.sent === 'number' ? fullDate(mail.sent) : mail.sent;
  const from = mail.kind === 'page' ? webAddress(mail.address) : null;
  return (
    <>
      <h2 class="mail-subject">{mail.subject || (mail.kind === 'page' ? 'Page without a title' : 'No subject')}</h2>
      {mail.from.length > 0 && <p class="mail-from">{mail.from.map((person, index) => <span key={index}><b>{nameOf(person)}</b>{person.name && person.address && <span class="mail-address"> {person.address}</span>} </span>)}</p>}
      {from && <p class="mail-from"><a href={from.href} target="_blank" rel="noreferrer noopener">{from.host}</a></p>}
      {sent && <p class="mail-date">{mail.kind === 'page' ? `Saved ${sent}` : sent}</p>}
      <People label="To" people={mail.to} />
      <People label="Cc" people={mail.cc} />
      <People label="Bcc" people={mail.bcc} />
    </>
  );
}

function Words({ text }: { text: string }) {
  const [shown, setShown] = useState(TEXT_SHOWN);
  const blocks = useMemo(() => textBlocks(text.slice(0, shown)), [text, shown]);
  return (
    <div class="mail-words">
      {blocks.map((block, index) => (
        <div key={index} class={block.quoted ? 'mail-quote' : undefined}>
          {block.runs.map((run) => (run.href ? <a href={run.href} target="_blank" rel="noreferrer noopener">{run.text}</a> : run.text))}
        </div>
      ))}
      {text.length > shown && <button type="button" class="button secondary file-view-more" onClick={() => setShown((n) => n + TEXT_SHOWN)}>Show more</button>}
    </div>
  );
}

/** `mail` keeps its identity while it is shown (Parsed.tsx does that). A tap on a file hands it to `onOpen`. */
export function MailPage({ mail, onOpen }: { mail: Mail; onOpen(inner: ViewFile): void }) {
  const [most, setMost] = useState(ELEMENTS_SHOWN);
  const sheet = useMemo(() => (mail.html === null ? null : pageOf(mail, most)), [mail, most]);
  const title = mail.subject || 'Mail';
  // the same element as long as the page is the same: a fold opened above it neither cleans it again nor loses its place
  const frame = useMemo(() => sheet && <HtmlPage html={sheet.html} title={title} />, [sheet, title]);
  const page = mail.kind === 'page';
  return (
    <div class={`mail ${frame ? 'mail-framed' : 'file-view-page'}`}>
      <div class="mail-head">
        <Who mail={mail} />
        <Files files={sheet ? sheet.files : mail.files} onOpen={onOpen} />
        {mail.encrypted && <p class="mail-note"><Icon name="lock-simple" size={16} /> This mail is encrypted. Only the recipient's own mail app can open it.</p>}
        {sheet && <Links links={sheet.links} where={page ? 'on this page' : 'in this mail'} />}
        {sheet !== null && sheet.remote > 0 && <p class="mail-note">{page ? 'Some pictures are not in this file, so they are missing here.' : 'Remote pictures are hidden to keep your reading private.'}</p>}
        {sheet !== null && sheet.frames > 0 && <p class="mail-note">Other pages inside this one are not shown.</p>}
      </div>
      {frame && <div class="mail-frame">{frame}</div>}
      {sheet?.more && (
        <div class="mail-rest">
          <p class="pane-note">This is the first part of {page ? 'the page' : 'the mail'}.</p>
          <button type="button" class="button secondary" onClick={() => setMost((n) => n * 5)}>Show more</button>
        </div>
      )}
      {!frame && (mail.text?.trim() ? <Words text={mail.text} /> : !mail.encrypted && <p class="pane-note">{page ? 'This page has no text.' : 'This mail has no text.'}</p>)}
    </div>
  );
}
