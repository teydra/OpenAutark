// A strip of pages. Only pictures near the reader get unpacked and have an image element. Keep their shape after they
// leave, and reuse the packed viewer’s first read of each page on the way back (the archive counts every read).
// Owns: the strip, its page placeholders and their lifetime. Never: loads part of another comic.

import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { sniffBinary } from '../../../../shared/files/mime.ts';
import { Spinner } from '../../../lib/ui.tsx';
import { useBlobUrl } from '../Parsed.tsx';
import type { Zip } from '../unzip.ts';

function reader(zip: Zip) {
  const pages = new Map<string, Promise<Blob>>();
  return (name: string) => {
    let page = pages.get(name);
    if (!page) {
      page = zip.read(name).then((bytes) => {
        const mime = bytes && sniffBinary(bytes);
        if (!bytes || !mime?.startsWith('image/')) throw new Error('Missing picture');
        return new Blob([bytes], { type: mime });
      });
      pages.set(name, page);
    }
    return page;
  };
}

function Picture({ read, name, number }: { read: ReturnType<typeof reader>; name: string; number: number }) {
  const frame = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const [blob, setBlob] = useState<Blob | null>(null);
  const [failed, setFailed] = useState(false);
  const url = useBlobUrl(blob);
  useEffect(() => {
    let near = false;
    const watch = new IntersectionObserver(([entry]) => {
      near = entry.isIntersecting;
      setVisible(near);
      if (!near) { setBlob(null); return; }
      read(name).then((value) => { if (near) setBlob(value); }, () => { if (near) setFailed(true); });
    }, { root: frame.current!.parentElement, rootMargin: '600px 0px' });
    watch.observe(frame.current!);
    return () => { near = false; watch.disconnect(); };
  }, [read, name]);
  return (
    <div class="archive-panel" ref={frame}>
      {failed ? <span class="pane-note">Autark can’t show page {number}.</span> : url ?
        <img src={url} alt={name} onError={() => setFailed(true)} onLoad={({ currentTarget: image }) => {
          if (frame.current && image.naturalWidth) frame.current.style.aspectRatio = image.naturalWidth + ' / ' + image.naturalHeight;
        }} /> : visible && <Spinner label={'Loading page ' + number} />}
    </div>
  );
}

export function Comic({ zip, pages }: { zip: Zip; pages: string[] }) {
  const read = useMemo(() => reader(zip), [zip]);
  return (
    <div class="file-view-page archive-comic">
      {pages.map((name, i) => <Picture key={name} name={name} number={i + 1} read={read} />)}
    </div>
  );
}
