// What stands in a line of a document: words with their look, links, pictures, the marks of notes (24.12.2026). A link leads out of
// the app in a new tab or, inside the document, to its spot; any other address stays plain words. A picture no browser can draw
// leaves a small quiet place that says so.
// Owns: drawing inlines, and Page, which carries what every piece of the page needs. Never: fetches a picture from elsewhere.

import { createContext, type ComponentChildren } from 'preact';
import { useContext, useState } from 'preact/hooks';
import { Icon } from '../../../lib/ui.tsx';
import { BlobImage } from '../Parsed.tsx';
import { points, runStyle, type Style, type Usual } from './looks.ts';
import type { FlowDocument, Inline, Look, Picture } from './model.ts';
import { markKey, noteKey, spotKey } from './parts.ts';

export interface PageFacts { usual: Usual; doc: FlowDocument; /** Scrolls to a spot (parts.ts), drawing up to it first. */ go(key: string): void }
export const Page = createContext<PageFacts | null>(null);
export function usePage(): PageFacts {
  const page = useContext(Page);
  if (!page) throw new Error('A document is drawn by FlowPage');
  return page;
}

/** The size and font of the paragraph a run stands in, and the colour below it. */
export interface Around { size?: number; font?: string; ground: string }

/** A link inside the document. */
export function Jump(props: { to: string; class?: string; label?: string; children: ComponentChildren }) {
  const { go } = usePage();
  const act = (event: Event) => { event.preventDefault(); go(props.to); };
  return <a class={props.class} role="link" tabIndex={0} aria-label={props.label} onClick={act} onKeyDown={(event) => { if (event.key === 'Enter') act(event); }}>{props.children}</a>;
}

function Linked({ link, children }: { link?: string; children: ComponentChildren }) {
  if (link?.startsWith('#')) return <Jump to={spotKey(link.slice(1))} class="word-jump">{children}</Jump>;
  if (link && /^(?:https?:\/\/|mailto:|tel:)/i.test(link)) return <a class="word-link" href={link} target="_blank" rel="noreferrer noopener">{children}</a>;
  return <>{children}</>;
}

const share = (value: number | undefined): number => Math.min(Math.max(value ?? 0, 0), 0.95);
const percent = (value: number): string => `${Math.round(value * 10_000) / 100}%`;

function PictureIn({ picture }: { picture: Picture }) {
  const [failed, setFailed] = useState(false);
  const { blob, width, height, alt, crop, round, side } = picture;
  if (!blob || failed) {
    const words = `${alt?.trim() || 'Picture'} – can't be shown here`;
    return <span class="word-missing" title={words}><Icon name="image" size={16} />{(width === undefined || width > 40) && <span>{words}</span>}</span>;
  }
  const style: Style = {};
  if (width) style['--word-wide'] = points(width);
  if (width && height) style.aspectRatio = `${Math.round(width * 100)} / ${Math.max(Math.round(height * 100), 1)}`;
  let inside: Style | undefined;
  if (crop && width && height) {
    const [left, top] = [share(crop.left), share(crop.top)];
    const [across, down] = [Math.max(1 - left - share(crop.right), 0.05), Math.max(1 - top - share(crop.bottom), 0.05)];
    inside = { width: percent(1 / across), height: percent(1 / down), left: percent(-left / across), top: percent(-top / down) };
  }
  const known = width && height ? ' word-sized' : '';
  return (
    <span class={`word-picture${known}${inside ? ' word-cropped' : ''}${round ? ' word-round' : ''}${side ? ` word-${side}` : ''}`} style={style}>
      <BlobImage blob={blob} alt={alt} style={inside} onError={() => setFailed(true)} />
    </span>
  );
}

function Run({ text, look, around }: { text: string; look: Look; around: Around }) {
  const style = runStyle(look, around, usePage().usual, around.ground);
  const names = [style['--word-k'] && 'word-size', look.raise && `word-${look.raise}`].filter(Boolean).join(' ');
  return names || Object.keys(style).length ? <span class={names || undefined} style={style}>{text}</span> : <>{text}</>;
}

function NoteMark({ index }: { index: number }) {
  const note = usePage().doc.notes[index];
  if (!note) return null;
  const comment = note.kind === 'comment';
  return (
    <span class="word-note" data-spot={markKey(index)}>
      <Jump to={noteKey(index)} class={comment ? 'word-note-mark word-comment-mark' : 'word-note-mark'} label={`${comment ? 'Comment' : 'Note'} ${note.mark}`}><span>{note.mark}</span></Jump>
    </span>
  );
}

export function Words({ inlines, around }: { inlines: Inline[]; around: Around }) {
  return (
    <>
      {inlines.map((inline, index) => {
        switch (inline.kind) {
          case 'text': return <Linked key={index} link={inline.link}><Run text={inline.text} look={inline.look} around={around} /></Linked>;
          case 'break': return <br key={index} />;
          case 'picture': return <Linked key={index} link={inline.link}><PictureIn picture={inline.picture} /></Linked>;
          case 'note': return <NoteMark key={index} index={inline.note} />;
          case 'spot': return <span key={index} data-spot={spotKey(inline.name)} />;
          case 'gap': return ' ';
          default: return null;
        }
      })}
    </>
  );
}
