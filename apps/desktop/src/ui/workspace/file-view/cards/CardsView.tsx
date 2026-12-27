// An invitation or contact opens as a card. In a long list, search all entries but only draw the first few at once.
// Owns: the list, search and taps to reach a person. Never: loads a remote picture, adds a contact or accepts an invitation.

import { useMemo, useState } from 'preact/hooks';
import { BlobImage, CannotDraw, Parsed } from '../Parsed.tsx';
import type { ViewProps } from '../view-file.ts';
import { dates } from './dates.ts';
import { details } from './details.ts';
import { MAX_BYTES, parseCards, type Entry } from './read.ts';

const PAGE = 16;

function Card({ entry, calendar }: { entry: Entry; calendar: ReturnType<typeof dates> }) {
  const { kind, title, subtitle, photo, rows, status } = useMemo(() => details(entry, calendar), [entry, calendar]);
  const [broken, setBroken] = useState(false);
  const [shown, setShown] = useState(30);
  return (
    <article class="cards-entry">
      <header class="cards-head">
        {photo && !broken && <BlobImage blob={photo} class="cards-photo" onError={() => setBroken(true)} />}
        <div>
          {/* without a name of its own the entry is called by its kind, and that is said once */}
          <div class="cards-kind">{title !== kind && kind}{status && <strong>{title !== kind && ' · '}{status}</strong>}</div>
          <h2>{title}</h2>
          {subtitle && <div>{subtitle}</div>}
          {broken && <div>The photo could not be read.</div>}
        </div>
      </header>
      <dl>
        {rows.slice(0, shown).map(({ label, text, href }, i) => (
          <div class="cards-detail" key={i}>
            <dt>{label}</dt>
            <dd>{href ? <a href={href} target="_blank" rel="noreferrer noopener">{text}</a> : text}</dd>
          </div>
        ))}
      </dl>
      {shown < rows.length && <button class="button secondary" type="button" onClick={() => setShown(shown + 30)}>Show more details</button>}
    </article>
  );
}

function Entries({ entries, limited }: ReturnType<typeof parseCards>) {
  const [query, setQuery] = useState('');
  const [shown, setShown] = useState(PAGE);
  const calendar = useMemo(() => dates(document.documentElement.lang || undefined), []);
  const matches = useMemo(() => {
    const term = query.trim().toLowerCase();
    return entries.flatMap((entry, index) => !term || entry.search.includes(term) ? [index] : []);
  }, [entries, query]);
  return (
    <div class="file-view-page cards-page">
      <div class="cards-list">
        {limited && <div role="status">Some entries are incomplete or too large to show.</div>}
        {entries.length > 6 && (
          <div class="cards-search">
            <input type="search" aria-label="Search entries" placeholder="Search entries" value={query} maxLength={128}
              onInput={(event) => { setQuery(event.currentTarget.value); setShown(PAGE); }} />
            <span role="status">{matches.length} of {entries.length}</span>
          </div>
        )}
        {!matches.length && <p>No matches.</p>}
        {matches.slice(0, shown).map((i) => <Card key={i} entry={entries[i]} calendar={calendar} />)}
        {matches.length > shown && <button type="button" class="button secondary" onClick={() => setShown(shown + PAGE)}>Show more</button>}
      </div>
    </div>
  );
}

export default function CardsView({ file }: ViewProps) {
  if (file.blob.size > MAX_BYTES) return <CannotDraw name={file.name} why="This file is too large to read here." />;
  return <Parsed file={file} parse={parseCards}>{(data) => <Entries {...data} />}</Parsed>;
}
