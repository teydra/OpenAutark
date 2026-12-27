// A type sample, from bytes only. Each face has an app-chosen name that no other view uses; it is removed on close.
// Owns: the sample and that face's lifetime. Never: installs a font on the device or asks for a URL.

import { useEffect, useState } from 'preact/hooks';
import { Spinner } from '../../../lib/ui.tsx';
import { CannotDraw } from '../Parsed.tsx';
import type { ViewProps } from '../view-file.ts';

let sequence = 0;
const maxBytes = 16 * 1024 * 1024;

export default function FontView({ file }: ViewProps) {
  const [family, setFamily] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    let face: FontFace | undefined;
    void (async () => {
      if (file.blob.size > maxBytes || file.blob.size < 20) throw new Error();
      const bytes = await file.blob.arrayBuffer();
      if (!alive) return;
      const info = new DataView(bytes);
      const signature = info.getUint32(0);
      if ((signature === 0x774f4646 || signature === 0x774f4632) && info.getUint32(16) > maxBytes) throw new Error();
      const name = 'Specimen' + ++sequence;
      face = await new FontFace(name, bytes).load();
      if (!alive) return;
      document.fonts.add(face);
      setFamily(name);
    })().catch(() => { if (alive) setFamily(''); });
    return () => { alive = false; if (face) document.fonts.delete(face); };
  }, [file]);
  if (family === null) return <Spinner label="Loading font" />;
  if (!family) return <CannotDraw name={file.name} why="This font cannot be displayed here." />;
  return (
    <div class="file-view-page book-specimen">
      <p class="pane-note">{file.name}</p>
      <div style={{ fontFamily: family }}>
        <div class="book-initials">Aa</div>
        <p>ABCDEFGHIJKLMNOPQRSTUVWXYZ</p>
        <p>abcdefghijklmnopqrstuvwxyz</p>
        <p>0123456789 · ÄÖÜ äöü ß</p>
        <p>The quick brown fox jumps over the lazy dog.</p>
      </div>
    </div>
  );
}
