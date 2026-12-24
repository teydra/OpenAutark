// 2.1.113 (22.12.2026): a page of the web as knowledge.open gives it to an agent: whose text it is, the text itself (page.ts,
// read.ts), and for a GitHub repository which skills lie in it and that its scripts are a stranger's program. A page the search
// just looked at (search.ts) opens without a second request.
// Owns: that wording and the length of a part. Never: asks the gate (the tool's own declaration does, tools/builtin/find.ts).

import { randomBytes } from 'node:crypto';
import type { ToolContext } from '../tools/types.ts';
import { externalMarker, stripInvisible } from '../../shared/text/external.ts';
import { siteOfUrl } from '../../shared/model/security-settings.ts';
import { pagesOf } from '../knowledge/open.ts';
import { repoLines } from './github.ts';
import { asker, pageAt, type Outside } from './search.ts';

/** One part of a page: most articles are whole in one (half of the measured ones held under 14,000 characters). */
const PART_CHARS = 20_000;
const OPEN_MS = 25_000;

/** An address of the web, as knowledge.open takes it. */
export const isAddress = (id: string): boolean => /^https?:\/\/[^\s]+$/i.test(id);

/** The text of a page for the agent; throws in words when there is none to read. */
export async function openPage(ctx: ToolContext, out: Outside, address: string, part = 1): Promise<string> {
  const url = new URL(address);
  const ask = asker(ctx, out, OPEN_MS, true);
  const found = await pageAt(ctx, address, ask);
  if ('why' in found && found.kind === 'inside') throw new Error(`Not read: ${found.why}. This reads the open web only; web.fetch reads an address of my own network that I know myself.`);
  if ('why' in found) throw new Error(`Not read: ${found.why}. Another hit may say the same; browser.open shows this one in my browser.`);
  const { text, removed } = stripInvisible(found.text);
  const parts = pagesOf(text, PART_CHARS);
  const at = Math.min(Math.max(1, part), parts.length);
  const end = `[end of their text, ${randomBytes(4).toString('hex')}]`; // a mark no page can write into its own text
  return [
    `${externalMarker({ kind: 'page', site: siteOfUrl(address) || url.hostname })} It goes up to the line ${end}`,
    text.startsWith('# ') ? address : `# ${stripInvisible(found.title).text.replace(/\s+/g, ' ').trim()}\n${address}`,
    ...(removed ? ['Hidden characters were removed from it.'] : []),
    parts[at - 1].trim(),
    end,
    ...(parts.length > 1 ? [`(page ${at} of ${parts.length})`] : []),
    ...(at === 1 ? await repoLines(url, ask) : []),
  ].join('\n\n');
}
