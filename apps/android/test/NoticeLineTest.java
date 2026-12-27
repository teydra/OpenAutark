// Owns: host checks of a line typed into a chat's notification (NoticeLine) with a PC made here: it goes with the chat's reference,
// follows the chat to its new number once, never into another chat, and says what came of it – taken, not sent, not known.
// Never: a phone or a PC; that the notification itself stays or goes is NoticeReply (read by ShellWiringTest).
package com.teydralab.autark.android;

import com.teydralab.autark.android.relay.Json;
import com.teydralab.autark.android.relay.PageLink;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

public final class NoticeLineTest {
    private static int assertions;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    private static void equal(Object want, Object is, String what) { check(want.equals(is), what + ": " + is); }

    /** One answer after the other: a String is an error code ("" for no answer), all else a result. */
    private static final class Pc implements PageLink.Pinned {
        final List<Object> answers;
        Runnable timeout;
        boolean disarmed, canceled;
        PageLink.Answer late;
        final List<String> asked = new ArrayList<>();
        final List<Map<String, Object>> lines = new ArrayList<>();
        final List<NoticeLine.End> ends = new ArrayList<>();
        Pc(Object... answers) { this.answers = new ArrayList<>(List.of(answers)); }

        @Override public void call(String method, Map<String, Object> params, PageLink.Answer answer) {
            asked.add(method + (params.containsKey("conversationId") ? " " + params.get("conversationId") : "") + (params.containsKey("chatRef") ? " " + params.get("chatRef") : ""));
            if (method.equals("messages.send")) lines.add(new java.util.LinkedHashMap<>(params));
            if (answers.isEmpty()) {
                late = answer;
                ((PageLink.TimedAnswer) answer).pending(() -> canceled = true);
                return;
            }
            Object next = answers.remove(0);
            if (PageLink.UNLINKED.equals(next)) answer.error(PageLink.UNLINKED, "unavailable");
            else if (next instanceof String) answer.error("Refused", (String) next);
            else answer.result(next);
        }

        Pc type(String ref) { return type(ref, null); }

        Pc type(String ref, String roomPublished) {
            NoticeLine.send(this, ref, roomPublished, "On my way", expire -> {
                check(timeout == null, "one deadline for all calls");
                timeout = expire;
                return () -> disarmed = true;
            }, ends::add);
            return this;
        }

        Pc expire() {
            check(ends.isEmpty() && !disarmed && late != null, "waiting for the unanswered call");
            timeout.run();
            check(canceled && disarmed && ends.size() == 1, "deadline releases the call and reports once");
            return this;
        }

        void is(NoticeLine.End end, List<String> calls, String what) {
            check(disarmed, what + ": deadline removed");
            timeout.run(); // even a timeout already running cannot report twice
            equal(List.of(end), ends, what);
            equal(calls, asked, what);
            check(answers.isEmpty(), what + ": every answer was asked for");
        }
    }

    public static void main(String[] args) {
        Map<String, Object> took = Json.map("id", "m1"), ada = Json.map("id", "3.7.2", "chatRef", "r_ada");

        List<Object> rows = List.of(ada);
        List<String> lookup = List.of("chats.list r_ada");
        List<String> sent = List.of("chats.list r_ada", "messages.send 3.7.2 r_ada");
        Pc pc = new Pc(rows, took).type("r_ada");
        pc.is(NoticeLine.End.SENT, sent, "the notice's chat has moved; the line follows it");
        check("On my way".equals(pc.lines.get(0).get("body")) && String.valueOf(pc.lines.get(0).get("clientId")).matches("msg_[0-9a-z]{32}"), "the words and a stable message id");

        check(!pc.lines.get(0).containsKey("roomPublished"), "ordinary notices send no audience marker");

        List<Object> shared = List.of(Json.map("id", "3.7.2", "chatRef", "r_ada", "settings", Json.map("roomPublished", "shared")));
        new Pc(shared).type("r_ada").is(NoticeLine.End.NOT_SENT, lookup, "a private reply never goes to the whole company");
        new Pc(shared).type("r_ada", "other").is(NoticeLine.End.NOT_SENT, lookup, "a different publication is not the same audience");
        new Pc(rows).type("r_ada", "shared").is(NoticeLine.End.NOT_SENT, lookup, "a missing audience cannot be verified");
        pc = new Pc(shared, took).type("r_ada", "shared");
        pc.is(NoticeLine.End.SENT, sent, "a company reply still follows a move");
        check("shared".equals(pc.lines.get(0).get("roomPublished")), "the PC can recheck the original audience at send");
        new Pc(rows, "conflict").type("r_ada").is(NoticeLine.End.NOT_SENT, sent, "shared after lookup: refusal never retries");

        for (String none : new String[] { null, "", " " })
            new Pc().type(none).is(NoticeLine.End.NOT_SENT, List.of(), "no reference: even an older PC gets nothing");
        for (Object bad : List.of("not_found", PageLink.UNLINKED, "", ada, List.of(), List.of(ada, ada),
                List.of(Json.map("id", "3.1.2")), List.of(Json.map("id", "3.1.2", "chatRef", "r_amy")),
                List.of(Json.map("id", " ", "chatRef", "r_ada"))))
            new Pc(bad).type("r_ada").is(NoticeLine.End.NOT_SENT, lookup, "missing or ambiguous destination");
        for (String refusal : List.of("forbidden", "not_found", "unavailable"))
            new Pc(rows, refusal).type("r_ada").is(NoticeLine.End.NOT_SENT, sent, "refused or moved again: no guess");
        for (String lost : List.of("", PageLink.UNLINKED))
            new Pc(rows, lost).type("r_ada").is(NoticeLine.End.UNKNOWN, sent, "lost acknowledgement: no second send");

        pc = new Pc().type("r_ada").expire();
        pc.late.result(rows);
        pc.is(NoticeLine.End.NOT_SENT, lookup, "no late send to a moved chat");
        pc = new Pc(rows).type("r_ada").expire();
        pc.late.result(took);
        pc.is(NoticeLine.End.UNKNOWN, sent, "late acknowledgement after a move");
        System.out.println(assertions + " notice line assertions passed.");
    }
}
