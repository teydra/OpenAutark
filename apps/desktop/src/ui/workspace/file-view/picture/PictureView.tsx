// A photo fills the available space. Pages of a scan follow one another, with pixels only for pages on screen.
// Owns: loading, pinch zoom and the lifetime of those canvases. Never: reads a picture format itself.
import { useEffect, useRef, useState } from 'preact/hooks';
import { Spinner } from '../../../lib/ui.tsx';
import { CannotDraw, Parsed, whyNot } from '../Parsed.tsx';
import { useZoom } from '../pdf/zoom.ts';
import type { ViewFile, ViewProps } from '../view-file.ts';
import type { Bytes } from './bounds.ts';
import { photo } from './heif.ts';
import { display, paint, type Picture } from './paint.ts';
import { scans } from './tiff.ts';

function parse(bytes: Bytes, file: ViewFile): Picture[] {
  if (bytes[0] === 73 || bytes[0] === 77) return scans(bytes).map((scan) => ({ scan }));
  return [{ ...photo(bytes), blob: file.blob }];
}

function Page({ page, name, limit, position }: { page: Picture; name: string; limit: number; position: string }) {
  const box = useRef<HTMLDivElement>(null);
  const surface = useRef<HTMLCanvasElement>(null);
  const [state, setState] = useState<{ preview: boolean } | { error: string } | null>(null);
  useEffect(() => {
    const canvas = surface.current!;
    let task: AbortController | undefined;
    function leave() {
      task?.abort();
      task = undefined;
      canvas.width = canvas.height = 0;
    }
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) { leave(); setState(null); return; }
      if (task) return;
      task = new AbortController();
      const { signal } = task;
      paint(canvas, page, limit, signal).then(
        (preview) => { if (!signal.aborted) setState({ preview }); },
        (error: unknown) => { if (!signal.aborted) setState({ error: whyNot(error) || 'The picture could not be read.' }); },
      );
    });
    observer.observe(box.current!);
    return () => { observer.disconnect(); leave(); };
  }, [page]);
  const { width, height } = display(page);
  return (
    <div class="picture-slot" ref={box} style={{ aspectRatio: width + ' / ' + height }}>
      <canvas class="picture-image" ref={surface} role="img" aria-label={name + position}
        style={{ visibility: state && 'preview' in state ? 'visible' : 'hidden' }} />
      {!state ? <Spinner label="Loading picture" /> : 'error' in state ? <CannotDraw name={name + position} why={state.error} />
        : state.preview && <span class="picture-preview">Only a small preview is available.</span>}
    </div>
  );
}

function Pages({ pages, name }: { pages: Picture[]; name: string }) {
  const host = useRef<HTMLDivElement>(null);
  useZoom(host);
  const single = pages.length === 1;
  return (
    <div class="picture-scroll" ref={host}>
      <div class="picture-pages">
        {pages.map((page, index) => (
          <Page key={index} page={page} name={name} limit={single ? 4_000_000 : 2_500_000}
            position={single ? '' : ' · ' + (index + 1) + ' of ' + pages.length} />
        ))}
      </div>
    </div>
  );
}

export default function PictureView({ file }: ViewProps) {
  if (file.blob.size > 96_000_000) {
    return <CannotDraw name={file.name} why="The picture is too large to show here." />;
  }
  return <Parsed file={file} parse={parse}>{(pages) => <Pages pages={pages} name={file.name} />}</Parsed>;
}
