// Owns: CodeWords on a plain Java: which `const` becomes `let`, and that a text, a comment, a pattern, a property and every place stay.
// Never: runs code; what the engine makes of it is proven on emulators.
package com.teydralab.autark.android.code;

public final class CodeWordsTest {
    private static int checks;

    public static void main(String[] args) {
        declarations();
        left();
        slashes();
        templates();
        unfinished();
        System.out.println("CodeWordsTest: " + checks + " checks passed");
    }

    private static void declarations() {
        reads("for (const x of list) go(x);", "for (let   x of list) go(x);");
        reads("for (const [k, v] of all) { const j = k; }", "for (let   [k, v] of all) { let   j = k; }");
        reads("const{a}=b;const[c]=d", "let  {a}=b;let  [c]=d");
        reads("const\n  x = 1", "let  \n  x = 1");
        reads("x => { const y = x; return y; }", "x => { let   y = x; return y; }");
    }

    private static void left() {
        for (String same : new String[] {
            "", "let x = 1; var constant = 2; return constant", "return { const: 1 }.const", "return { const() { return 1; } }", "o.const [0]", "o?.const [0]",
            "return 'a const b' + \"const c\"", "return 'it\\'s const x'", "// const x = 1; it's\n", "/* const x\n const y */", "return $const + const1" }) reads(same, same);
        reads("// it's\nconst x = 1", "// it's\nlet   x = 1");
        reads("/* \" */ const x = 'const y'; const z = 1", "/* \" */ let   x = 'const y'; let   z = 1");
    }

    private static void slashes() {
        reads("return /const a['\"/]/.test(s); const b = 1", "return /const a['\"/]/.test(s); let   b = 1");
        reads("s.replace(/'/g, ''); const b = 1", "s.replace(/'/g, ''); let   b = 1");
        reads("a / b; const c = '/'; d", "a / b; let   c = '/'; d");
        reads("(a) / 2; const c = [6][0] / 3; const d = 1", "(a) / 2; let   c = [6][0] / 3; let   d = 1");
        reads("i++ / 2; const c = 1; j / 2", "i++ / 2; let   c = 1; j / 2");
        reads("o.in / 2; const c = 1; j / 2", "o.in / 2; let   c = 1; j / 2");
    }

    private static void templates() {
        reads("`const a ${b} const c`; const d = 1", "`const a ${b} const c`; let   d = 1");
        reads("`${f(() => { const a = {}; return `const ${a}`; })} const b`; const c = 1",
            "`${f(() => { let   a = {}; return `const ${a}`; })} const b`; let   c = 1");
        reads("`${a}/${b}`; const c = 1", "`${a}/${b}`; let   c = 1");
        reads("`\\` const a \\${ const b`; const c = 1", "`\\` const a \\${ const b`; let   c = 1");
    }

    /** Code that does not end where it should is the engine's to refuse; reading it neither fails nor hangs. */
    private static void unfinished() {
        for (String open : new String[] { "'", "\"a", "`", "`${", "`${`", "/", "return /[", "/*", "//", "'\\", "`\\", "return /\\", "}", "}}`${}", "const", "const ", "`a${b}" }) reads(open, open);
        reads("x = 'open\nconst y = 1", "x = 'open\nlet   y = 1");
    }

    private static void reads(String code, String expected) {
        checks += 2;
        String read = CodeWords.read(code);
        if (!expected.equals(read)) throw new AssertionError("expected " + expected + " but got " + read);
        if (read.length() != code.length()) throw new AssertionError("a place moved in " + code);
    }
}
