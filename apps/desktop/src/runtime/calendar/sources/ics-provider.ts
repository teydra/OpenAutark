// A calendar added by link as a source (B-041; rebuild C): the link is fetched whole and expanded for the asked window
// (sources/ics.ts), one stream without a cursor – what the link no longer names is gone. Read only: it has no write
// method, so nothing can be saved into it.
// Owns: the link's read. Never: a write, or the address in a log or an error text.

import { SYSTEM_ID } from '../../../shared/ids.ts';
import { WorkforceError } from '../../../shared/errors.ts';
import { fetchIcs, ICS_LIMITS, readIcs } from './ics.ts';
import type { Provider, ProviderDeps, ProviderRead, ReadResult } from './provider.ts';
import type { SourceRecord } from './repo.ts';

const QUERY = 'ics:feed:v1';
const GONE = 'The calendar link is no longer stored. Remove the calendar and add it again.';

export class IcsCalendar implements Provider {
  private readonly d: ProviderDeps;
  constructor(d: ProviderDeps) { this.d = d; }

  async read(source: SourceRecord, { window, zone }: ProviderRead): Promise<ReadResult> {
    if (!source.secretId) throw new WorkforceError('not_found', GONE);
    let url: string;
    try { url = await this.d.s.secrets.use(source.secretId, SYSTEM_ID); } catch { throw new WorkforceError('not_found', GONE); }
    const items = readIcs(await fetchIcs(this.d.fetch, url), window.from, window.to, zone).occurrences;
    // a feed cut at the cap does not say what is gone
    return { streams: [{ calendarId: '', query: QUERY, covers: window, kind: 'snapshot', items, complete: items.length < ICS_LIMITS.occurrences }] };
  }
}
