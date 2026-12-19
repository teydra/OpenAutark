// Owns: the way of a report written on this phone to Firebase. It is kept first – one file each, <time>-<uuid>.json, holding
// the ready request (FeedbackReport.body: already redacted, its screenshot in it); the file's name is the document's id, so a
// retry never makes a second report – then sent, and the file goes once Firebase has it. What stayed goes in later rounds,
// oldest first: one that Firebase refuses stays and the next still goes; a dead connection ends the round. A phone that can
// keep nothing (no space) still sends. One thread at a time (FeedbackSend's worker).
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

    private static final String NAME = "[0-9]{13}-[0-9a-f-]{36}\\.json";
    private final File folder;

    FeedbackOutbox(File folder) { this.folder = folder; }

    /** The report written at `at`: kept, then sent. */
    Sent submit(long at, String body, Sender sender) {
        String id = String.format(Locale.ROOT, "%013d", at) + "-" + UUID.randomUUID();
        boolean kept = keep(id, body);
        String error;
        try {
            Answer answer = sender.send(id, body);
            error = FeedbackReport.arrived(answer.status) ? null : FeedbackReport.refusal(answer.status, answer.body);
        } catch (IOException dead) {
            error = dead instanceof UnknownHostException ? "no internet connection" : dead instanceof SocketTimeoutException ? "the connection is too slow"
                    : dead.getMessage() == null ? dead.getClass().getSimpleName() : dead.getMessage();
        }
        if (error == null) file(id).delete(); // a file that stays answers 409 in the next round and goes then
        return new Sent(kept || error == null, error);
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

    /** Sends what waits. True when another round soon may bring more: the connection died, or Firebase is busy; a report it
     *  refuses for good waits for the app's next start or return. */
    boolean round(Sender sender) {
        boolean soon = false;
        for (String id : waiting()) {
            String body;
            try { body = new String(Files.readAllBytes(file(id).toPath()), StandardCharsets.UTF_8); } catch (IOException unreadable) { continue; }
            try {
                int status = sender.send(id, body).status;
                if (FeedbackReport.arrived(status)) file(id).delete();
                else if (status == 429 || status >= 500) soon = true;
            } catch (IOException dead) {
                return true;
            }
        }
        return soon;
    }

    private File file(String id) { return new File(folder, id + ".json"); }
}
