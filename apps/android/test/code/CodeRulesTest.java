// Owns: CodeRules on a plain Java: what a request may ask for, how a long answer is cut, the answer's shape, the run's clock,
// which notifications are the code's own.
// Never: runs code or asks Android; that is proven on emulators.
package com.teydralab.autark.android.code;

import com.teydralab.autark.android.relay.Json;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Map;

public final class CodeRulesTest {
    private static int checks;

    public static void main(String[] args) {
        requests();
        answers();
        cutting();
        clock();
        names();
        notices();
        System.out.println("CodeRulesTest: " + checks + " checks passed");
    }

    private static void requests() {
        equal(20, CodeRules.asked(Json.map("code", "return 1")).seconds);
        equal("return 1", CodeRules.asked(Json.map("code", "return 1")).code);
        equal(120, CodeRules.asked(Json.map("code", "x", "seconds", 120.0)).seconds);
        equal(2, CodeRules.asked(Json.map("code", "x", "seconds", 1.5)).seconds);
        for (Object wrong : new Object[] { 0.0, 0.5, 121.0, -3.0, Double.NaN, "20" })
            equal("The code may run 1 to 120 seconds.", CodeRules.asked(Json.map("code", "x", "seconds", wrong)).wrong);
        for (Object wrong : new Object[] { null, "", "  \n", 5.0 }) equal("The step needs the code to run.", CodeRules.asked(Json.map("code", wrong)).wrong);
        equal("The step needs the code to run.", CodeRules.asked(null).wrong);
        equal(null, CodeRules.asked(Json.map("code", text('a', CodeRules.CODE_BYTES))).wrong);
        equal("The code is longer than 64 KB.", CodeRules.asked(Json.map("code", text('a', CodeRules.CODE_BYTES + 1))).wrong);
        equal("The code is longer than 64 KB.", CodeRules.asked(Json.map("code", text('ä', CodeRules.CODE_BYTES / 2 + 1))).wrong);
    }

    private static void answers() {
        equal("{\"ok\":true,\"result\":{\"lat\":48.2},\"log\":[\"a\",\"b\"],\"ms\":12}", Json.write(CodeRules.ran("{\"lat\":48.2}", Arrays.asList("a", "b"), false, 12)));
        equal("{\"ok\":true,\"result\":null,\"log\":[],\"ms\":0}", Json.write(CodeRules.ran(null, none(), false, -4)));
        equal("{\"ok\":false,\"error\":{\"message\":\"x is not defined\",\"line\":3},\"log\":[\"a\"],\"ms\":7}",
            Json.write(CodeRules.failed("x is not defined", 3, Collections.singletonList("a"), false, 7)));
        equal("{\"ok\":false,\"error\":{\"message\":\"The code failed without a message.\"},\"log\":[],\"ms\":7}", Json.write(CodeRules.failed(" ", 0, none(), false, 7)));
        equal(true, CodeRules.ran("1", none(), true, 1).get("cut"));
        check(!CodeRules.ran("1", none(), false, 1).containsKey("cut"), "an answer that fits is not called cut");
    }

    private static void cutting() {
        // Exactly full, then one more.
        String full = Json.write(text('a', CodeRules.ANSWER_BYTES - 2));
        equal(CodeRules.ANSWER_BYTES, CodeRules.bytes(full));
        check(!CodeRules.ran(full, none(), false, 1).containsKey("cut"), "a full result stays whole");
        Map<String, Object> over = CodeRules.ran(Json.write(text('a', CodeRules.ANSWER_BYTES)), none(), false, 1);
        equal(true, over.get("cut"));
        check(over.get("result") instanceof String, "what is too long comes back as the beginning of its text");
        cutToFit(over);

        // A long result leaves the log its share, and the first lines stay.
        List<String> log = new ArrayList<>();
        for (int i = 0; i < 4000; i++) log.add("line " + i + " " + text('x', 40));
        Map<String, Object> both = CodeRules.ran(Json.write(text('\n', CodeRules.ANSWER_BYTES)), log, false, 1);
        cutToFit(both);
        List<?> kept = (List<?>) both.get("log");
        equal(log.get(0), kept.get(0));
        check(kept.size() > 500 && kept.size() < 700, "the log keeps about 32 KB: " + kept.size());

        // Without a long result the log may use all of it.
        Map<String, Object> logs = CodeRules.ran("1", log, false, 1);
        fits(logs);
        equal(log, logs.get("log"));
        check(!logs.containsKey("cut"), "a long log beside a short result stays whole");
        for (int i = 4000; i < 8000; i++) log.add("line " + i + " " + text('x', 40));
        Map<String, Object> longer = CodeRules.ran("1", log, false, 1);
        cutToFit(longer);
        check(((List<?>) longer.get("log")).size() > 4800, "a log that is too long keeps what fits");

        // Never half of a character pair, at any room.
        String faces = "a\uD83D\uDE00\uD83D\uDE00\"\u0001";
        for (int room = 3; room < 40; room++) {
            String part = CodeRules.fitting(faces, room);
            check(part.isEmpty() || !Character.isHighSurrogate(part.charAt(part.length() - 1)), "half a pair at " + room);
            check(faces.startsWith(part) && (part.isEmpty() || CodeRules.size(part) <= room), "fits at " + room);
        }
        equal(faces, CodeRules.fitting(faces, 100));

        Map<String, Object> error = CodeRules.failed(text('e', 100_000), 1, log, false, 1);
        check(((String) ((Map<?, ?>) error.get("error")).get("message")).length() <= CodeRules.MESSAGE_CHARS + 2, "a long message is cut");
        cutToFit(error);
    }

    private static void clock() {
        CodeRules.Clock clock = new CodeRules.Clock(10);
        equal(10_000L, clock.left(5));
        clock.start(1_000);
        equal(9_000L, clock.left(2_000));
        check(clock.ask(3_000), "a question may begin");
        equal(8_000L, clock.left(60_000));
        equal(18_000L, clock.question(60_000));
        equal(0L, clock.question(500_000));
        clock.answered(63_000);
        equal(8_000L, clock.left(63_000));
        equal(0L, clock.left(71_000));
        equal(0L, clock.left(90_000));
        // The second question has what the first one left, then none is left.
        CodeRules.Clock two = new CodeRules.Clock(10);
        two.start(0);
        check(two.ask(0), "first");
        two.answered(70_000);
        check(two.ask(70_000), "second");
        equal(5_000L, two.question(70_000));
        two.answered(75_000);
        check(!two.ask(76_000), "no time for a third question");
        equal(9_000L, two.left(76_000));
        two.answered(80_000);
        equal(5_000L, two.left(80_000));
    }

    private static void names() {
        equal("android.permission.READ_CALENDAR", CodeRules.permission(" READ_CALENDAR "));
        equal("android.permission.CAMERA", CodeRules.permission("android.permission.CAMERA"));
        for (String wrong : new String[] { null, "", " ", "READ CALENDAR", "android.permission.", ".CAMERA", "a;b" }) equal(null, CodeRules.permission(wrong));
        // Text between the two processes: cut at a whole character, whatever its length.
        equal(0, CodeRules.utf8(null, 10).length);
        equal("abc", new String(CodeRules.utf8("abc", 3), StandardCharsets.UTF_8));
        String mixed = "a\u00E4\u20AC\uD83D\uDE00b";
        for (int most = 0; most <= CodeRules.bytes(mixed); most++) {
            byte[] part = CodeRules.utf8(mixed, most);
            check(part.length <= most && mixed.startsWith(new String(part, StandardCharsets.UTF_8)), "whole characters at " + most);
        }
    }

    private static void notices() {
        check(CodeRules.notice("notify", 3, "code.done") && CodeRules.notice("cancel", 2, "code.done"), "a notification of its own");
        for (String method : new String[] { "createNotificationChannel", "deleteNotificationChannel", "createNotificationChannelGroup", "deleteNotificationChannelGroup" }) {
            check(CodeRules.notice(method, 1, "code.done"), method + ": its own");
            for (String wrong : new String[] { null, "", "messages", "calls-silent-ring", "code", "Code.done", " code.done", "my.code.done" })
                check(!CodeRules.notice(method, 1, wrong), method + ": " + wrong);
        }
        for (String wrong : new String[] { null, "", "4108", "code" }) check(!CodeRules.notice("notify", 3, wrong) && !CodeRules.notice("cancel", 2, wrong), "the tag " + wrong);
        // Without a tag, whatever the number is called.
        check(!CodeRules.notice("notify", 2, "code.done") && !CodeRules.notice("cancel", 1, "code.done"), "no tag");
        for (String never : new String[] { "createNotificationChannels", "createNotificationChannelGroups", "cancelAll", "cancelAsPackage", "notifyAsPackage", "notifyAsUser",
                "setNotificationDelegate", "updateNotificationChannel" }) check(!CodeRules.notice(never, 1, "code.done"), never);
        for (String free : new String[] { "getNotificationChannel", "getNotificationChannels", "areNotificationsEnabled", "getImportance", "setInterruptionFilter",
                "getCurrentInterruptionFilter", "addAutomaticZenRule", "updateAutomaticZenRule", "toString" }) check(CodeRules.notice(free, 1, "messages"), free);
    }

    /** What the contract counts: the result and the log together, at most 256 KB. */
    private static void fits(Map<String, Object> answer) {
        int size = CodeRules.bytes(Json.write(answer.get(answer.containsKey("result") ? "result" : "error"))) + CodeRules.bytes(Json.write(answer.get("log")));
        check(size <= CodeRules.ANSWER_BYTES + 2, "the answer is within its limit: " + size);
    }

    private static void cutToFit(Map<String, Object> answer) {
        equal(true, answer.get("cut"));
        fits(answer);
    }

    private static List<String> none() { return Collections.emptyList(); }

    private static String text(char c, int length) {
        char[] all = new char[length];
        Arrays.fill(all, c);
        return new String(all);
    }

    private static void equal(Object expected, Object actual) {
        checks++;
        if (expected == null ? actual != null : !expected.equals(actual)) throw new AssertionError("expected " + expected + " but got " + actual);
    }

    private static void check(boolean ok, String what) {
        checks++;
        if (!ok) throw new AssertionError(what);
    }
}
