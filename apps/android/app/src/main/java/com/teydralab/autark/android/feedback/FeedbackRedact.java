// Owns: what is blacked out of a feedback text before it leaves this phone without the page – the Java twin of the page's
// redactText (apps/desktop/src/shared/secrets/redact-text.ts with token-patterns.ts and secret-names.ts): keys and tokens by
// their shape, "password: x", secret parameters of an address, e-mail addresses, user names in home folders, card numbers.
// Both run the same vectors (apps/desktop/test/redact-vectors/redact-v1.json), so a rule changed on one side alone fails a test.
// The classes are spelled out (WORD, SPACE, EDGE): JavaScript's \w, \d and \b are ASCII and its \s has its own list, while
// Android's regular expressions read them as Unicode.
// Never: Android classes, or text kept or logged.
package com.teydralab.autark.android.feedback;

import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

final class FeedbackRedact {
    private static final String W = "A-Za-z0-9_";
    private static final String WORD = "[" + W + "]";
    /** JavaScript's \b. */
    private static final String EDGE = "(?:(?<=" + WORD + ")(?!" + WORD + ")|(?<!" + WORD + ")(?=" + WORD + "))";
    private static final String S = "\\t\\n\\x0B\\f\\r \\u00A0\\u1680\\u2000-\\u200A\\u2028\\u2029\\u202F\\u205F\\u3000\\uFEFF";
    /** JavaScript's \s and \S. */
    private static final String SPACE = "[" + S + "]", NO_SPACE = "[^" + S + "]";
    private static final int ANY_CASE = Pattern.CASE_INSENSITIVE;

    /** secret-names.ts SECRET_TEXT_KEY: the words that name a secret in free text. */
    private static final String TEXT_KEY = "[" + W + "\\-]*(?:authorization|passphrase|ciphertext|credential|private[_\\-]?key|access[_\\-]?key|password|passwort|"
            + "kennwort|passcode|passwd|secret|api[_\\-]?key|cookie|cipher|bearer|token|pwd|jwt|otp)";

    private static final Object[][] RULES = {
        { Pattern.compile("-----BEGIN [A-Z ]*PRIVATE KEY-----(?s:.*?)-----END [A-Z ]*PRIVATE KEY-----"), "[private key]" },
        { Pattern.compile(EDGE + "(?:sk|pk|rk)-(?:proj-|live-|test-|ant-(?:api[0-9]+-)?|or-v1-)?[A-Za-z0-9_\\-]{16,}"), "[key]" },
        { Pattern.compile(EDGE + "(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}" + EDGE), "[key]" },
        { Pattern.compile(EDGE + "whsec_[A-Za-z0-9]{16,}" + EDGE), "[token]" },
        { Pattern.compile(EDGE + "gh[pousr]_[A-Za-z0-9]{20,}" + EDGE), "[token]" },
        { Pattern.compile(EDGE + "github_pat_[A-Za-z0-9_]{20,}" + EDGE), "[token]" },
        { Pattern.compile(EDGE + "xox[abposr]-[A-Za-z0-9\\-]{10,}" + EDGE), "[token]" },
        { Pattern.compile(EDGE + "AKIA[0-9A-Z]{16}" + EDGE), "[key]" },
        { Pattern.compile(EDGE + "AIza[0-9A-Za-z_\\-]{30,}" + EDGE), "[key]" },
        { Pattern.compile(EDGE + "eyJ[A-Za-z0-9_\\-]{8,}\\.[A-Za-z0-9_\\-]{8,}\\.[A-Za-z0-9_\\-]{8,}"), "[token]" },
        { Pattern.compile(EDGE + "((?:Bearer|Basic)" + SPACE + "+)[A-Za-z0-9._~+/=\\-]{12,}", ANY_CASE), "$1[token]" },
        { Pattern.compile(EDGE + "(" + TEXT_KEY + ")(" + SPACE + "*[:=](?!//)" + SPACE + "*)(?:\"[^\"]*\"|'[^']*'|" + NO_SPACE + "+)", ANY_CASE), "$1$2[redacted]" },
    };
    private static final Pattern PARAMETER = Pattern.compile("([?&#;])([" + W + ".\\-]{1,80})=([^&#" + S + "]+)");
    private static final Object[][] PERSONAL = {
        { Pattern.compile(EDGE + "[A-Za-z0-9._%+\\-]+@[A-Za-z0-9.\\-]+\\.[A-Za-z]{2,}" + EDGE), "[email]" },
        { Pattern.compile(EDGE + "([A-Za-z]:\\\\(?:Users|Dokumente und Einstellungen|Documents and Settings)\\\\)[^\\\\\"'<>|" + S + "]+", ANY_CASE), "$1[user]" },
        { Pattern.compile("(/(?:Users|home)/)[^/\"'<>" + S + "]+"), "$1[user]" },
    };
    private static final Pattern CARD = Pattern.compile(EDGE + "(?:[0-9][ \\-]?){13,19}" + EDGE);

    /** secret-names.ts WORD_PLACE: every word counts in an address. */
    private static final Set<String> NAMES = new HashSet<>(Arrays.asList(
            "token", "tokens", "secret", "secrets", "password", "passwords", "passwd", "passwort", "kennwort", "passphrase", "passcode", "pwd", "apikey",
            "accesskey", "privatekey", "authorization", "cookie", "cookies", "credential", "credentials", "cipher", "ciphertext", "jwt", "bearer", "otp",
            "key", "pass", "auth", "session", "sessionid", "signature", "salt", "dsn", "webhook", "pat", "private", "cert", "refresh", "csrf", "xsrf",
            "pin", "cvc", "cvv", "code", "state", "nonce", "sid", "sig"));
    /** secret-names.ts ENDINGS. */
    private static final List<String> ENDINGS = Arrays.asList("token", "secret", "password", "passwd", "pwd", "apikey", "cookie", "credential",
            "sessionid", "key", "auth", "signature", "code", "state", "nonce", "sid");

    private FeedbackRedact() {}

    /** Every rule in the page's order; redacted text stays the same when redacted again. */
    static String text(String text) {
        String out = replace(text, RULES);
        out = parameters(out);
        out = replace(out, PERSONAL);
        return cards(out);
    }

    private static String replace(String text, Object[][] rules) {
        String out = text;
        for (Object[] rule : rules) out = ((Pattern) rule[0]).matcher(out).replaceAll((String) rule[1]);
        return out;
    }

    private static String parameters(String text) {
        Matcher found = PARAMETER.matcher(text);
        StringBuilder out = new StringBuilder();
        int from = 0;
        while (found.find()) {
            if (!secretName(found.group(2))) continue;
            out.append(text, from, found.start()).append(found.group(1)).append(found.group(2)).append("=[redacted]");
            from = found.end();
        }
        return out.append(text, from, text.length()).toString();
    }

    private static String cards(String text) {
        Matcher found = CARD.matcher(text);
        StringBuilder out = new StringBuilder();
        int from = 0;
        while (found.find()) {
            if (!luhn(found.group().replaceAll("[^0-9]", ""))) continue;
            out.append(text, from, found.start()).append("[card]");
            from = found.end();
        }
        return out.append(text, from, text.length()).toString();
    }

    /** secret-names.ts isSecretName(name, 'address'): a word of the name, or two neighbours joined, names a secret. */
    static boolean secretName(String name) {
        String before = null;
        String spaced = name.replaceAll("([a-z0-9])([A-Z])", "$1 $2").replaceAll("([A-Z]+)([A-Z][a-z])", "$1 $2");
        for (String word : spaced.toLowerCase(Locale.ROOT).split("[^a-z0-9]+")) {
            if (word.isEmpty()) continue;
            if (names(word) || (before != null && names(before + word))) return true;
            before = word;
        }
        return false;
    }

    private static boolean names(String word) {
        if (NAMES.contains(word)) return true;
        for (String end : ENDINGS) if (word.length() > end.length() && word.endsWith(end)) return true;
        return false;
    }

    private static boolean luhn(String digits) {
        if (digits.length() < 13 || digits.length() > 19) return false;
        int sum = 0;
        for (int i = 0; i < digits.length(); i++) {
            int digit = digits.charAt(digits.length() - 1 - i) - '0';
            if (i % 2 == 1) { digit *= 2; if (digit > 9) digit -= 9; }
            sum += digit;
        }
        return sum % 10 == 0;
    }
}
