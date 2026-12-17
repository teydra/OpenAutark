// Team pattern files (resources/patterns/*.md and the rows saved or imported earlier): front matter (name, description,
// version, tags, optional) + notes for the manager + one "## <Agent name>" section per role. An agent reads the whole
// text through patterns.load; the library lists a pattern by these summary fields and its role count. Round Schlank
// 26.11.2026: the role lines (template, reportsTo, …) are read by the agent from the text, not parsed here.
//
//   ---
//   name: Research team
//   description: A research lead and two researchers.
//   version: 1
//   ---
//   When it fits and how to grow it …
//
//   ## Research lead
//   template: researcher
//   Plans the questions …
//
// Owns: reading a pattern's summary. Never: grants rights or turns the text into agents.

import { WorkforceError } from '../../shared/errors.ts';
import { PATTERN_MAX_CHARS } from '../../shared/model/team-start.ts';
import { asList, asText, frontMatter } from '../importers/yaml-lite.ts';

export interface ParsedPattern {
  name: string;
  description: string;
  version: string;
  tags: string[];
  optional: boolean;
  /** The number of "## <agent>" sections (at most 30). */
  roles: number;
}

const MAX_ROLES = 30;

/** At most `max` UTF-16 units, backing off one when the cut would leave half a surrogate pair. */
function cut(value: string, max: number): string {
  const end = /[\uD800-\uDBFF]/.test(value[max - 1] ?? '') && /[\uDC00-\uDFFF]/.test(value[max] ?? '') ? max - 1 : max;
  return value.slice(0, end);
}

/** Parses a pattern file's summary; throws a user-safe error when it is not one. */
export function parsePattern(source: string): ParsedPattern {
  if (source.length > PATTERN_MAX_CHARS) throw new WorkforceError('bad_request', 'This pattern is too large.');
  const parsed = frontMatter(source);
  const name = asText(parsed?.data.name);
  if (!parsed || !name) throw new WorkforceError('bad_request', 'A pattern starts with front matter that has a name.');
  const roles = Math.min(parsed.body.match(/^##\s+.+$/gm)?.length ?? 0, MAX_ROLES);
  if (!roles) throw new WorkforceError('bad_request', 'A pattern has at least one "## <agent>" section.');
  return {
    name: cut(name, 80),
    description: cut(asText(parsed.data.description) ?? '', 500),
    version: cut(asText(parsed.data.version) ?? '1', 32),
    tags: asList(parsed.data.tags).slice(0, 12).map((tag) => cut(tag, 40)),
    optional: /^(true|yes|1)$/i.test((asText(parsed.data.optional) ?? '').trim()),
    roles,
  };
}
