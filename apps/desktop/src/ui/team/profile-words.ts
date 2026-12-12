// Owns: Profile words in English and German. Never: decides which controls show.

import { permissionLang } from '../../shared/text/permission-words.ts';
import { settings } from '../lib/store.ts';

const EN = {
  profile: 'Profile', edit: 'Edit', close: 'Close', back: 'Back',
  search: 'Search in this chat', openChat: 'Open chat', call: 'Call',
  about: 'About', more: 'more', less: 'less', manager: 'Reports to', reports: 'Direct reports',
  working: 'Working', open: 'Not finished', stuck: 'Stuck', idle: 'Free', paused: 'Paused',
  auto: 'Auto', choosing: 'Choosing a model', pending: 'from next context', on: 'on', you: 'You',
  portrait: 'Make a new portrait', upload: 'Upload image', name: 'Name', role: 'Role',
  instructions: 'Instructions', instructionsHint: 'Saved in SYSTEM.md in its agent folder.',
  save: 'Save', cancel: 'Cancel',
};

const DE: typeof EN = {
  profile: 'Profil', edit: 'Bearbeiten', close: 'Schließen', back: 'Zurück',
  search: 'Suchen im Chat', openChat: 'Chat öffnen', call: 'Anrufen',
  about: 'Über', more: 'mehr', less: 'weniger', manager: 'Berichtet an', reports: 'Direktes Team',
  working: 'Arbeitet', open: 'Nicht fertig', stuck: 'Steckt fest', idle: 'Frei', paused: 'Pausiert',
  auto: 'Automatisch', choosing: 'Modell wird gewählt', pending: 'ab nächstem Kontext', on: 'auf', you: 'Du',
  portrait: 'Neues Porträt erstellen', upload: 'Bild hochladen', name: 'Name', role: 'Rolle',
  instructions: 'Anweisungen', instructionsHint: 'Wird im Agentenordner in SYSTEM.md gespeichert.',
  save: 'Speichern', cancel: 'Abbrechen',
};

export function profileLocale() {
  return permissionLang(settings.value?.profile?.language);
}

export function profileWords(): typeof EN {
  return profileLocale() === 'de' ? DE : EN;
}
