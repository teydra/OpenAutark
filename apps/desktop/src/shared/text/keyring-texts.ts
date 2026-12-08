// Words about the Linux system keyring (3.1.81): the keyring page of the repair screen and the one line before the system's
// first keyring prompt, in English and – on a German system – in German (the code → language mapping of welcome-languages.ts).
// Owns: these words and the two reasons the storage check gives. Never: reads the system's language (the caller hands it in).

import { welcomeLanguage } from './welcome-languages.ts';

/** Why the storage check refused (main/host-services.ts storageProblem); the screen says them in the system's language. */
export const NO_KEYRING = 'No system keyring is available, so secrets cannot be stored safely.';
export const NO_SECURE_STORAGE = 'Secure storage is not available on this system.';

const EN = {
  title: 'Autark needs an unlocked system keyring',
  noKeyring: NO_KEYRING,
  noSecureStorage: NO_SECURE_STORAGE,
  notOpened: 'Your data was not opened.',
  unlock: 'If you already use Autark, unlock the same keyring used for this profile. On a new setup, enable GNOME Keyring or KWallet in your desktop session.',
  tryAgain: 'Try again',
  help: 'Help',
  more: 'More…',
  otherVersion: 'Other version…',
  exportData: 'Export my data',
  startFresh: 'Start fresh – keep my old data',
  diagnostics: 'Export diagnostics',
  starting: 'Starting again…',
  savedTo: 'Saved to',
  beforePrompt: 'Autark keeps your keys in the system keyring – your system may ask for its password now.',
  proceed: 'Continue',
};

export type KeyringWords = Readonly<typeof EN>;

const DE: KeyringWords = {
  title: 'Autark braucht einen entsperrten System-Schlüsselbund',
  noKeyring: 'Es ist kein System-Schlüsselbund verfügbar, deshalb kann Autark Schlüssel nicht sicher speichern.',
  noSecureStorage: 'Auf diesem System gibt es keinen sicheren Speicher.',
  notOpened: 'Deine Daten wurden nicht geöffnet.',
  unlock: 'Wenn du Autark schon nutzt: Entsperre denselben Schlüsselbund wie bisher. Bei einer neuen Einrichtung: Aktiviere GNOME Keyring oder KWallet in deiner Desktop-Sitzung.',
  tryAgain: 'Nochmal versuchen',
  help: 'Hilfe',
  more: 'Mehr…',
  otherVersion: 'Andere Version…',
  exportData: 'Meine Daten exportieren',
  startFresh: 'Neu anfangen – alte Daten behalten',
  diagnostics: 'Diagnose exportieren',
  starting: 'Startet neu…',
  savedTo: 'Gespeichert unter',
  beforePrompt: 'Autark bewahrt deine Schlüssel im System-Schlüsselbund auf – dein System fragt jetzt vielleicht nach dessen Passwort.',
  proceed: 'Weiter',
};

/** The words for a system language ('de-AT' → German; anything else, or none → English). */
export function keyringWords(language: string | undefined): KeyringWords {
  return welcomeLanguage(language) === 'de' ? DE : EN;
}
