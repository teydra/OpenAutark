// The Manager's real task for the person's photo and the company's logo (CEO 17.12.2026: one picture per person, one logo
// per company – "die KI sucht aus dem Internet oder vom PC … schneidet es zu, gibt es da rein"; 0.3.66 had only a hidden
// hint in every prompt, which the Manager did not act on). While the named person has no picture (profile.avatarFileId) or
// the named company no logo (profile.logoFileId), the Manager gets ONE task naming exactly what is missing – both
// stacked, or the one still free. Once per company (a stable key): a task the person dropped or the Manager finished
// without a fitting picture is not made again. Same moments and short wait as the face tasks (org/own-face.ts): at the
// company open and at the first answer, never before a new company's first reply. A seat takes its logo from the company.
// Owns: when the task is made, its words and its key. Never: searches, crops or sets a picture itself.

import { SYSTEM_ID } from '../../shared/ids.ts';
import { ORIGINS } from '../../shared/model/origin.ts';
import type { Settings } from '../../shared/model/system.ts';
import { managerAgent } from '../../shared/text/manager-chat.ts';
import type { RuntimeServices } from '../contracts.ts';
import { takesCompanyCard } from '../devices/company-card.ts';
import { homeElsewhere } from '../devices/sync/home.ts';
import { firstAnswered } from '../onboarding/first-answer.ts';
import { TaskRepo } from '../tasks/repo.ts';
import { FACE_START_MS, FACE_WAIT_WHY } from './own-face.ts';

export type PictureServices = Pick<RuntimeServices, 'tasks' | 'org' | 'db' | 'log' | 'clock' | 'settings'>;

/** The one key of the task (tasks.client_id): one per company, ever. */
export const PICTURE_TASK_KEY = 'profile-pictures';

/** What is missing: the person's photo (with a name) and the company's logo (with a company name). */
export function missingPictures(profile: Partial<Settings['profile']> | undefined): { photo?: string; logo?: string } {
  const name = profile?.name?.trim();
  const company = profile?.company?.trim();
  return { ...(name && !profile?.avatarFileId ? { photo: name } : {}), ...(company && !profile?.logoFileId ? { logo: company } : {}) };
}

/** The title: what the Manager is to find, in the words the person reads in the task list. */
export function pictureTaskTitle(missing: { photo?: string; logo?: string }): string {
  const parts = [missing.photo ? `a photo of ${missing.photo}` : '', missing.logo ? `the logo of ${missing.logo}` : ''].filter(Boolean);
  return `Find ${parts.join(' and ')}`;
}

export function pictureTaskNotes(missing: { photo?: string; logo?: string }): string {
  return [
    ...(missing.photo ? [`${missing.photo} has no profile picture yet (settings profile.avatarFileId).`] : []),
    ...(missing.logo ? [`${missing.logo} has no logo yet (settings profile.logoFileId).`] : []),
    'Find it on the web or this PC – sure it is them, not a namesake. Crop a clean square with a small margin, store it and set it in the shell, the params as JSON on stdin: wf call files.upload - with {"name","mime","dataBase64"}, then wf call settings.update - with {"profile":{"<key>":"<fileId>"}}.',
    'Quietly, once: with nothing fitting I leave it and say so in the result.',
  ].join('\n');
}

/** Gives the Manager the task when something is missing – once. Returns its id, or undefined when nothing is made. */
export function givePictureTask(s: PictureServices): string | undefined {
  try {
    const missing = missingPictures(s.settings.get().profile);
    if (missing.logo && takesCompanyCard(s.db)) delete missing.logo;
    if (!missing.photo && !missing.logo) return undefined;
    const manager = managerAgent(s.org.list());
    if (!manager || !firstAnswered(s) || homeElsewhere(s, manager.id)) return undefined;
    const known = new TaskRepo(s.db).onceOnly(ORIGINS.pictures, SYSTEM_ID)[0]; // also one the Manager brought from another PC: its key stayed there
    if (known) return known.id;
    const keys = [missing.photo ? 'profile.avatarFileId' : '', missing.logo ? 'profile.logoFileId' : ''].filter(Boolean).join(' and ');
    const view = s.tasks.create({
      title: pictureTaskTitle(missing), notes: pictureTaskNotes(missing), createdBy: SYSTEM_ID,
      assigneeKind: 'agent', assigneeId: manager.id, doneWhen: `wf call settings.get shows ${keys} set, or I found nothing that fits.`,
      at: s.clock.now() + FACE_START_MS, waitingOn: { on: 'outside', why: FACE_WAIT_WHY }, origin: ORIGINS.pictures,
    }, { clientId: PICTURE_TASK_KEY });
    return view.id;
  } catch (error) {
    s.log.warn('picture task not made', { error: String(error) });
    return undefined;
  }
}
