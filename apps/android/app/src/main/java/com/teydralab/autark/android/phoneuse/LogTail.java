// Owns: what of Autark's own log leaves the phone for phone.logcat (09.12.2026, quest 3.1.31 step 2): the lines of one
// `logcat -v threadtime,epoch,usec` read, the newest ones within a line cap and a byte cap, and the redaction every line
// passes before it is counted – tokens, keys, passwords, bearer headers, secret:// handles, e-mail addresses and phone
// numbers, whole Cookie values, provider keys, card numbers and the line after a bare "token:" label show as [redacted] (the tag is
// masked too; the time, pid and priority stay readable). Pure Java, so a host test pins it.
// Never: reads the log, runs a command, or lets a line out unredacted.
package com.teydralab.autark.android.phoneuse;

import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

final class LogTail {
    private LogTail() {}

    /** The most lines one answer holds, and its size: the same bounds as the ADB route (desktop maintenance.ts LOG_LINES_MAX, LOG_CHARS_MAX), which the PC re-checks. */
    static final int MAX_LINES = 500;
    static final int MAX_BYTES = 24_000;
    /** One line is cut here (a stack frame or a message is far shorter). */
    static final int MAX_LINE = 1_000;
    static final String MASK = "[redacted]";

    /** `lines` oldest first; `truncated` when older lines or the end of a line were left out. */
    static final class Tail {
        final List<String> lines;
        final boolean truncated;
        Tail(List<String> lines, boolean truncated) { this.lines = lines; this.truncated = truncated; }
    }

    /** `1771761600.123456  1234  1250 I Tag: message` – the time, pid, tid, priority and tag are the head, the rest the message. */
    private static final Pattern HEAD = Pattern.compile("^(\\s*\\d+\\.\\d+\\s+\\d+\\s+\\d+\\s+[VDIWEF]\\s+)([^:]*?)(:\\s)(.*)$");
    private static final Pattern STAMP = Pattern.compile("^\\s*(\\d+)\\.(\\d{1,6})\\s");

    // Order matters: the long forms first, so a shorter rule never leaves the rest of a secret behind. A rule with a group
    // keeps that group (the name before the value) and masks the value; the others mask what they match.
    private static final String NAME = "[A-Za-z0-9_.-]{0,40}?(?:token|secret|passw(?:or)?d|pwd|passphrase|api[_-]?key|auth(?:orization)?|credential|cookie|session|seed|private[_-]?key|signature)[A-Za-z0-9_.-]{0,40}"; // bounded, so a long dotted line never costs a quadratic scan
    private static final String[][] RULES = {
        {"eyJ[A-Za-z0-9_-]{5,}\\.[A-Za-z0-9_-]{5,}\\.[A-Za-z0-9_-]*", MASK},                                  // a JSON web token
        {"(?i)secret://\\S+", MASK},                                                                          // a stored secret's handle
        {"(?i)\\b(?:bearer|basic)\\s+[A-Za-z0-9._~+/=-]{6,}", MASK},                                        // an Authorization header's value
        {"(?<=://)[^/\\s:@]+:[^/\\s@]+@", MASK + "@"},                                                       // user:password@ in a link
        {"(?i)(\\b(?:set-)?cookie\\s*[:=]\\s*).+$", "$1" + MASK},                                            // a whole Cookie / Set-Cookie value, several parts, to the end of the line
        {"(?<![A-Za-z0-9_-])(?:sk-|ghp_|xox[a-z]-|AIza)[A-Za-z0-9_-]{16,}", MASK},                         // a provider key (OpenAI/Anthropic, GitHub, Slack, Google)
        {"(?i)(\"" + NAME + "\"\\s*:\\s*)(?:\"(?:[^\"\\\\]|\\\\.)*\"|[^\\s,}\\]]+)", "$1\"" + MASK + "\""}, // "token": "…"
        {"(?i)(\\b" + NAME + "\\s*[:=]\\s*)(?!\\[redacted\\])(?:\"[^\"]*\"|'[^']*'|[^\\s,;&)}\\]]+)", "$1" + MASK},          // token=…, password: …
        {"[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9-]{1,63}(?:\\.[A-Za-z0-9-]{1,63}){0,6}\\.[A-Za-z]{2,24}", MASK},                         // an e-mail address
        {"(?<![A-Za-z0-9_-])(?=[A-Za-z_-]*\\d)[A-Za-z0-9_-]{32,}(?![A-Za-z0-9_-])", MASK},                    // a key, hash or id of 32+ characters
        {"(?<![\\w.-])\\d(?:[ -]?\\d){12,18}(?![\\w.]|-\\d)", MASK},                                          // a card number, 13–19 digits, grouped by spaces or dashes
        {"\\+\\d[\\d ()-]{6,}\\d", MASK},                                                                    // +43 660 1234567
        {"(?<![\\w.])0\\d[\\d ()/-]{6,}\\d", MASK},                                                          // 0660 1234567
        {"(?<![\\w.])\\(?\\d{3}\\)?[ -]\\d{3}[ -]\\d{4}(?![\\w.])", MASK},                               // (555) 123-4567
        {"(?<![\\w.])\\d{10,15}(?![\\w.])", MASK},                                                          // a bare phone-sized number
    };
    private static final Pattern[] PATTERNS = new Pattern[RULES.length];
    static { for (int i = 0; i < RULES.length; i++) PATTERNS[i] = Pattern.compile(RULES[i][0]); }

    /** One log line with its secrets masked. */
    static String redact(String line) {
        Matcher head = HEAD.matcher(line);
        return head.matches() ? head.group(1) + mask(head.group(2)) + head.group(3) + mask(head.group(4)) : mask(line);
    }

    /** A line whose message ends in a secret's label with no value (`Authorization:`, `token=`): the value is on the next line. */
    private static final Pattern BARE_LABEL = Pattern.compile("(?i)\\b" + NAME + "\\s*[:=]\\s*(?:bearer|basic)?\\s*$");

    private static boolean endsInLabel(String line) {
        return BARE_LABEL.matcher(line.length() > 200 ? line.substring(line.length() - 200) : line).find();
    }

    /** The whole message of a line masked (the line after a bare label); the head stays. */
    private static String maskMessage(String line) {
        Matcher head = HEAD.matcher(line);
        return head.matches() ? head.group(1) + mask(head.group(2)) + head.group(3) + MASK : MASK;
    }

    private static String mask(String text) {
        String out = text;
        for (int i = 0; i < PATTERNS.length; i++) out = PATTERNS[i].matcher(out).replaceAll(RULES[i][1]);
        return out;
    }

    /**
     * The tail of a `logcat -d` read (oldest first): banner lines dropped, lines older than `sinceMs` (epoch ms, 0 for none)
     * dropped, every line redacted and cut to MAX_LINE, then the newest `count` lines (at most MAX_LINES) that fit MAX_BYTES.
     */
    static Tail of(List<String> raw, int count, long sinceMs) {
        int want = Math.max(1, Math.min(MAX_LINES, count));
        List<String> kept = new ArrayList<>();
        boolean afterLabel = false;
        for (String line : raw) {
            if (line == null || line.isEmpty() || line.startsWith("--------- ")) continue;
            boolean value = afterLabel; // the line after a bare label holds its value: its whole message is masked
            afterLabel = endsInLabel(line);
            if (sinceMs > 0 && !since(line, sinceMs)) continue;
            kept.add(value ? maskMessage(line.length() > 2 * MAX_LINE ? line.substring(0, 2 * MAX_LINE) : line) : line);
        }
        List<String> tail = new ArrayList<>();
        int bytes = 0;
        boolean cut = false;
        for (int i = kept.size() - 1; i >= 0 && tail.size() < want; i--) {
            String whole = kept.get(i);
            String line = redact(whole.length() > 2 * MAX_LINE ? whole.substring(0, 2 * MAX_LINE) : whole); // a line is cut before the patterns run: their work stays small
            if (line.length() > MAX_LINE) { line = line.substring(0, MAX_LINE - 1) + "…"; cut = true; }
            int size = line.getBytes(StandardCharsets.UTF_8).length + 1;
            if (bytes + size > MAX_BYTES) break;
            bytes += size;
            tail.add(line);
        }
        Collections.reverse(tail);
        return new Tail(tail, cut || tail.size() < kept.size());
    }

    /** Whether the line's own time (epoch seconds and microseconds at its start) is at or after `sinceMs`; a line without one is not. */
    private static boolean since(String line, long sinceMs) {
        Matcher stamp = STAMP.matcher(line);
        if (!stamp.find()) return false;
        String micro = (stamp.group(2) + "000000").substring(0, 6);
        return Long.parseLong(stamp.group(1)) * 1000 + Long.parseLong(micro) / 1000 >= sinceMs;
    }
}
