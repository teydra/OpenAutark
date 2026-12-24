// Owns: the rules of an agent's code on this phone, as plain Java: what a request may ask for, how long it may run, how much
// it may bring back, how an answer that is too long is cut, the shape of every answer, and which notifications are the code's own.
// Never: Android or the script engine, so the same rules run in host tests; a word of the code or its result in a log.
package com.teydralab.autark.android.code;

import com.teydralab.autark.android.relay.Json;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

final class CodeRules {
    static final int CODE_BYTES = 64 * 1024, ANSWER_BYTES = 256 * 1024, LOG_SHARE = 32 * 1024, MESSAGE_CHARS = 4000;
    static final int SECONDS = 20, SECONDS_MOST = 120, QUESTION_SECONDS = 75;

    /** How the code's own notifications, channels and groups are called. */
    static final String OWN_NOTICES = "code.";

    private CodeRules() { }

    /** May the code call this method of Android's NotificationManager with so many arguments, the first of them this name (a tag, a channel's
     *  or a group's id)? To Android the code is the app: it could take away an open question, or make the channel of calls silent for good. */
    static boolean notice(String method, int arguments, String name) {
        boolean own = name != null && name.startsWith(OWN_NOTICES);
        switch (method) {
            case "notify": return arguments == 3 && own;
            case "cancel": return arguments == 2 && own;
            case "createNotificationChannel": case "createNotificationChannelGroup":
            case "deleteNotificationChannel": case "deleteNotificationChannelGroup": return arguments == 1 && own;
            default: return !method.matches("(notify|cancel|create|delete).*|update.*Channel.*|setNotificationDelegate");
        }
    }

    /** What the PC asked for, checked; wrong says in one sentence what does not fit. */
    static final class Asked {
        final String code, wrong;
        final int seconds;

        private Asked(String code, int seconds, String wrong) { this.code = code; this.seconds = seconds; this.wrong = wrong; }
    }

    static Asked asked(Map<String, Object> args) {
        Object code = args == null ? null : args.get("code"), seconds = args == null ? null : args.get("seconds");
        if (!(code instanceof String) || ((String) code).trim().isEmpty()) return new Asked(null, 0, "The step needs the code to run.");
        if (bytes((String) code) > CODE_BYTES) return new Asked(null, 0, "The code is longer than 64 KB.");
        if (seconds == null) return new Asked((String) code, SECONDS, null);
        double number = seconds instanceof Number ? ((Number) seconds).doubleValue() : Double.NaN;
        if (!(number >= 1 && number <= SECONDS_MOST)) return new Asked(null, 0, "The code may run 1 to 120 seconds.");
        return new Asked((String) code, (int) Math.ceil(number), null);
    }

    /** The code ran: its result (JSON text) and its log lines, cut to what one answer may hold. */
    static Map<String, Object> ran(String result, List<String> log, boolean logCut, long ms) {
        return answer(result == null ? "null" : result, null, log, logCut, ms);
    }

    /** The code itself failed. This is an answer like any other: the agent wrote the code and has to see its own mistake. */
    static Map<String, Object> failed(String message, int line, List<String> log, boolean logCut, long ms) {
        String text = message == null || message.trim().isEmpty() ? "The code failed without a message." : message;
        Map<String, Object> error = Json.map("message", text.length() > MESSAGE_CHARS ? head(text, MESSAGE_CHARS) + " …" : text);
        if (line > 0) error.put("line", line);
        return answer(null, error, log, logCut, ms);
    }

    private static Map<String, Object> answer(String result, Map<String, Object> error, List<String> log, boolean logCut, long ms) {
        boolean cut = logCut;
        int logSize = 0;
        for (String line : log) logSize += size(line);
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("ok", error == null);
        int left = ANSWER_BYTES;
        if (error == null) {
            // The log keeps up to 32 KB beside a long result; what the result does not need, the log gets as well.
            int room = ANSWER_BYTES - Math.min(logSize, LOG_SHARE);
            Object value;
            if (bytes(result) <= room) { value = Json.parse(result); left -= bytes(result); }
            else {
                String kept = fitting(result, room);
                value = kept;
                left -= size(kept);
                cut = true;
            }
            out.put("result", value);
        } else {
            out.put("error", error);
            left -= bytes(Json.write(error));
        }
        List<String> kept = new ArrayList<>();
        for (String line : log) {
            if (size(line) > left) {
                String part = fitting(line, left);
                if (!part.isEmpty()) kept.add(part);
                cut = true;
                break;
            }
            kept.add(line);
            left -= size(line);
        }
        out.put("log", kept);
        out.put("ms", Math.max(0, ms));
        if (cut) out.put("cut", true);
        return out;
    }

    /** A right's full name: 'READ_CALENDAR' is Android's own; null for what is no name at all. */
    static String permission(String name) {
        String text = name == null ? "" : name.trim();
        if (!text.matches("[A-Za-z][A-Za-z0-9_]*(\\.[A-Za-z0-9_]+)*")) return null;
        return text.indexOf('.') < 0 ? "android.permission." + text : text;
    }

    /** Text for the way between the two processes, no longer than most bytes; never half of a character. */
    static byte[] utf8(String text, int most) {
        byte[] all = (text == null ? "" : text).getBytes(StandardCharsets.UTF_8);
        if (all.length <= most) return all;
        int end = most;
        while (end > 0 && (all[end] & 0xC0) == 0x80) end--;
        return Arrays.copyOf(all, end);
    }

    static int bytes(String text) { return text.getBytes(StandardCharsets.UTF_8).length; }

    /** What a text takes as a member of a JSON list: quotes, escapes and the comma. */
    static int size(String text) { return bytes(Json.write(text)) + 1; }

    /** The longest beginning of the text that takes no more than room as a JSON text; never half of a character pair. */
    static String fitting(String text, int room) {
        if (size(text) <= room) return text;
        int low = 0, high = text.length();
        while (low < high) {
            int middle = (low + high + 1) >>> 1;
            if (size(head(text, middle)) <= room) low = middle; else high = middle - 1;
        }
        return head(text, low);
    }

    private static String head(String text, int length) {
        int end = Math.min(length, text.length());
        if (end > 0 && end < text.length() && Character.isHighSurrogate(text.charAt(end - 1))) end--;
        return text.substring(0, end);
    }

    /** The run's clock: seconds of the code's own time. While the person looks at a question of Android it stands still, but all
     *  questions of one run together get 75 seconds, so a run always has an end. Times are in ms of a clock that never goes back. */
    static final class Clock {
        private final long allowed;
        private long started = -1, asking = -1, asked;

        Clock(int seconds) { allowed = seconds * 1000L; }

        void start(long now) { if (started < 0) started = now; }

        /** A question begins; false when the run has used up its time for questions. */
        boolean ask(long now) {
            if (asking >= 0) return true;
            if (asked >= QUESTION_SECONDS * 1000L) return false;
            asking = now;
            return true;
        }

        void answered(long now) {
            if (asking < 0) return;
            asked += Math.max(0, now - asking);
            asking = -1;
        }

        /** How long the open question may still stand. */
        long question(long now) {
            long open = asking < 0 ? 0 : Math.max(0, now - asking);
            return Math.max(0, QUESTION_SECONDS * 1000L - asked - open);
        }

        /** What the code itself has used. */
        long used(long now) {
            if (started < 0) return 0;
            long open = asking < 0 ? 0 : Math.max(0, now - asking);
            return Math.max(0, now - started - asked - open);
        }

        /** Ms until the run has to end, at the earliest; 0 when it is over. */
        long left(long now) { return started < 0 ? allowed : Math.max(0, allowed - used(now)); }
    }
}
