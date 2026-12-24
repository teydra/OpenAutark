// The topic texts of the security mode (owner 19.11.2026: "jedes Textfeld ist einfach eine Datei"): one file per text,
// <data>/security/<mode>/<topic>.md; a topic without a file reads the shipped default resources/security/<mode>/<topic>.md
// (its variant <topic>.team.md on a team PC, topicVariant; '' when the topic has none). 21.12.2026 (owner, 1.1.2 #361:
// "defaults fixed, only notes" is nonsense – every security text fully editable, prefilled with the default, as it used to
// be): the defaults came back after 981aa680e had removed them. `{{name}}` stands for the person's name (profile.name, else
// "the person"). Settings › Security shows and saves the texts (security.topics / security.saveTopic,
// rpc/handlers/security-mode.ts); the team reads the text in force – file or default – on its company page
// (context/company-page.ts). A save that says what the default says, or null, removes the file, so the topic follows the
// default again; an emptied field of a topic with a default is kept as an empty file (the person wants no text there).
// The owner of the data folder entry `security` (root/watcher.ts): the texts the app accepted are kept in kv
// 'security.topics' (rel path → text, null = no file). An edit on disk – an agent, an editor, a script – of a Trust AI
// text (security/trust/) is taken over in Trust AI mode (the prompt reads the file anyway; the change log names it 'an
// edit of the file'); in Secure mode, and for the Secure texts (security/secure/) in every mode (FX1 H4: a text written
// ahead in Trust AI mode would rule once the person switches), it is put back (owner: "Einfach die Runtime blockiert
// es"): the edited text is kept once as <topic>.rejected.md and the accepted text written again (or the file removed).
// isAccepted() tells file sync (devices/sync/kinds/files.ts) whether a file says what the app accepted – only that travels. A copy from a linked PC is accepted before it is put in place
// (acceptSynced, devices/sync/kinds/files.ts). The first look records what is there. A file that cannot be read as text is
// moved aside the same way in both modes.
// 22.12.2026 (task 2.1.91): every change of a text – a save, an edit taken over or put back, a linked PC's copy – is told as
// securityTexts.changed (onChange), so a Settings › Security that is open elsewhere reads again; and a save that names the
// text it was written from (`base`) never overwrites one that changed meanwhile: it is refused and gets the newer text.
// One instance per runtime (securityTopics): made, registered and reconciled on first use – the prompt, the RPC or a
// synced copy, whichever comes first; the composition may call it at start.
// Owns: the folder, the files' read/write, the defaults, {{name}}, the accepted texts and the put-back. Never: decides a
// call (runtime/security/policy.ts), renders the prompt section (context/company-page.ts), or polls.

import { rmSync } from 'node:fs';
import path from 'node:path';
import type { Clock, Logger, RuntimeServices } from '../contracts.ts';
import '../contracts/root.ts'; // RuntimeServices.rootWatcher
import '../contracts/texts.ts'; // RuntimeServices.texts
import type { RootWatcher } from '../root/watcher.ts';
import { MAX_TOPIC_TEXT, SECURITY_DIR, SECURITY_MODES, SECURITY_TOPICS, topicPath, topicVariant, type SecurityMode, type SecurityTopic } from '../../shared/model/security-settings.ts';
import { agentFolder, isCoreFolderName } from '../agent-core/layout.ts';
import type { TopicText } from '../../shared/api/methods-security-mode.ts';
import type { SecurityActor, SecurityChange, SecurityField } from '../../shared/model/security-log.ts';
import { deviceUseText } from '../../shared/model/device-use.ts';
import { securityOf, type Settings } from '../../shared/model/system.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { KvRepo } from '../store/kv.ts';
import { TextDoc, readText, staleBase } from '../root/text-doc.ts';
import { FILE_EDIT, LINKED_PC, noteSecurityChanges, type LogKv } from '../settings/security-log.ts';

const NS = 'security.topics';
/** A topic file larger than this is no text the app reads (MAX_TOPIC_TEXT characters fit many times). */
export const MAX_TOPIC_BYTES = 64 * 1024;
const LIMITS = { maxBytes: MAX_TOPIC_BYTES };
/** Control characters other than tab and line ends. */
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/;

export interface TopicsDeps {
  dataDir: string;
  /** Where the shipped defaults lie (resources/security/<mode>/<topic>.md). */
  resourcesDir: string;
  settings: { get(): Settings };
  kv: LogKv;
  transaction?: <T>(run: () => T) => T;
  clock: Clock;
  log: Logger;
  root?: Pick<RootWatcher, 'register' | 'wrote'>;
  /**
   * KI-Texte 02.12.2026: a text's standard by its path below the resources (texts/service.ts: the app's own or a newer one
   * from the feed); undefined, or absent: the shipped file.
   */
  standard?: (rel: string) => string | undefined;
  /** A text of the mode may read differently now (the bus's securityTexts.changed); once per step, however many texts it changed. */
  onChange?: (mode: SecurityMode) => void;
}

/** The text as files and the accepted record keep it: LF, no white space around it. */
const norm = (text: string): string => text.replace(/^﻿/, '').replace(/\r\n?/g, '\n').trim();

/** `{{name}}` filled with the person's name ("the person" without one, "The person" where a sentence starts). */
export function fillName(text: string, name: string): string {
  const who = name.trim();
  if (who) return text.replaceAll('{{name}}', () => who); // a function: "$&" or "$1" in a name stays as written
  return text.replace(/([.!?]\s+|\n\s*)?\{\{name\}\}/g, (_match, lead: string | undefined, at: number) =>
    (lead !== undefined || at === 0 ? `${lead ?? ''}The person` : 'the person'));
}

/** 'security/<mode>/<topic>.md' → its mode and topic; undefined for any other path. */
export function topicOfRel(rel: string): { mode: SecurityMode; topic: SecurityTopic } | undefined {
  const match = /^security\/(trust|secure)\/([a-z]+)\.md$/.exec(rel);
  if (!match || !(SECURITY_TOPICS as readonly string[]).includes(match[2])) return undefined;
  return { mode: match[1] as SecurityMode, topic: match[2] as SecurityTopic };
}

/** The shipped defaults, read once per file (resources never change while the app runs) – where no feed is wired (tests). */
const DEFAULTS = new Map<string, string>();
/**
 * A topic's default as stored ({{name}} unfilled): `standard` when it answers, else the shipped file; the variant's text
 * (`<topic>.<variant>.md`) when the settings choose one and it exists. '' for a topic Autark ships no default for.
 */
function shippedDefault(resourcesDir: string, mode: SecurityMode, topic: SecurityTopic, variant?: string, standard?: (rel: string) => string | undefined): string {
  const read = (name: string): string => {
    const rel = `${SECURITY_DIR}/${mode}/${name}.md`;
    const fed = standard?.(rel);
    if (fed !== undefined) return norm(fed);
    const file = path.join(resourcesDir, ...rel.split('/'));
    let text = DEFAULTS.get(file);
    if (text === undefined) {
      const got = readText(file, LIMITS);
      text = got.kind === 'ok' ? norm(got.text) : '';
      DEFAULTS.set(file, text);
    }
    return text;
  };
  return (variant ? read(`${topic}.${variant}`) : '') || read(topic);
}

function checkText(topic: SecurityTopic, text: string | null): void {
  if (text === null || (text.length <= MAX_TOPIC_TEXT && !CONTROL.test(text))) return;
  throw new WorkforceError('bad_request', `A security text is plain text of at most ${MAX_TOPIC_TEXT} characters.`, { details: { topic } });
}

export class SecurityTopics {
  private readonly deps: TopicsDeps;
  private readonly docs = new Map<string, TextDoc>();
  /** Modes whose change is not told yet (announce). */
  private readonly untold = new Set<SecurityMode>();

  constructor(deps: TopicsDeps) {
    this.deps = deps;
    try { this.reconcile(); } catch (error) { deps.log.warn('security texts not checked', { error: String((error as Error)?.message ?? error) }); }
    try { deps.root?.register(SECURITY_DIR, () => this.reconcile()); } catch (error) { deps.log.warn('security folder not watched', { error: String((error as Error)?.message ?? error) }); }
  }

  /** The topic's own file text, or null without a usable file (then the default stands). */
  fileText(mode: SecurityMode, topic: SecurityTopic): string | null {
    const read = this.doc(mode, topic).safeCheck();
    return read.kind === 'ok' ? norm(read.text) : null;
  }

  /** The default with {{name}} filled ('' when the topic has none): the variant the settings choose (pcUse), else the plain text. */
  defaultText(mode: SecurityMode, topic: SecurityTopic): string {
    return fillName(this.standardOf(mode, topic), this.name());
  }

  /**
   * What an agent reads for the topic: its own copy (KI-Texte 02.12.2026: <data>/agents/<id>/security/trust/<topic>.md, only
   * while this PC runs in Trust AI mode – owner: "wenn da sicherer Modus an ist, dann geht da gar nichts"), else the company's
   * file, else the default – the same text Settings › Security prefills; {{name}} filled, at most MAX_TOPIC_TEXT characters.
   */
  text(mode: SecurityMode, topic: SecurityTopic, agentId?: string): string {
    const mine = agentId ? this.agentText(mode, topic, agentId) : null;
    const own = mine ?? this.fileText(mode, topic);
    const text = own === null ? this.defaultText(mode, topic) : fillName(own, this.name());
    return text.length > MAX_TOPIC_TEXT ? text.slice(0, MAX_TOPIC_TEXT).trimEnd() : text;
  }

  /** Where an agent's own copy of a Trust AI text lies (undefined for an id no folder can hold). */
  agentFile(topic: SecurityTopic, agentId: string): string | undefined {
    return isCoreFolderName(agentId) ? path.join(agentFolder(this.deps.dataDir, agentId), SECURITY_DIR, 'trust', `${topic}.md`) : undefined;
  }

  /** An agent's own copy of a topic (null: none, unusable, a Secure text, or this PC runs in Secure mode). */
  agentText(mode: SecurityMode, topic: SecurityTopic, agentId: string): string | null {
    if (mode !== 'trust' || securityOf(this.deps.settings.get()).mode !== 'trust') return null;
    const file = this.agentFile(topic, agentId);
    if (!file) return null;
    const read = this.docAt(file).safeCheck();
    return read.kind === 'ok' && norm(read.text) ? norm(read.text) : null;
  }

  /**
   * An agent's own copy of a Trust AI text: `text` becomes it; null, or a text that says what the company reads, removes it
   * (the company's text stands for this agent again). Only in Trust AI mode.
   */
  saveAgent(topic: SecurityTopic, agentId: string, text: string | null): TopicText {
    if (securityOf(this.deps.settings.get()).mode !== 'trust') throw new WorkforceError('forbidden', 'In Secure mode every agent reads the company\'s security texts; an agent\'s own copy needs Trust AI mode.');
    checkText(topic, text);
    const file = this.agentFile(topic, agentId);
    if (!file) throw new WorkforceError('bad_request', 'Invalid agent folder.');
    const company = this.text('trust', topic);
    const clean = text === null ? null : norm(text);
    this.writeDoc(this.docAt(file), clean === norm(company) ? null : clean);
    const mine = this.agentText('trust', topic, agentId);
    return { topic, text: mine ?? company, isDefault: mine === null };
  }

  /**
   * Autark's own cleanup (context/prompt-updates.ts): an agent's copy that only repeated a standard Autark no longer ships
   * goes, in either mode – it changes nothing anyone reads (Secure mode reads no agent copy).
   */
  removeAgentCopy(topic: SecurityTopic, agentId: string): void {
    const file = this.agentFile(topic, agentId);
    if (file) this.writeDoc(this.docAt(file), null);
  }

  /** Every topic of a mode as Settings › Security shows it. */
  list(mode: SecurityMode): TopicText[] {
    return SECURITY_TOPICS.map((topic) => this.entry(mode, topic));
  }

  /**
   * The person's save: `text` becomes the topic's file; null, or a text that says what the default says (filled or with
   * {{name}}), removes it – the default stands again and no file is made for it. An empty text keeps an empty file where the
   * topic has a default (no text there, by choice); without a default it removes the file. Logged with `by`. An edit on
   * disk not handed over yet is looked at first. `base`: the text as the person saw it when they began (TopicText.text); when it
   * says something else by now, nothing is written – 'conflict', with the text of now in details.now (22.12.2026: a page that
   * had not heard of a change wrote its old text over the newer one).
   */
  save(mode: SecurityMode, topic: SecurityTopic, text: string | null, by: SecurityActor | (() => SecurityActor), base?: string): TopicText {
    checkText(topic, text);
    this.reconcile();
    const before = this.fileText(mode, topic);
    const clean = text === null ? null : norm(text);
    const standard = this.standardOf(mode, topic);
    const next = clean === null || clean === standard || clean === norm(fillName(standard, this.name())) ? null : clean;
    if (base !== undefined) {
      const now = this.entry(mode, topic);
      if (staleBase(now.text, base, next === null ? this.defaultText(mode, topic) : fillName(next, this.name()))) {
        throw new WorkforceError('conflict', 'This text was changed elsewhere meanwhile, so nothing was saved. Read the new text and try again.', { details: { now } });
      }
    }
    const actor = typeof by === 'function' ? by() : by; // recheck after reconcile, synchronously at commit
    if (next !== before) {
      if (typeof by === 'function') {
        this.putAudited(mode, topic, before, next, actor);
      } else {
        this.put(mode, topic, next);
        this.record(mode, topic, next);
        this.log([this.change(mode, topic, before, next, actor)]);
      }
    }
    return this.entry(mode, topic);
  }

  /** A topic file a linked PC sends is accepted before it is put in place (null: it was removed there); other paths are ignored. */
  acceptSynced(rel: string, text: string | null): void {
    const topic = topicOfRel(rel);
    if (!topic) return;
    const next = text === null ? null : norm(text);
    const before = this.accepted(rel);
    this.record(topic.mode, topic.topic, next);
    if (before?.text !== next) this.announce(topic.mode); // told once the caller has put the file in place, in this same step
    if (before !== undefined && before.text !== next) this.log([this.change(topic.mode, topic.topic, before.text, next, LINKED_PC)]);
  }

  /**
   * True when the topic file at `rel` (text as on disk, null: no file) says what the app accepted – saved by the person,
   * taken over or put back by reconcile, or a linked PC's accepted copy. False for any other path's text, an edit not
   * looked at yet and one about to be put back (FX1 H5: file sync sends only what is true here).
   */
  isAccepted(rel: string, text: string | null): boolean {
    if (!topicOfRel(rel)) return false;
    const stored = this.accepted(rel);
    return stored !== undefined && stored.text === (text === null ? null : norm(text));
  }

  /** Looks at every topic file: takes an edit over (Trust AI mode, Trust texts) or puts it back; see the header. */
  reconcile(): void {
    const secure = securityOf(this.deps.settings.get()).mode === 'secure';
    const changes: SecurityChange[] = [];
    for (const mode of SECURITY_MODES) {
      for (const topic of SECURITY_TOPICS) {
        const rel = topicPath(mode, topic);
        const doc = this.doc(mode, topic);
        const read = doc.safeCheck();
        const stored = this.accepted(rel);
        if (read.kind === 'problem') {
          doc.keepRejected('move');
          this.put(mode, topic, stored?.text ?? null);
          this.deps.log.info('security text moved aside', { file: rel, problem: read.problem });
          continue;
        }
        const now = read.kind === 'ok' ? norm(read.text) : null;
        if (!stored) { this.record(mode, topic, now); continue; } // the first look: what is there is the start
        if (stored.text === now) continue;
        if (secure || mode === 'secure') { // FX1 H4: the Secure texts change only through the app, in every mode
          if (now !== null) doc.writeRejected(`${now}\n`);
          this.put(mode, topic, stored.text);
          this.deps.log.info('security text put back', { file: rel, in: secure ? 'secure' : 'trust' });
          continue;
        }
        this.record(mode, topic, now);
        this.announce(mode);
        changes.push(this.change(mode, topic, stored.text, now, FILE_EDIT));
      }
    }
    this.log(changes);
  }

  // ---------------------------------------------------------------- internals

  private name(): string {
    try { return this.deps.settings.get().profile.name ?? ''; } catch { return ''; }
  }

  /** The topic's default as stored ({{name}} unfilled): the variant this PC's settings choose, else the plain text. */
  private standardOf(mode: SecurityMode, topic: SecurityTopic): string {
    let variant: string | undefined;
    try {
      const settings = this.deps.settings.get();
      variant = mode === 'trust' && deviceUseText(settings) && ['computer', 'phone', 'write'].includes(topic)
        ? 'devices' : topicVariant(securityOf(settings), topic);
    } catch { variant = undefined; }
    return shippedDefault(this.deps.resourcesDir, mode, topic, variant, this.deps.standard);
  }

  private entry(mode: SecurityMode, topic: SecurityTopic): TopicText {
    const own = this.fileText(mode, topic);
    const standard = this.defaultText(mode, topic);
    return { topic, text: own === null ? standard : fillName(own, this.name()), isDefault: own === null, hasDefault: standard !== '' };
  }

  private doc(mode: SecurityMode, topic: SecurityTopic): TextDoc {
    return this.docAt(path.join(this.deps.dataDir, ...topicPath(mode, topic).split('/')));
  }

  private docAt(file: string): TextDoc {
    let doc = this.docs.get(file);
    if (!doc) this.docs.set(file, (doc = new TextDoc({ file, limits: LIMITS, clock: this.deps.clock, writes: this.deps.root })));
    return doc;
  }

  /** Writes the topic's file (null: removes it), as the app's own write. */
  private put(mode: SecurityMode, topic: SecurityTopic, text: string | null): void {
    this.writeDoc(this.doc(mode, topic), text);
    this.announce(mode);
  }

  /**
   * Tells that a text of `mode` changed, when the running step is through (a microtask): an agent's save is committed by then,
   * a linked PC's copy lies in its place, and several files taken over at once are told once.
   */
  private announce(mode: SecurityMode): void {
    const tell = this.deps.onChange;
    if (!tell) return;
    if (this.untold.size === 0) {
      queueMicrotask(() => {
        const modes = [...this.untold];
        this.untold.clear();
        modes.forEach(tell);
      });
    }
    this.untold.add(mode);
  }

  private writeDoc(doc: TextDoc, text: string | null): void {
    if (text !== null) { doc.write(`${text}\n`); return; }
    rmSync(doc.file, { force: true });
    doc.forget();
    this.deps.root?.wrote(doc.file, null);
  }

  /** A named agent save requires the audit and accepted state. Neither is best-effort on this path. */
  private putAudited(mode: SecurityMode, topic: SecurityTopic, before: string | null, next: string | null, actor: SecurityActor): void {
    const tx = this.deps.transaction;
    if (!tx) throw new WorkforceError('unavailable', 'The agreement change log is unavailable.');
    let putting = false;
    try {
      tx(() => {
        noteSecurityChanges(this.deps.kv, [this.change(mode, topic, before, next, actor)]);
        this.record(mode, topic, next);
        putting = true;
        this.put(mode, topic, next);
      });
    } catch (error) {
      // SQLite rolls back both writes. Restore the previous file on a write/commit error;
      // a process crash or failure of the restore itself is not an atomic FS/DB transaction.
      if (putting) {
        try {
          if (this.fileText(mode, topic) !== before) this.put(mode, topic, before);
        } catch (restoreError) {
          this.deps.log.error('security agreement could not be restored after an audit failure', { topic, error: String(restoreError) });
        }
      }
      throw error;
    }
  }

  private accepted(rel: string): { text: string | null } | undefined {
    const stored = this.deps.kv.get<{ text?: unknown }>(NS, rel);
    if (!stored || typeof stored !== 'object') return undefined;
    return { text: typeof stored.text === 'string' ? stored.text : null };
  }

  private record(mode: SecurityMode, topic: SecurityTopic, text: string | null): void {
    this.deps.kv.set(NS, topicPath(mode, topic), { text }, this.deps.clock.now());
  }

  /** One log entry: the text that applied before and after (a missing file: the default, marked so). */
  private change(mode: SecurityMode, topic: SecurityTopic, from: string | null, to: string | null, by: SecurityActor): SecurityChange {
    const shown = (text: string | null) => (text === null ? `(default) ${this.defaultText(mode, topic)}`.trim() : fillName(text, this.name()));
    return { at: this.deps.clock.now(), field: topicPath(mode, topic) as SecurityField, by, from: shown(from), to: shown(to) };
  }

  private log(changes: readonly SecurityChange[]): void {
    try { noteSecurityChanges(this.deps.kv, changes); } catch (error) { this.deps.log.warn('security text change not logged', { error: String(error) }); }
  }
}

type TopicServices = Pick<RuntimeServices, 'paths' | 'settings' | 'db' | 'clock' | 'log'> & { bus?: RuntimeServices['bus']; rootWatcher?: RootWatcher; texts?: RuntimeServices['texts'] };
const BY_RUNTIME = new WeakMap<object, SecurityTopics>();

/** This runtime's topics: made, registered on the data folder watcher and reconciled on first use (see the header). */
export function securityTopics(s: TopicServices): SecurityTopics {
  let topics = BY_RUNTIME.get(s);
  if (!topics) {
    topics = new SecurityTopics({
      dataDir: s.paths.data, resourcesDir: s.paths.resources, settings: s.settings, kv: new KvRepo(s.db), transaction: (run) => s.db.tx(run), clock: s.clock, log: s.log, root: s.rootWatcher,
      // read late: the texts service may be wired after the first use; without it the shipped file stands
      standard: (rel) => s.texts?.standard(rel)?.text, // not there (no feed, a text the list lacks): the shipped file itself
      onChange: (mode) => s.bus?.emit('securityTexts.changed', { mode }),
    });
    BY_RUNTIME.set(s, topics);
  }
  return topics;
}
