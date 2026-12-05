// Base prompt templates (`resources/prompts/*.md`) and the tiny template language they use.
// Owns: loading the shipped files once (HTML comments stripped, CRLF normalized), the person's own versions (the open
// file system: <data>/prompts/<name>.md replaces the shipped prompt of that name - every prompt), and rendering `{{key}}`,
// `{{#key}}...{{/key}}` (only when the value is non-empty) and `{{^key}}...{{/key}}` (only when it is empty). Lines that
// become empty because a value or section was empty are dropped, so optional lines leave no gaps. An own version is read
// once and kept until the data folder watcher reports a change in prompts/ (watch()), so the stable prompt stays
// byte-identical until the file changes; an unusable file (too large, not text) keeps its last good version in use (none
// read yet: the shipped prompt) and is named in STATUS.md (root/open-file.ts).
// 03.12.2026: where the shipped prompt is read, a checked newer copy the text feed brought (options.feed) stands in for the file; the
// own version above still wins, and refreshStandards() makes the next use read the shipped side again after the feed brought texts.
// A missing shipped file renders empty (a broken install; tests point at resources/).
// Never: evaluates code, re-expands placeholders inside inserted values, or reads files per turn.

import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { Logger } from '../contracts.ts';
import { ROOT_PROMPTS } from '../root/layout.ts';
import { OpenFile } from '../root/open-file.ts';
import type { RootWatcher } from '../root/watcher.ts';
import { parseWorkStyle, WORK_STYLE_PATH, type WorkStyle } from '../texts/work-style.ts';

/** The prompts the context renders as templates. */
export type TemplateName = 'identity' | 'skills';
const NAMES: readonly TemplateName[] = ['identity', 'skills'];
const SECTION = /\{\{([#^])([a-z_]+)\}\}([\s\S]*?)\{\{\/\2\}\}/g;
const VARIABLE = /\{\{([a-z_]+)\}\}/g;
const GAP = '\u0000'; // marks text that rendered empty (dropped together with its line)

/** Every shipped prompt by name: the templates plus the ones other modules read (onboarding, the two standards, subconscious). */
export type PromptName = TemplateName | 'onboarding' | 'standard-agent' | 'standard-manager' | 'subconscious';
/** The prompts an own file in <data>/prompts may replace: all of them. */
export const OVERRIDABLE: ReadonlySet<PromptName> = new Set<PromptName>(['identity', 'onboarding', 'skills', 'standard-agent', 'standard-manager', 'subconscious']);
/** An own prompt file is never larger. */
export const OVERRIDE_MAX_BYTES = 256 * 1024;

/** Removes HTML comments, normalizes line ends and trims the result. */
export function cleanTemplate(text: string): string {
  return text.replace(/\r\n?/g, '\n').replace(/<!--[\s\S]*?-->/g, '').trim();
}

function renderSections(template: string, values: Readonly<Record<string, string>>): string {
  return template.replace(SECTION, (_all, kind: string, key: string, inner: string) => {
    const present = Boolean(values[key]?.trim());
    const show = kind === '#' ? present : !present;
    return show ? renderSections(inner, values) : GAP;
  });
}

/** Renders a template with string values. Unknown placeholders render empty. */
export function renderTemplate(template: string, values: Readonly<Record<string, string>>): string {
  const withSections = renderSections(template, values);
  // Single pass: inserted values are never scanned for placeholders again.
  const filled = withSections.replace(VARIABLE, (_all, key: string) => {
    const value = values[key];
    return value && value.trim() ? value : GAP;
  });
  const lines: string[] = [];
  for (const line of filled.split('\n')) {
    if (line.includes(GAP) && !line.replaceAll(GAP, '').trim()) continue; // line existed only for an empty value
    lines.push(line.replaceAll(GAP, '').trimEnd());
  }
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** Loads every known template once; a missing or unreadable file renders empty (logged unless missing). */
export function loadTemplates(dir: string | undefined, log?: Logger, feed?: FeedText): Record<TemplateName, string> {
  const out: Record<TemplateName, string> = { identity: '', skills: '' };
  if (!dir) return out;
  for (const name of NAMES) {
    try {
      const text = cleanTemplate(feed?.(`prompts/${name}.md`) ?? readFileSync(path.join(dir, `${name}.md`), 'utf8'));
      if (text) out[name] = text;
    } catch (error) {
      const code = (error as { code?: string }).code;
      log?.warn(code === 'ENOENT' ? 'prompt template missing' : 'prompt template unreadable', { name, error: String(error) });
    }
  }
  return out;
}

/** The text a checked, newer feed copy brought for a path like "prompts/identity.md" (undefined: the shipped file stands). */
export type FeedText = (rel: string) => string | undefined;

export interface PromptTemplatesOptions {
  /** <data>: own versions live in <data>/prompts (absent: the shipped prompts only). */
  data?: () => string | undefined;
  /** 03.12.2026: the feed's newer copy of a shipped prompt (texts/standard.ts, compose/texts.ts); an own version above still wins. */
  feed?: FeedText;
}

/** Lazily loaded template set (the resources path is only known once services are wired). */
export class PromptTemplates {
  private readonly dir: () => string | undefined;
  private readonly log: () => Logger | undefined;
  private readonly options: PromptTemplatesOptions;
  private loaded?: Record<TemplateName, string>;
  private shippedWorkStyle: WorkStyle | null | undefined;
  private fedWorkStyle: WorkStyle | null | undefined;
  /** Shipped prompts that are no template (raw text; null: none shipped). */
  private readonly shipped = new Map<PromptName, string | null>();
  /** Own versions as read (null: none) until the watcher reports a change. */
  private readonly own = new Map<PromptName, string | null>();
  /** The own version files with their last good state (root/open-file.ts). */
  private readonly files = new Map<PromptName, OpenFile<string>>();

  constructor(dir: () => string | undefined, log: () => Logger | undefined = () => undefined, options: PromptTemplatesOptions = {}) {
    this.dir = dir;
    this.log = log;
    this.options = options;
  }

  /** The template in force: the person's own version (cleaned) when there is a usable one, else the shipped text. */
  get(name: TemplateName): string {
    const own = this.ownText(name);
    if (own) return own;
    this.loaded ??= loadTemplates(this.dir(), this.log(), this.options.feed);
    return this.loaded[name];
  }

  render(name: TemplateName, values: Readonly<Record<string, string>>): string {
    return renderTemplate(this.get(name), values);
  }

  /** Any prompt's text in force (cleaned; '' when neither an own version nor a shipped file exists). */
  text(name: PromptName): string {
    if ((NAMES as readonly string[]).includes(name)) return this.get(name as TemplateName);
    return this.ownText(name) ?? cleanTemplate(this.shippedText(name) ?? '');
  }

  renderText(name: PromptName, values: Readonly<Record<string, string>>): string {
    return renderTemplate(this.text(name), values);
  }

  /** A company override may use the bundled fragment, but it does not opt into an online rewrite. */
  workStyle(name: 'standard-agent' | 'standard-manager'): { style: WorkStyle | undefined; fromFeed: boolean } {
    if (!this.ownText(name)) {
      if (this.fedWorkStyle === undefined) this.fedWorkStyle = parseWorkStyle(this.options.feed?.(WORK_STYLE_PATH) ?? '') ?? null;
      if (this.fedWorkStyle) return { style: this.fedWorkStyle, fromFeed: true };
    }
    if (this.shippedWorkStyle === undefined) {
      this.shippedWorkStyle = null;
      const dir = this.dir();
      if (dir) {
        try {
          this.shippedWorkStyle = parseWorkStyle(readFileSync(path.join(dir, path.basename(WORK_STYLE_PATH)), 'utf8')) ?? null;
        } catch (error) {
          this.log()?.warn('bundled work style unreadable', { error: String(error) });
        }
      }
    }
    return { style: this.shippedWorkStyle ?? undefined, fromFeed: false };
  }

  /** Forgets the own versions read so far (all, or the one of `file`, e.g. 'identity.md'); the next use reads again. */
  invalidate(file?: string): void {
    const match = file ? /^([a-z-]+)\.md$/i.exec(file) : null;
    if (!match) { this.own.clear(); return; }
    this.own.delete(match[1].toLowerCase() as PromptName);
  }

  /** The feed brought newer shipped prompts: the shipped texts are read again at their next use (own versions are not touched). */
  refreshStandards(): void {
    this.loaded = undefined;
    this.shipped.clear();
    this.fedWorkStyle = undefined;
  }

  /** Makes this the data folder watcher's owner of prompts/ (a change there drops the cached own versions). */
  watch(root: Pick<RootWatcher, 'register'>): () => void {
    return root.register(ROOT_PROMPTS, (event) => this.invalidate(event.parts?.length === 1 ? event.parts[0] : undefined));
  }

  private ownText(name: PromptName): string | undefined {
    if (!OVERRIDABLE.has(name)) return undefined;
    if (!this.own.has(name)) this.readOwn(name);
    return this.own.get(name) ?? undefined;
  }

  /** Einfach-Runde 2 point 10: an own version that cannot be used keeps the last good one in use (none yet: the shipped prompt). */
  private readOwn(name: PromptName): void {
    const data = this.options.data?.();
    if (!data) { this.own.set(name, null); return; }
    const file = path.join(data, ROOT_PROMPTS, `${name}.md`);
    let open = this.files.get(name);
    if (open?.file !== file) {
      const log = this.log();
      open = new OpenFile({ file, label: `${ROOT_PROMPTS}/${name}.md`, limits: { maxBytes: OVERRIDE_MAX_BYTES }, empty: '', parse: (text) => ({ value: cleanTemplate(text) }), ...(log ? { log } : {}) });
      this.files.set(name, open);
    }
    this.own.set(name, open.read().value || null);
  }

  private shippedText(name: PromptName): string | undefined {
    if (!this.shipped.has(name)) {
      const dir = this.dir();
      let text: string | null = null;
      if (dir) {
        try { text = this.options.feed?.(`prompts/${name}.md`) ?? readFileSync(path.join(dir, `${name}.md`), 'utf8'); } catch (error) {
          if ((error as { code?: string }).code !== 'ENOENT') this.log()?.warn('prompt unreadable', { name, error: String(error) });
        }
      }
      this.shipped.set(name, text);
    }
    return this.shipped.get(name) ?? undefined;
  }
}
