// A web page of any size in the pane (the owner, 25.12.2026: no more "too large to show here"): its bytes come piece by
// piece, with the share that is here, then it stands as a page in the same locked frame as a short one (HtmlPage.tsx). Of
// a page larger than one frame can draw the start stands, and one line under it says how much that is (page-text.ts) and
// opens the rest as text, which has no limit (LongText.tsx). Where that start holds nothing to see yet, only data, or where
// a page draws itself with a script (a chart saved as a page), it says so and offers the text, instead of an empty page.
// That is told from its code, not from what the frame paints: so the page itself is one press away too, and a page that may
// show less than it holds has its text one press away. A phone asks before it loads a large one over its link, as for every
// file (blocks/ui/media-link.tsx).
// Owns: loading a page, that button and that line. Never: runs a page's scripts.

import type { ComponentChildren } from 'preact';
import { useEffect, useMemo, useState } from 'preact/hooks';
import { LoadingShare, MediaNote } from '../../blocks/ui/media-link.tsx';
import { PREVIEW_MAX } from '../../lib/files.ts';
import { fileSize } from '../../lib/format.ts';
import { platform } from '../../lib/platform.ts';
import { errorText } from '../../lib/rpc.ts';
import { Icon } from '../../lib/ui.tsx';
import { onPhoneLink } from '../../pwa/phone-link.ts';
import { HtmlPage } from '../HtmlPage.tsx';
import { FileBytes } from './bytes.ts';
import { LongText, type LongTextProps } from './LongText.tsx';
import { PAGE_LIMIT, PAGE_LIMIT_PHONE, pageText, type PageText } from './page-text.ts';

/**
 * `here`: its bytes are on this device already, so nothing is asked before they load. `way`: words, `open`: a button, how a
 * page that cannot stand here opens elsewhere. Another file, or the same one read anew, gets another `key`.
 */
export function LongPage(props: { here?: boolean; way?: string; open?: ComponentChildren } & Pick<LongTextProps, 'name' | 'ask' | 'notText' | 'reload' | 'note' | 'children' | 'menu'>) {
  const limit = platform === 'desktop' ? PAGE_LIMIT : PAGE_LIMIT_PHONE;
  const [attempt, setAttempt] = useState(0);
  const [asked, setAsked] = useState(() => props.here === true || !onPhoneLink());
  const [size, setSize] = useState(0);
  const [share, setShare] = useState(0);
  const [failed, setFailed] = useState('');
  const [page, setPage] = useState<PageText | null | undefined>(undefined); // null: its bytes are no text
  const [asText, setAsText] = useState(false);
  const [anyway, setAnyway] = useState(false); // drawn although nothing to see was found in it
  const life = useMemo(() => ({ over: false }), []);
  const file = useMemo(() => new FileBytes((offset) => props.ask(offset, () => !life.over)), [attempt]);
  useEffect(() => () => { life.over = true; }, []);
  useEffect(() => {
    let alive = true;
    const load = async () => {
      const whole = await file.size();
      if (!alive) return;
      setSize(whole);
      if (!asked && whole > PREVIEW_MAX) return;
      const read = await pageText(file, limit, (part) => { if (alive) setShare(part); }, () => alive);
      if (alive) setPage(read);
    };
    load().catch((error: unknown) => { if (alive) setFailed(errorText(error)); });
    return () => { alive = false; };
  }, [file, asked]);
  const cut = !!page && page.shown < page.size;
  const bare = !!page && !page.seen && (cut || page.script);
  const empty = bare && !anyway;
  const less = !!page && (cut || page.script || !page.seen); // the frame may show less than the file holds
  const drawn = useMemo(() => page && !empty && <HtmlPage html={page.text} title={props.name} />, [page, empty]); // checking a large page takes a moment: once, not at every render

  if (page === null) return <>{props.notText}</>;
  const showPage = <button type="button" class="button secondary" onClick={() => { setAnyway(true); setAsText(false); }}>Show as page</button>;
  if (less && asText) {
    return (
      <LongText name={props.name} ask={props.ask} notText={props.notText} from={cut && !bare ? { at: page.shown, into: 0 } : undefined} reload={props.reload} note={props.note} menu={props.menu}>
        {!(cut && bare) && showPage}
        {props.children}
      </LongText>
    );
  }
  const showText = <button type="button" class="button secondary" onClick={() => setAsText(true)}>Show as text</button>;
  const words = props.reload ? 'Changed on disk' : [cut && !empty ? `The first ${fileSize(page.shown)} of ${fileSize(page.size)}` : page && fileSize(page.size), page?.script && !empty && "Scripts don't run here", props.note].filter(Boolean).join(' · ');
  let first;
  if (failed) first = <MediaNote text={`Couldn't load this page. ${failed}`}><button type="button" class="button secondary" onClick={() => { setFailed(''); setShare(0); setAttempt((n) => n + 1); }}>Try again</button></MediaNote>;
  else if (!asked && size > PREVIEW_MAX) first = <button type="button" class="b-media-load" onClick={() => setAsked(true)}><Icon name="file" size={18} /><span>Load page · {fileSize(Math.min(size, limit.bytes))}</span></button>;
  else if (empty) first = <MediaNote text={`This page ${cut ? "starts with so much data that it can't be shown as a page here" : "seems to need its scripts to show anything, and scripts don't run here"}.${props.way ? ` ${props.way}` : ''}`}>{props.open}{!cut && showPage}{showText}</MediaNote>;
  else first = <LoadingShare noun="page" share={share} />;
  return (
    <div class="long-text">
      {drawn || <div class="long-text-first">{first}</div>}
      {(cut || (less && !empty) || props.note || props.reload || props.children) && (
        <div class="pane-foot" {...props.menu}>
          <span class="pane-foot-text">{words}</span>
          <div class="long-text-buttons">
            {props.reload && <button type="button" class="button secondary" onClick={props.reload}>Reload</button>}
            {less && !empty && showText}
            {props.children}
          </div>
        </div>
      )}
    </div>
  );
}
