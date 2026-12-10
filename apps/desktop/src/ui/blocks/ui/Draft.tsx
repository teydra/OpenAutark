// `draft` block: a mail the person sends themselves – To, Subject, the text as written, "Open in mail" and "Copy",
// equal in weight (on a PC without a mail program "Open in mail" only opens its setup).
// Owns: the card. Never: sends anything or offers a "Send".

import type { UiBlock } from '../../../shared/blocks/catalog.ts';
import { draftText, mailtoLink } from '../../../shared/blocks/draft.ts';
import { Button } from '../../lib/ui.tsx';
import { CopyButton } from '../CodeBlock.tsx';
import { openLink } from '../host.ts';
import { s } from './util.ts';

export function Draft(props: { block: UiBlock }) {
  const to = s(props.block.to);
  const subject = s(props.block.subject);
  const text = s(props.block.text);
  const mail = mailtoLink(to, subject, text);
  return (
    <div class="b-draft">
      {props.block.title && <div class="b-title">{props.block.title}</div>}
      {(to || subject) && (
        <dl class="b-draft-head">
          {to && <><dt>To</dt><dd>{to}</dd></>}
          {subject && <><dt>Subject</dt><dd>{subject}</dd></>}
        </dl>
      )}
      <div class="b-draft-text">{text}</div>
      {!mail && <div class="b-step-sub">No email address yet</div>}
      {mail?.cut && <div class="b-step-sub">Too long for the mail link: “Open in mail” takes only the start. Copy has the whole text.</div>}
      <div class="b-draft-actions">
        {mail && <Button onClick={() => openLink(mail.url)}>Open in mail</Button>}
        <CopyButton text={draftText({ subject, text })} words />
      </div>
    </div>
  );
}
