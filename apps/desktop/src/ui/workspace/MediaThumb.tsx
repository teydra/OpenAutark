// R41: the start cell of a Media list row for an image or a video – the kind's icon until its thumbnail is there, then the
// thumbnail (a video's first frame with a small play mark). It asks for the thumbnail only once the row comes within
// NEAR_PX of the visible list (IntersectionObserver; at once where there is none), through media-thumbs.ts. The cell has
// the same size before and after, so nothing in the list moves when a picture arrives; a picture that does not load
// leaves the icon.
// Owns: that cell. Never: makes or scales a thumbnail (the runtime does, media.thumb) or keeps one (media-thumbs.ts).

import { useEffect, useRef, useState } from 'preact/hooks';
import type { MediaInfo } from '../../shared/model/media.ts';
import { rpc } from '../lib/rpc.ts';
import { Icon } from '../lib/ui.tsx';
import { thumbStore } from './media-thumbs.ts';

/** How far below the visible list a row starts asking (about five rows). */
export const NEAR_PX = 200;
const store = thumbStore((fileId) => rpc.call('media.thumb', { fileId }));

/** Whether the list shows a thumbnail for this kind of file. */
export const hasThumb = (kind: MediaInfo['kind']): boolean => kind === 'image' || kind === 'video';

export function MediaThumb(props: { fileId: string; kind: 'image' | 'video' }) {
  const [url, setUrl] = useState<string | null>(() => store.peek(props.fileId) ?? null);
  const [broken, setBroken] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    setBroken(false);
    const known = store.peek(props.fileId);
    setUrl(known ?? null);
    if (known !== undefined) return;
    let alive = true;
    const start = () => { void store.get(props.fileId).then((got) => { if (alive) setUrl(got); }); };
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') { start(); return () => { alive = false; }; }
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) { observer.disconnect(); start(); }
    }, { rootMargin: `${NEAR_PX}px 0px` });
    observer.observe(el);
    return () => { alive = false; observer.disconnect(); };
  }, [props.fileId]);
  const shown = url && !broken;
  return (
    <span ref={ref} class={`media-thumb${shown ? ' has-picture' : ''}`}>
      {shown
        ? <img src={url} alt="" decoding="async" draggable={false} onError={() => { store.drop(props.fileId); setBroken(true); }} />
        : <Icon name={props.kind === 'image' ? 'image' : 'play'} size={16} />}
      {shown && props.kind === 'video' && <span class="media-thumb-play"><Icon name="play" size={10} /></span>}
    </span>
  );
}
