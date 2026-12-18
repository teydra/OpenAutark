// Where the settings shared by the companies of one PC lie (runtime/settings/shared-values.ts writes them; main reads the
// device's before any company runs – main/launcher-companies.ts; the security rule counts the folder as Autark's setup).
// Owns: the names. Never: reading or writing.

/** The folder beside the company folders. */
export const LOCAL_SETTINGS_DIR = '.settings';

/** The file of the device value `key` ('section.key') below the companies folder. */
export const sharedValueFile = (companiesDir: string, key: string): string => `${companiesDir}/${LOCAL_SETTINGS_DIR}/device/${key}.json`;
