// Owns: the way of a report written on this phone to Firebase. It is kept first – one file each, <time>-<uuid>.json, holding
// the ready request (FeedbackReport.body: already redacted, its screenshot in it); the file's name is the document's id, so a
// retry never makes a second report – then sent, and the file goes once Firebase has it. What stayed goes in later rounds,
// oldest first; a dead connection ends the round. What Firebase refuses for good (a 4xx that is no "busy") is not kept when it
// is new – its text stays in the form, with the reason. One that waited stays (24.12.2026: it is the only copy; until then it
// was deleted, unseen) and is tried once a day from REFUSED_KEPT_MS after it was written; the next one still goes. A phone that
// can keep nothing (no space) still sends. One thread at a time (FeedbackSend's worker).
// Never: Android classes, the network itself (Sender), the form's draft, or a company's data.
package com.teydralab.autark.android.feedback;

import java.io.File;
import java.io.IOException;
import java.net.SocketTimeoutException;
import java.net.UnknownHostException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.UUID;

final class FeedbackOutbox {
    /** One request to Firebase. */
    interface Sender { Answer send(String id, String body) throws IOException; }

    static final class Answer {
        final int status;
        final String body;
        Answer(int status, String body) { this.status = status; this.body = body; }
    }

    /** What became of a new report: `safe` – Firebase has it, or this phone keeps it; `error` – why Firebase has not got it, or null. */
    static final class Sent {
        final boolean safe;
        final String error;
        Sent(boolean safe, String error) { this.safe = safe; this.error = error; }
    }

    private static final long DAY_MS = 24 * 60 * 60_000L;
    /** How long a report that waited is tried in every round although Firebase refuses it; after that once a day. */
    static final long REFUSED_KEPT_MS = 3 * DAY_MS;
    private static final String NAME = "[0-9]{13}-[0-9a-f-]{36}\\.json";
    private final File folder;

    FeedbackOutbox(File folder) { this.folder = folder; }

    /** The report written at `at`: kept, then sent. */
    Sent submit(long at, String body, Sender sender) {
        String id = String.format(Locale.ROOT, "%013d", at) + "-" + UUID.randomUUID();
        boolean kept = keep(id, body);
        boolean refused = false;
        String error;
        try {
            Answer answer = sender.send(id, body);
            refused = refused(answer.status);
            error = FeedbackReport.arrived(answer.status) ? null : FeedbackReport.refusal(answer.status, answer.body);
        } catch (IOException dead) {
            error = dead instanceof UnknownHostException ? "no internet connection" : dead instanceof SocketTimeoutException ? "the connection is too slow"
                    : dead.getMessage() == null ? dead.getClass().getSimpleName() : dead.getMessage();
        }
        if (error == null || refused) file(id).delete(); // a file that stays answers 409 in the next round and goes then
        return new Sent(error == null || (kept && !refused), error);
    }

    private boolean keep(String id, String body) {
        File temp = new File(folder, "put.tmp");
        try {
            if (!folder.isDirectory() && !folder.mkdirs()) return false;
            Files.write(temp.toPath(), body.getBytes(StandardCharsets.UTF_8));
            Files.move(temp.toPath(), file(id).toPath(), StandardCopyOption.ATOMIC_MOVE);
            return true;
        } catch (IOException full) {
            temp.delete();
            return false;
        }
    }

    /** The ids that wait, oldest first. */
    List<String> waiting() {
        List<String> ids = new ArrayList<>();
        String[] names = folder.list();
        if (names != null) for (String name : names) if (name.matches(NAME)) ids.add(name.substring(0, name.length() - 5));
        ids.sort(null);
        return ids;
    }

    /** Firebase will not take this report as it is; 408 and 429 only say "not now". */
    private static boolean refused(int status) { return status >= 400 && status < 500 && status != 408 && status != 429 && !FeedbackReport.arrived(status); }

    /** Sends what waits at `now`. True when another round soon may bring more: the connection died, or Firebase is busy; a report
     *  it refuses waits for the app's next start or return, once it is REFUSED_KEPT_MS old for the next day. */
    boolean round(Sender sender, long now) {
        boolean soon = false;
        for (String id : waiting()) {
            boolean old = now - Long.parseLong(id.substring(0, 13)) >= REFUSED_KEPT_MS;
            long rested = now - file(id).lastModified(); // since its last refusal; negative after the clock was set back
            if (old && rested >= 0 && rested < DAY_MS) continue;
            String body;
            try { body = new String(Files.readAllBytes(file(id).toPath()), StandardCharsets.UTF_8); } catch (IOException unreadable) { continue; }
            try {
                int status = sender.send(id, body).status;
                if (FeedbackReport.arrived(status)) file(id).delete();
                else if (!refused(status)) soon = true;
                else file(id).setLastModified(now);
            } catch (IOException dead) {
                return true;
            }
        }
        return soon;
    }

    private File file(String id) { return new File(folder, id + ".json"); }
}
