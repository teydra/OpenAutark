// The environment variables a plugin's process gets: this list and no other, so a variable that is new on this PC is not in it.
// They are what Node and the system need to start, to find the person's folders and programs, to write dates and texts their way
// and to reach the internet. With the runtime's own token a plugin could pass for the person, and other programs keep keys here.
// Owns: this list. Never: a limit on what the code opens by itself – it runs as the person's own programs do.

const NAMES: ReadonlySet<string> = new Set([
  // Windows
  'SYSTEMROOT', 'SYSTEMDRIVE', 'WINDIR', 'COMSPEC', 'PATHEXT', 'OS', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE', 'COMPUTERNAME',
  'USERPROFILE', 'USERNAME', 'USERDOMAIN', 'HOMEDRIVE', 'HOMEPATH', 'APPDATA', 'LOCALAPPDATA', 'PROGRAMDATA', 'ALLUSERSPROFILE', 'PUBLIC',
  'PROGRAMFILES', 'PROGRAMFILES(X86)', 'PROGRAMW6432', 'COMMONPROGRAMFILES', 'COMMONPROGRAMFILES(X86)', 'COMMONPROGRAMW6432',
  // macOS and Linux; the last one is how an AppImage finds its own libraries
  'HOME', 'USER', 'LOGNAME', 'SHELL', 'XDG_DATA_HOME', 'XDG_CONFIG_HOME', 'XDG_CACHE_HOME', 'XDG_STATE_HOME', 'XDG_RUNTIME_DIR', 'XDG_DATA_DIRS',
  'XDG_CONFIG_DIRS', 'DISPLAY', 'WAYLAND_DISPLAY', 'XAUTHORITY', 'DBUS_SESSION_BUS_ADDRESS', 'LD_LIBRARY_PATH',
  // Everywhere: programs, the temp folder, language, certificates
  'PATH', 'TEMP', 'TMP', 'TMPDIR', 'LANG', 'LANGUAGE', 'TZ', 'NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE', 'SSL_CERT_DIR',
]);
/** Handed on unless a login stands in the address. */
const PROXIES: ReadonlySet<string> = new Set(['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY']);

export function pluginEnv(from: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [name, value] of Object.entries(from)) {
    const known = name.toUpperCase(); // Windows writes them in any case, and proxies are often written small
    if (NAMES.has(known) || known.startsWith('LC_') || (PROXIES.has(known) && !value?.includes('@'))) env[name] = value;
  }
  return { ...env, ELECTRON_RUN_AS_NODE: '1' }; // the desktop app's own program runs as Node
}
