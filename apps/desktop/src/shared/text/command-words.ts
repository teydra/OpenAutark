// A command line as its statements, each in its words, for the words of a wait (command-thing.ts, 2.1.189). It reads
// PowerShell, sh and cmd alike, since a step does not say which one it was: `;`, `&&`, `||`, `|` and a new line end a
// statement, what stands in ( ) and { } is a statement of its own ahead of its owner, quoted text and comments are never
// one. So `rg "pr checks" src` is a search, and only `gh pr checks 975` asks for checks.
// runtime/tools/builtin/heavy-command.ts reads a line for its memory, runtime/files/shell-words.ts for the files it writes.
// Owns: that splitting. Never: says what a command does, or runs one.

/** `quoted`: it began with a quote, so as the first word of a PowerShell statement it is a value, no program. */
export interface Word { text: string; quoted: boolean }

/** A longer command is a script written on the spot; nobody can say its purpose in three words. */
const READ_MAX = 4000;
const DEPTH_MAX = 12;
/** Signs of a line where a backslash is a plain letter: PowerShell, or a path of Windows. */
const PLAIN_BACKSLASH = /(?:^|[\s;({|])(?:&\s|\$[\w:]+\s*=|[A-Za-z]+-[A-Z]\w+)|\b[A-Za-z]:\\/;

/** A variable that stands alone: PowerShell prints it, sh runs what it holds. */
const ALONE = /^\$\{?(?!(?:true|false|null|_)$)\w+\}?$/i;

/** The statements, the inner ones first; undefined when the line cannot be read for sure (too long, a quote left open, a
 *  command inside a text handed over whole, between sh's backticks or in a variable).
 *  A plain setting (`$gh='C:\…\gh.exe'`) is none; where its name stands as a program, its value does. */
export function statementsOf(command: string): Word[][] | undefined {
  if (command.length > READ_MAX) return undefined;
  // A text handed over whole (here-string, here-document) and a comment are not commands. One that is filled in as it is
  // made may run some: `$(git push)`.
  let runs = false;
  const text = command.replace(/\r\n?/g, '\n')
    .replace(/@(['"])[ \t]*\n([\s\S]*?)\n\1@/g, (_all, quote: string, body: string) => { runs ||= quote === '"' && body.includes('$('); return "''"; })
    .replace(/<#[\s\S]*?#>/g, ' ')
    .replace(/<<-?\s*(['"]?)(\w+)\1([^\n]*)\n([\s\S]*?)\n[ \t]*\2(?=\s|$)/g, (_all, quote: string, _name, rest: string, body: string) => { runs ||= !quote && /\$\(|`/.test(body); return rest; });
  const escapes = !PLAIN_BACKSLASH.test(text);
  if (runs || (escapes && /`[^`\n]+`/.test(text))) return undefined;
  const out: Word[][] = [];
  const values = new Map<string, string>();
  let at = 0;

  /** Reads up to the bracket that closes this level; false when the line ends before it. */
  const level = (closing: string, depth: number): boolean => {
    let words: Word[] = [];
    let word: Word | undefined;
    let assigned: string | undefined;
    const add = (chars: string, quoted = false) => { word ??= { text: '', quoted }; word.text += chars; };
    const endWord = () => {
      const program = words.length === 0 || words.at(-1)?.text === '&';
      if (word) words.push(program ? { ...word, text: values.get(word.text.toLowerCase()) ?? word.text } : word);
      word = undefined;
    };
    const end = () => {
      endWord();
      const [first] = words;
      const set = /^(\w+)=(.+)$/.exec(first?.text ?? '');
      if (escapes && words.length === 1 && !assigned && ALONE.test(first.text)) runs = true;
      if (words.length === 1 && assigned && (first.quoted || (/^[$\d(@-]/.test(first.text) && !/\w\(\)/.test(first.text)))) values.set(assigned, first.text); // `$x = $p.Kill()` does something
      else if (words.length === 1 && set && !first.quoted) values.set(`$${set[1].toLowerCase()}`, set[2]);
      else if (words.length) out.push(words);
      words = []; assigned = undefined;
    };
    for (; at < text.length; at++) {
      const char = text[at];
      const next = text[at + 1];
      if (char === closing) { end(); return true; }
      if (next !== undefined && (char === '`' || (char === '\\' && escapes && /[\s"'$&;|(){}\\]/.test(next)))) {
        if (next !== '\n') add(next);
        at++; continue;
      }
      if (char === '"' || char === "'") {
        add('', true);
        for (at++; at < text.length && text[at] !== char; at++) {
          if (char === '"' && (text[at] === '`' || (escapes && text[at] === '\\' && /["\\$]/.test(text[at + 1] ?? '')))) at++;
          if (char === '"' && text[at] === '$' && text[at + 1] === '(') { // "$(git push)" runs as the text is made
            at += 2;
            if (depth >= DEPTH_MAX || !level(')', depth + 1)) return false;
            add('$()'); continue;
          }
          add(text[at] ?? '');
        }
        if (at >= text.length) return false;
        continue;
      }
      if (char === '#' && !word) { while (at + 1 < text.length && text[at + 1] !== '\n') at++; continue; }
      if (char === '$' && next === '{') { // ${name}
        const close = text.indexOf('}', at);
        if (close < 0) return false;
        add(text.slice(at, close + 1)); at = close; continue;
      }
      if (char === '(' || char === '{') { // the owner keeps the empty brackets: `while()`, `().AddMinutes()`
        at++;
        if (depth >= DEPTH_MAX || !level(char === '(' ? ')' : '}', depth + 1)) return false;
        if (char === '(') add('()');
        else { endWord(); words.push({ text: '{}', quoted: false }); }
        continue;
      }
      if (char === '&' && (text[at - 1] === '>' || next === '>')) { add(char); continue; } // 2>&1, &>
      if (char === '&' && next !== '&' && !word && words.length === 0) { words.push({ text: '&', quoted: false }); continue; } // the call operator
      if (/[;&|\n)}]/.test(char)) { end(); continue; }
      if (/\s/.test(char)) { endWord(); continue; }
      if (char === '=') { // `$log = npm test`: the program stands behind the assignment
        const name: string | undefined = words.length === 0 ? word?.text : words.length === 1 && (!word || /^[-+*/]$/.test(word.text)) ? words[0].text : undefined;
        if (name && /^(?:\[[\w.]+(?:\[\])?\])?\$/.test(name)) { assigned = name.toLowerCase(); words = []; word = undefined; continue; }
      }
      add(char);
    }
    end();
    return closing === '';
  };
  return level('', 0) && !runs ? out : undefined;
}
