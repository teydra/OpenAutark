// Base prompt templates (`resources/prompts/*.md`) and the tiny template language they use.
// KI-Texte 02.12.2026: every prompt text has three levels, one rule for all of them – the standard (the app's own file or a
// newer copy from the feed on GitHub: texts/standard.ts, `standard` option), the company's own copy at <data>/prompts/<name>.md
// (the open file system: it replaces the standard for the whole team) and an agent's own copy at
// <data>/agents/<id>/prompts/<name>.md (it replaces both for that agent). A text may have variants of its standard
// (`<name>.<variant>.md`, e.g. language.english.md) that a setting chooses; an own copy has no variant in its name.
// Owns: reading those levels (HTML comments stripped, CRLF normalized) and rendering `{{key}}`, `{{#key}}...{{/key}}` (only
// when the value is non-empty) and `{{^key}}...{{/key}}` (only when it is empty). Lines that become empty because a value or
// section was empty are dropped, so optional lines leave no gaps. A company copy is read once and kept until the data folder
// watcher reports a change in prompts/ (watch()); an agent's copy is checked with one stat per read (root/open-file.ts), so
// the stable prompt stays byte-identical until a file changes; an unusable file (too large, not text) keeps its last good
// version in use (none read yet: the level below) and is named in STATUS.md. A changed standard (the feed brought one)
// reaches the next read after invalidateStandards().
// A missing standard renders empty (a broken install; tests point at resources/).
// Never: evaluates code, re-expands placeholders inside inserted values, or reads the network.

import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { Logger } from '../contracts.ts';
import { ROOT_PROMPTS } from '../root/layout.ts';
import { OpenFile } from '../root/open-file.ts';
import type { RootWatcher } from '../root/watcher.ts';
import { agentFolder, isCoreFolderName } from '../agent-core/layout.ts';

/** The prompts the context renders as templates. */
export type TemplateName = 'identity' | 'skills';
const SECTION = /\{\{([#^])([a-z_]+)\}\}([\s\S]*?)\{\{\/\2\}\}/g;
const VARIABLE = /\{\{([a-z_]+)\}\}/g;
const GAP = '\u0000'; // marks text that rendered empty (dropped together with its line)

/**
 * Every prompt text by name: the templates, the team's standard "How I work" (standard), the company's own lines that add
 * to it (company-how: its standard is empty, so only a company copy says something – context/prompt-stable.ts companyHow),
 * the language agreement (language, with its variants), the first chat's lines (onboarding), the subconscious's own prompt
 * and the task router's (router/service.ts).
 */
export type PromptName = TemplateName | 'standard' | 'company-how' | 'language' | 'onboarding' | 'subconscious' | 'router';
/** The prompts an own copy may replace: all of them. */
export const OVERRIDABLE: ReadonlySet<PromptName> = new Set<PromptName>(['identity', 'language', 'onboarding', 'skills', 'standard', 'company-how', 'subconscious', 'router']);
/** The prompts an agent may have its own copy of (the others belong to the whole team or to no agent). */
export const AGENT_LEVEL: ReadonlySet<PromptName> = new Set<PromptName>(['identity', 'language', 'skills', 'standard']);
/** An own prompt file is never larger. */
export const OVERRIDE_MAX_BYTES = 256 * 1024;

/** Which copy of a text is in force for a reader. */
export type TextLevel = 'standard' | 'company' | 'agent';

/** Who reads: an agent (its own copy counts) and the variant of the standard a setting chose. */
export interface TextFor { agentId?: string; variant?: string }

/** Removes HTML comments, normalizes line ends and trims the result. */
export function cleanTemplate(text: string): string {
  return text.replace(/\r\n?/g, '\n').replace(/<!--[\s\S]*?-->/g, '').trim();
}

/** The standard's file name of a prompt and variant ("language", "english" → "language.english.md"). */
export const standardFile = (name: PromptName, variant?: string): string => `${name}${variant ? `.${variant}` : ''}.md`;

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

/**
 * The template with only the sections of the keys in `choose` decided (e.g. the standard's {{#leads}} / {{#trust}} parts) –
 * every other placeholder and section stays as written: the text as an editor or a reader of one kind sees it.
 */
export function chooseParts(template: string, choose: Readonly<Record<string, string>>): string {
  const choosing = (key: string) => Object.hasOwn(choose, key);
  const decided = template.replace(SECTION, function decide(all: string, kind: string, key: string, inner: string): string {
    if (!choosing(key)) return all.replace(`${inner}`, inner.replace(SECTION, decide));
    const present = Boolean(choose[key]?.trim());
    return (kind === '#' ? present : !present) ? inner.replace(SECTION, decide) : GAP;
  });
  const lines: string[] = [];
  for (const line of decided.split('\n')) {
    if (line.includes(GAP) && !line.replaceAll(GAP, '').trim()) continue; // a line that held only a hidden part
    lines.push(line.replaceAll(GAP, ''));
  }
  return lines.join('\n').replace(/\n{3,}/g, '\n\n');
}

/** The templates of a prompts folder as files ('' for a missing one) – what tests compare with. */
export function loadTemplates(dir: string | undefined): Record<TemplateName, string> {
  const set = new PromptTemplates(() => dir);
  return { identity: set.get('identity'), skills: set.get('skills') };
}

export interface PromptTemplatesOptions {
  /** <data>: own copies live in <data>/prompts and <data>/agents/<id>/prompts (absent: the standards only). */
  data?: () => string | undefined;
  /**
   * KI-Texte: a text's standard by its path below the resources ("prompts/identity.md") – the app's own file or a newer
   * copy from the feed (texts/service.ts). Absent: the file in the prompts folder.
   */
  standard?: (rel: string) => string | undefined;
}

/** Lazily loaded template set (the resources path is only known once services are wired). */
export class PromptTemplates {
  private readonly dir: () => string | undefined;
  private readonly log: () => Logger | undefined;
  private readonly options: PromptTemplatesOptions;
  /** Standards as read (cleaned; '' when none) until invalidateStandards(). */
  private readonly standards = new Map<string, string>();
  /** Company copies as read (null: none) until the watcher reports a change. */
  private readonly own = new Map<PromptName, string | null>();
  /** The own copy files – the company's and each agent's – with their last good state (root/open-file.ts). */
  private readonly files = new Map<string, OpenFile<string>>();

  constructor(dir: () => string | undefined, log: () => Logger | undefined = () => undefined, options: PromptTemplatesOptions = {}) {
    this.dir = dir;
    this.log = log;
    this.options = options;
  }

  /** The template in force (an agent's own copy, the company's, else the standard). */
  get(name: TemplateName, reader: TextFor = {}): string {
    return this.text(name, reader);
  }

  render(name: TemplateName, values: Readonly<Record<string, string>>, reader: TextFor = {}): string {
    return renderTemplate(this.get(name, reader), values);
  }

  /** Any prompt's text in force (cleaned; '' when no level has it). */
  text(name: PromptName, reader: TextFor = {}): string {
    return this.resolve(name, reader).text;
  }

  /** The text in force and which level it came from. */
  resolve(name: PromptName, reader: TextFor = {}): { text: string; level: TextLevel } {
    const mine = reader.agentId ? this.agentText(name, reader.agentId) : undefined;
    if (mine) return { text: mine, level: 'agent' };
    const own = this.ownText(name);
    if (own) return { text: own, level: 'company' };
    return { text: this.standardText(name, reader.variant), level: 'standard' };
  }

  /** The standard of a prompt and variant (cleaned; '' when none) – what a "back to the standard" brings. */
  standardText(name: PromptName, variant?: string): string {
    const file = standardFile(name, variant);
    if (!this.standards.has(file)) this.standards.set(file, cleanTemplate(this.readStandard(file) ?? ''));
    const text = this.standards.get(file) ?? '';
    return text || (variant ? this.standardText(name) : ''); // a variant the standard lacks reads as the plain text
  }

  renderText(name: PromptName, values: Readonly<Record<string, string>>, reader: TextFor = {}): string {
    return renderTemplate(this.text(name, reader), values);
  }

  /** Forgets the company copies read so far (all, or the one of `file`, e.g. 'identity.md'); the next use reads again. */
  invalidate(file?: string): void {
    const match = file ? /^([a-z-]+)\.md$/i.exec(file) : null;
    if (!match) { this.own.clear(); return; }
    this.own.delete(match[1].toLowerCase() as PromptName);
  }

  /** Forgets the standards read so far (the feed brought newer ones). */
  invalidateStandards(): void {
    this.standards.clear();
  }

  /** Makes this the data folder watcher's owner of prompts/ (a change there drops the cached company copies). */
  watch(root: Pick<RootWatcher, 'register'>): () => void {
    return root.register(ROOT_PROMPTS, (event) => this.invalidate(event.parts?.length === 1 ? event.parts[0] : undefined));
  }

  /** Where the company's own copy of a prompt lies (undefined without a data folder). */
  companyFile(name: PromptName): string | undefined {
    const data = this.options.data?.();
    return data ? path.join(data, ROOT_PROMPTS, `${name}.md`) : undefined;
  }

  /** Where an agent's own copy of a prompt lies (undefined without a data folder or for an id no folder can hold). */
  agentFile(name: PromptName, agentId: string): string | undefined {
    const data = this.options.data?.();
    return data && isCoreFolderName(agentId) ? path.join(agentFolder(data, agentId), ROOT_PROMPTS, `${name}.md`) : undefined;
  }

  private ownText(name: PromptName): string | undefined {
    if (!OVERRIDABLE.has(name)) return undefined;
    if (!this.own.has(name)) this.own.set(name, this.readFile(this.companyFile(name), `${ROOT_PROMPTS}/${name}.md`) || null);
    return this.own.get(name) ?? undefined;
  }

  private agentText(name: PromptName, agentId: string): string | undefined {
    if (!AGENT_LEVEL.has(name)) return undefined;
    return this.readFile(this.agentFile(name, agentId), `agents/${agentId}/${ROOT_PROMPTS}/${name}.md`) || undefined;
  }

  /** Einfach-Runde 2 point 10: an own copy that cannot be used keeps the last good one in use (none yet: ''). */
  private readFile(file: string | undefined, label: string): string {
    if (!file) return '';
    let open = this.files.get(label);
    if (open?.file !== file) {
      const log = this.log();
      open = new OpenFile({ file, label, limits: { maxBytes: OVERRIDE_MAX_BYTES }, empty: '', parse: (text) => ({ value: cleanTemplate(text) }), ...(log ? { log } : {}) });
      this.files.set(label, open);
    }
    return open.read().value;
  }

  private readStandard(file: string): string | undefined {
    if (this.options.standard) return this.options.standard(`prompts/${file}`);
    const dir = this.dir();
    if (!dir) return undefined;
    try { return readFileSync(path.join(dir, file), 'utf8'); } catch (error) {
      if ((error as { code?: string }).code !== 'ENOENT') this.log()?.warn('prompt unreadable', { file, error: String(error) });
      return undefined;
    }
  }
}
