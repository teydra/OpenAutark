// Git itself instead of its wrapper (6.1.34). Git for Windows puts <root>\cmd on PATH (some setups <root>\bin): the
// git.exe there only sets a few variables and starts <root>\mingw64\bin\git.exe. That second process doubles the time of
// a short call (134 against 71 ms, teydra-server 24.12.2026), and Windows keeps an access token for good each time a
// program ends that had started another one (242,586 of them, 503 MB, after 30 hours). Since 2.26 git sets the same
// variables itself when MSYSTEM is not set (compat/mingw.c setup_windows_environment), so hooks, aliases and ssh see
// what they see through the wrapper. PATH stays as it is: mingw64\bin on it would show agents 44 more programs.
// Owns: which file is git itself, and how PowerShell takes it. Never: changes PATH, starts git, touches another git.

import { statSync } from 'node:fs';
import path from 'node:path';

/** Where git itself lies below the root, newest layout first (where ucrt64 is, mingw64\bin holds a wrapper too). */
const PLACES = ['ucrt64', 'clangarm64', 'mingw64', 'mingw32'];

type IsFile = (file: string) => boolean;
const defaultIsFile: IsFile = (file) => { try { return statSync(file).isFile(); } catch { return false; } };

/** The git that a Windows wrapper (<root>\cmd\git.exe, <root>\bin\git.exe) starts; any other file comes back as it is. */
export function gitItself(file: string, isFile: IsFile = defaultIsFile): string {
  const dir = path.win32.dirname(file);
  if (!/^(cmd|bin)$/i.test(path.win32.basename(dir))) return file;
  const root = path.win32.dirname(dir);
  return PLACES.map((place) => path.win32.join(root, place, 'bin', 'git.exe')).find(isFile) ?? file;
}

const quoted = (text: string): string => `'${text.replace(/['\u2018\u2019\u201a\u201b]/g, '$&$&')}'`;

/**
 * The line an agent's PowerShell command starts with, so that `git` in it is git itself: PowerShell asks this action
 * about each program it found, and it swaps the one wrapper for the git behind it. `Get-Command git`, exit codes, pipes
 * and a git put first on PATH inside the command stay as they are. '' where the first git on PATH is no such wrapper.
 * With MSYSTEM set, or before 2.26, git would not set up its variables: then the wrapper runs as before.
 */
export function gitLookup(env: NodeJS.ProcessEnv, isFile: IsFile = defaultIsFile): string {
  const key = Object.keys(env).find((name) => name.toUpperCase() === 'PATH');
  const PATH = key ? env[key] ?? '' : '';
  const wrapper = PATH.split(';').map((entry) => entry.trim().replace(/^"(.*)"$/, '$1'))
    .filter((dir) => dir && path.win32.isAbsolute(dir)).map((dir) => path.win32.join(dir, 'git.exe')).find(isFile);
  const itself = wrapper && gitItself(wrapper, isFile);
  if (!wrapper || !itself || itself === wrapper) return '';
  return `$ExecutionContext.InvokeCommand.PostCommandLookupAction={ param($n,$e) if ($e.Command -is [Management.Automation.ApplicationInfo] -and $e.Command.Path -eq ${quoted(wrapper)} -and -not $env:MSYSTEM) { $g=Get-Command ${quoted(itself)} -CommandType Application -ErrorAction Ignore; if ($g -and $g.Version -ge [version]'2.26') { $e.Command=$g } } }\n`;
}
