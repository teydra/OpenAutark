// `draft` block: a mail the person sends themselves – To, Subject, the text as written (folded after 12 lines), "Open in
// mail" and "Copy". The main button is the way that works: the mail link, or Copy when there is none or it is cut.
// Owns: the card. Never: sends anything or offers a "Send".

import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { UiBlock } from '../../../shared/blocks/catalog.ts';
import { mailtoLink, recipients } from '../../../shared/blocks/draft.ts';
import { Button } from '../../lib/ui.tsx';
import { CopyButton } from '../CodeBlock.tsx';
import { openLink } from '../host.ts';
import { s } from './util.ts';

export function Draft(props: { block: UiBlock }) {
  const to = s(props.block.to);
  const subject = s(props.block.subject);
  const text = s(props.block.text);
  const people = recipients(to);
  const mail = mailtoLink(to, subject, text);
  const tooLong = people.length > 0 && (!mail || mail.cut);
  const primary = !!mail && !mail.cut;
  return (
    <div class="b-draft">
      {props.block.title && <div class="b-title">{props.block.title}</div>}
      <dl class="b-draft-head">
        <dt>To</dt>
        <dd>
          {people.map(({ name, address }, i) => (
            <>{i > 0 && ', '}{name}{name && address && ' '}<span class={name ? 'b-draft-muted' : undefined}>{address}</span></>
          ))}
          {!people.length && <>{to}<span class="b-draft-muted">{to ? ' · no email address yet' : 'No email address yet'}</span></>}
        </dd>
        <dt>Subject</dt>
        {subject
          ? <dd class="b-draft-subject"><span>{subject}</span><CopyButton text={subject} label="Copy subject" /></dd>
          : <dd class="b-draft-muted">No subject</dd>}
      </dl>
      <Text text={text} />
      {tooLong && <div class="b-draft-note">Too long for a mail link – use Copy.</div>}
      <div class="b-draft-actions">
        {mail && <Button variant={primary ? 'primary' : 'secondary'} onClick={() => openLink(mail.url)}>Open in mail</Button>}
        <CopyButton text={text} words={primary ? 'secondary' : 'primary'} />
      </div>
    </div>
  );
}

/** The text, twelve lines high until "Show all" (the button only when there is more). */
function Text(props: { text: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [long, setLong] = useState(false);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || open) return;
    // Observed, not measured once: a card built while hidden has no height yet, and a phone can turn.
    const watch = new ResizeObserver(() => setLong(el.scrollHeight > el.clientHeight + 2));
    watch.observe(el);
    return () => watch.disconnect();
  }, [props.text, open]);
  return (
    <div>
      <div ref={box} class={`b-draft-text${open ? '' : long ? ' folded faded' : ' folded'}`}>{props.text}</div>
      {long && <button type="button" class="text-button" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Show less' : 'Show all'}</button>}
    </div>
  );
}
