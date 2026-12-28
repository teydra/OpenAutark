// Runtime service contract additions to SkillService (contracts/models.ts, by module augmentation): skill modes
// on save, a new skill into the owner's Main Skills (wave 3) and (MM8) skills that arrive with an agent file.
// Re-exported by ../contracts.ts (import from there). Implemented by skills/service.ts.
// Owns: interface shapes only. Keep methods few and meaningful; add, never silently change.

import type { ModeInfo, SkillInfo } from '../../shared/model/knowledge.ts';
import type { Agent } from '../../shared/model/org.ts';

export interface SkillSaveInput {
  name: string;
  description: string;
  body: string;
  ownerAgentId?: string;
  /** Modes whose skill index lists the skill ([] = every mode); absent keeps the current ones. */
  modes?: string[];
  /** Wave 3: a new skill goes into the owner's Main Skills (<data>/agents/<owner>/skills; needs ownerAgentId, a taken name is refused). A Main Skill saved again stays one either way. */
  main?: boolean;
  /** B-085: public library entries the skill draws on ("library:<id>@<rev>"); joined with the kept ones (the same entry is replaced); absent keeps them. */
  derivedFrom?: string[];
  /** A link import: replaces only this agent's earlier URL import, otherwise creates a new own skill. */
  linkedImport?: { url: string; documents: readonly { file: string; text: string }[] };
}

/** MM8: one skill from an agent file (SKILL.md only), stored as `ownerAgentId`'s own; without an owner in the shared library. */
export interface SkillImportInput {
  name: string;
  description: string;
  body: string;
  modes: readonly string[];
  ownerAgentId?: string;
  /** Wave 3: into the owner's Main Skills (agent file v3 `main: true`). */
  main?: boolean;
}

/** A checked method on an ordinary skill page. The page name stays with the case as the method improves. */
export interface SkillLesson {
  when: string;
  except: string;
  check: string;
  /** The revision the writer opened; absent for a new page. */
  revises?: string;
}

/** 2.1.89: a page beside a skill's SKILL.md – in no prompt, opened by `<skill>/<page>`; also an agent's notepad page. */
export interface SkillPageSaveInput {
  /** The skill (an old name a merged skill took in counts as that skill); a missing one is made with a short SKILL.md. */
  name: string;
  /** The page's name: lowercase letters, digits and hyphens. */
  page: string;
  /** Stored word for word on a plain page. With lesson: what went wrong, what worked and why. */
  text: string;
  /** One line for the page's front matter: when to open it. Absent keeps the page's current one. */
  description?: string;
  ownerAgentId?: string;
  lesson?: SkillLesson;
}

export interface SkillPage {
  skill: string;
  name: string;
  file: string;
  /** A lesson's content revision. No marker on an ordinary page. */
  lessonRevision?: string;
  /** Only the positive scope goes into possible leads on a later request. */
  lessonWhen?: string;
  /** From the page's front matter, else its first heading and sentence. */
  description: string;
}

declare module './models.ts' {
  interface SkillService {
    /**
     * 2.1.89, optional so simple fakes stay valid: the skill a name means for this viewer – its own, else the merged skill whose
     * `metadata.replaces` took that old name in (with the page it became).
     */
    resolve?(name: string, viewerId?: string): { name: string; page?: string } | undefined;
    /** 2.1.89: the skill's pages along the viewer's route, nearest copy first per page name, alphabetical. */
    pages?(name: string, viewerId?: string): SkillPage[];
    /** 2.1.89: one file of the skill's folders (a page `settings.md`, a script) by its relative path; undefined when none has it. */
    file?(name: string, relative: string, viewerId?: string): string | undefined;
    /** 2.1.89: writes a page into the viewer's own copy of the skill (beside a built-in or shared one: an own overlay folder). */
    savePage?(input: SkillPageSaveInput): SkillPage & { created: boolean };
    /** One concrete copy by its SkillInfo.id (Settings › Skills where no file tab opens it); optional so simple fakes stay valid. */
    open?(id: string): { info: SkillInfo; body: string };
    /** Addition (CTX4): `modes` replaces the skill's modes ([] = every mode); absent keeps them. */
    save(input: SkillSaveInput): SkillInfo;
    /**
     * Addition (MM8), optional so simple fakes stay valid: writes an agent file's skill as the owner's own and
     * returns it under its final, free name (a taken name gets -2, -3 …).
     */
    importSkill?(input: SkillImportInput): SkillInfo;
    /** B-066, optional so simple fakes stay valid: the few `metadata.always` skills this agent's route reaches in this mode. */
    alwaysFor?(agent: Agent, mode: ModeInfo): SkillInfo[];
    /** B-066, optional so simple fakes stay valid: every copy of every skill, also those another copy of the name hides. */
    every?(): SkillInfo[];
  }
}
