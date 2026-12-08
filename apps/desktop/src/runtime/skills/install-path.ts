// Portable relative paths only: no aliases, directory traversal, ADS, or Windows devices.
// Owns: the rule for a safe relative skill file path. Never: touches the file system.
export function checkSkillFilePath(file: string): void {
  if (file.length > 240 || file.split('/').some(part =>
    !/^[a-z0-9_.-][a-z0-9_. -]{0,99}$/i.test(part) || /[. ]$/.test(part)
    || /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(?: *\.|$)/i.test(part))) {
    throw new Error('Skill contains an unsafe file path.');
  }
}
