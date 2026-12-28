// The lists the Settings pages and the settings search share (Einfach-Runde 2, point 15, 30.11.2026): each declared once as a
// liveList (lib/use-load.ts) – read while a page or a search holds it, again after a reconnect while held, and again on its
// change event – so the Apps page, the Secrets page and the search words read one list each instead of loading their own,
// and the companies list is one for Settings and the profile menu.
// The Skills page asks for its own view of the skills (`every`), so the search keeps its default list here.
// Owns: these declarations. Never: draws, or loads a secret's value (secrets.list and secrets.groups carry metadata only).

import type { ConnectedApp } from '../../shared/model/apps.ts';
import type { CloudMachineView } from '../../shared/model/cloud-machine.ts';
import type { CompanyEntry, LocalUserCard } from '../../shared/model/companies.ts';
import type { SkillInfo } from '../../shared/model/knowledge.ts';
import type { SecretGroup, SecretInfo } from '../../shared/model/security.ts';
import { signal } from '@preact/signals';
import { liveList } from '../lib/use-load.ts';

export const appList = liveList<'apps.list', ConnectedApp>({ method: 'apps.list', reread: ['apps.changed'] });
export const secretList = liveList<'secrets.list', SecretInfo>({ method: 'secrets.list', reread: ['secrets.changed'] });
export const secretGroupList = liveList<'secrets.groups', SecretGroup>({ method: 'secrets.groups', reread: ['secrets.changed'] });
/** The PC's cloud machines (Settings › Devices, CloudMachineRows.tsx). */
export const cloudList = liveList<'cloud.list', CloudMachineView>({ method: 'cloud.list', reread: ['cloud.changed'] });
/** This PC's users, who come with the companies: also those without one. Undefined: this window lists none. */
export const pcUsers = signal<LocalUserCard[] | undefined>(undefined);
/** The companies on this PC with their facts (the profile menu: a desktop window only). */
export const companyList = liveList<'companies.list', CompanyEntry>({ method: 'companies.list', params: () => ({ facts: true }), read: (answer) => { pcUsers.value = answer.users; return answer.companies; } });
/** The skills as skills.list gives them by default (the search's words; the Skills page reads its own `every` view). */
export const skillList = liveList<'skills.list', SkillInfo>({ method: 'skills.list', reread: ['skills.changed'] });
