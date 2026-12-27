// Owns: a report sent without the page – the request Firebase gets (FeedbackReport), and that a report is never lost and never
// doubled on its way (FeedbackOutbox). Never: the network or Android.
package com.teydralab.autark.android.feedback;

import com.teydralab.autark.android.relay.Json;
import java.io.File;
import java.io.IOException;
import java.net.UnknownHostException;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

public final class FeedbackOutboxTest {
    private static int assertions;

    /** Firebase as the test sets it: a status, or a dead connection. */
    private static final class Firebase implements FeedbackOutbox.Sender {
        final List<String> ids = new ArrayList<>(), bodies = new ArrayList<>();
        int status = 200;
        String refuses, answer = "";
        IOException dead;
        @Override public FeedbackOutbox.Answer send(String id, String body) throws IOException {
            ids.add(id);
            bodies.add(body);
            if (dead != null) throw dead;
            return new FeedbackOutbox.Answer(body.equals(refuses) ? 400 : status, answer);
        }
    }

    public static void main(String[] args) throws Exception {
        request();
        File root = Files.createTempDirectory("feedback-outbox").toFile();
        try {
            arrives(new File(root, "a"));
            waits(new File(root, "b"));
            refused(new File(root, "c"));
            noSpace(new File(root, "d"));
        } finally {
            remove(root);
        }
        System.out.println(assertions + " feedback outbox assertions passed.");
    }

    private static void request() {
        is(FeedbackReport.url("some-project", "public-key", "1-a"),
                "https://firestore.googleapis.com/v1/projects/some-project/databases/(default)/documents/feedback?documentId=1-a&mask.fieldPaths=at&key=public-key", "the address the desktop uses");
        Map<?, ?> fields = fields(FeedbackReport.body("  password: hunter2 \n", 1766138400000L, "data:image/jpeg;base64,AAAA", "0.3.69", "Android app 0.3.69"));
        is(text(fields, "text"), "password: [redacted]", "the text is trimmed and redacted");
        is(((Map<?, ?>) fields.get("at")).get("integerValue"), "1766138400000", "the time is an integer written as a string");
        is(text(fields, "image"), "data:image/jpeg;base64,AAAA", "the screenshot goes along");
        is(fields.keySet().toString(), "[text, at, image, appVersion, device]", "only fields the rules allow");
        char[] big = new char[FeedbackReport.IMAGE_MAX + 1];
        java.util.Arrays.fill(big, 'x');
        is(fields(FeedbackReport.body("a", 1, new String(big), "", null)).keySet().toString(), "[text, at]", "a picture too large for a document stays out, empty fields too");
        char[] wide = new char[FeedbackReport.TEXT_MAX + 2];
        java.util.Arrays.fill(wide, 'a');
        wide[FeedbackReport.TEXT_MAX - 1] = '\uD83D';
        wide[FeedbackReport.TEXT_MAX] = '\uDE00';
        is(text(fields(FeedbackReport.body(new String(wide), 1, null, null, null)), "text").length(), FeedbackReport.TEXT_MAX - 1, "a long text is cut before half a character");
        is(FeedbackReport.device("0.3.69", " (Android 16; samsung SM-S918B)"), "Android app 0.3.69 · Android 16; samsung SM-S918B", "the page's device label");
        is(FeedbackReport.refusal(403, "{\"error\":{\"message\":\"Missing or insufficient permissions.\"}}"), "Firebase answered 403: Missing or insufficient permissions.", "a refusal in Firebase's words");
        is(FeedbackReport.refusal(502, "<html>"), "Firebase answered 502", "an answer that is no JSON");
    }

    private static void arrives(File folder) {
        Firebase firebase = new Firebase();
        FeedbackOutbox outbox = new FeedbackOutbox(folder);
        FeedbackOutbox.Sent sent = outbox.submit(1766138400000L, "one", firebase);
        is(sent.error, null, "it arrived");
        is(sent.safe, true, "and needs the form no more");
        is(firebase.bodies.toString(), "[one]", "sent once");
        is(firebase.ids.get(0).matches("1766138400000-[0-9a-f-]{36}"), true, "an id the rules take");
        is(outbox.waiting().size(), 0, "nothing stays");
    }

    private static void waits(File folder) {
        Firebase firebase = new Firebase();
        firebase.dead = new UnknownHostException("firestore.googleapis.com");
        FeedbackOutbox.Sent first = new FeedbackOutbox(folder).submit(2000000000000L, "later", firebase);
        is(first.error, "no internet connection", "offline in plain words");
        is(first.safe, true, "kept on the phone");
        new FeedbackOutbox(folder).submit(1000000000000L, "earlier", firebase);
        firebase.ids.clear();
        firebase.bodies.clear();
        FeedbackOutbox restarted = new FeedbackOutbox(folder);
        is(restarted.waiting().size(), 2, "both wait after a restart");
        is(restarted.round(firebase, 2000000000000L), true, "a dead connection: again soon");
        is(firebase.bodies.toString(), "[earlier]", "and it ends the round");
        String id = firebase.ids.get(0);
        firebase.dead = null;
        firebase.status = 409;
        is(restarted.round(firebase, 2000000000000L), false, "nothing left to try");
        is(firebase.bodies.toString(), "[earlier, earlier, later]", "oldest first, whole");
        is(firebase.ids.get(1), id, "a retry keeps its id, so it makes no second report");
        is(restarted.waiting().size(), 0, "409: an earlier try had arrived");
    }

    private static void refused(File folder) {
        Firebase firebase = new Firebase();
        FeedbackOutbox outbox = new FeedbackOutbox(folder);
        firebase.status = 503;
        is(outbox.submit(1000000000000L, "bad", firebase).error, "Firebase answered 503", "busy");
        outbox.submit(1000000000001L, "good", firebase);
        is(outbox.round(firebase, 1000000000002L), true, "a busy Firebase: again soon");
        firebase.status = 200;
        firebase.refuses = "bad";
        long gone = 1000000000000L + FeedbackOutbox.REFUSED_KEPT_MS;
        is(outbox.round(firebase, gone - 1), false, "a refusal for good is not repeated every minute");
        is(outbox.waiting().toString().startsWith("[1000000000000-"), true, "it stays for now, the next one still went");
        is(outbox.waiting().size(), 1, "only the refused one");
        firebase.refuses = null;
        for (int busy : new int[] { 408, 429, 503 }) {
            firebase.status = busy;
            is(outbox.round(firebase, 2 * gone), true, busy + ": again soon");
        }
        firebase.dead = new IOException("reset");
        is(outbox.round(firebase, 2 * gone), true, "a dead connection: again soon");
        is(outbox.waiting().size(), 1, "what Firebase only could not take now stays, however old");
        firebase.dead = null;
        firebase.status = 200;
        firebase.refuses = "bad";
        // 24.12.2026: it was deleted here, unseen – the only copy of what the person wrote.
        long day = 24 * 60 * 60_000L, late = gone + day; // the refusal a moment before `gone` counts for a day
        int before = firebase.ids.size();
        is(outbox.round(firebase, late), false, "still refused after more than three days");
        is(outbox.waiting().size(), 1, "it stays: nobody has it but this phone");
        is(outbox.round(firebase, late + day - 1), false, "an app opened again the same day");
        is(firebase.ids.size(), before + 1, "is no new try: from now on one a day");
        is(outbox.round(firebase, late + day), false, "the next day");
        is(firebase.ids.size(), before + 2, "it is tried again");
        is(outbox.round(firebase, late - day), false, "a clock set back");
        is(firebase.ids.size(), before + 3, "holds up no try");

        firebase.answer = "{\"error\":{\"message\":\"Missing or insufficient permissions.\"}}";
        FeedbackOutbox.Sent sent = outbox.submit(1000000000003L, "bad", firebase);
        is(sent.error, "Firebase answered 400: Missing or insufficient permissions.", "a new one refused for good says why");
        is(sent.safe, false, "its text stays in the form");
        is(outbox.waiting().size(), 1, "and it is not kept beside it");
        firebase.refuses = null;
        outbox.round(firebase, late + 3 * day);
        is(outbox.waiting().size(), 0, "once Firebase takes the old one it goes");
    }

    /** A file where the folder belongs: nothing can be kept. */
    private static void noSpace(File folder) throws IOException {
        Files.write(folder.toPath(), new byte[0]);
        Firebase firebase = new Firebase();
        FeedbackOutbox outbox = new FeedbackOutbox(folder);
        is(outbox.submit(1000000000000L, "full", firebase).error, null, "a phone without space still sends");
        firebase.dead = new IOException("reset");
        FeedbackOutbox.Sent lost = outbox.submit(1000000000000L, "full", firebase);
        is(lost.error, "reset", "why it did not go");
        is(lost.safe, false, "then the text stays in the form");
    }

    private static Map<?, ?> fields(String body) { return (Map<?, ?>) Json.object(body).get("fields"); }
    private static String text(Map<?, ?> fields, String name) { return (String) ((Map<?, ?>) fields.get(name)).get("stringValue"); }

    private static void is(Object got, Object want, String what) {
        assertions++;
        if (!java.util.Objects.equals(got, want)) throw new AssertionError(what + ": " + got);
    }

    private static void remove(File file) {
        File[] inside = file.listFiles();
        if (inside != null) for (File one : inside) remove(one);
        file.delete();
    }
}
