// Owns: the Android side of feedback sent without the page: the outbox under the app's files (FeedbackOutbox), the form's draft
// (prefs 'feedback'), one worker thread and the one POST to the maker's Firebase – its address from the file the usage count
// ships (UsageCount.address: the project and its public web key, no secret). MainActivity calls resumed() when the app comes to
// the front and paused() when it leaves: what waits goes at once and, while the connection is bad, every minute in front; in
// the background nothing runs. The POST: HTTPS, no redirects, 30 s timeouts, no cookie, the content type as the only header of ours.
// Never: goes through a PC or needs a company, logs a text, or sends what the person did not send.
package com.teydralab.autark.android.feedback;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Handler;
import android.os.Looper;
import com.teydralab.autark.android.usage.UsageCount;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.Executor;
import java.util.concurrent.Executors;
import java.util.function.Consumer;

public final class FeedbackSend {
    private static final long RETRY_MS = 60_000;
    private static final int TIMEOUT_MS = 30_000;
    private static final String DRAFT = "draft";
    private static final Handler MAIN = new Handler(Looper.getMainLooper());
    private static final Executor WORKER = Executors.newSingleThreadExecutor(task -> { Thread thread = new Thread(task, "feedback"); thread.setDaemon(true); return thread; });
    private static boolean front;
    private static Runnable again;

    private FeedbackSend() {}

    /** Keeps and sends one report; `done` hears on the main thread what became of it. */
    static void submit(Context context, String text, String image, String version, String device, Consumer<FeedbackOutbox.Sent> done) {
        Context app = context.getApplicationContext();
        long at = System.currentTimeMillis();
        WORKER.execute(() -> {
            FeedbackOutbox.Sent sent = outbox(app).submit(at, FeedbackReport.body(text, at, image, version, device), sender(app));
            MAIN.post(() -> { done.accept(sent); later(app, sent.error != null); });
        });
    }

    /** The app came to the front: what an earlier run left goes now. Main thread. */
    public static void resumed(Context context) {
        front = true;
        flush(context.getApplicationContext());
    }

    /** The app left the front. Main thread. */
    public static void paused() {
        front = false;
        later(null, false);
    }

    private static void flush(Context app) {
        WORKER.execute(() -> {
            boolean soon = outbox(app).round(sender(app), System.currentTimeMillis());
            MAIN.post(() -> later(app, soon));
        });
    }

    private static void later(Context app, boolean soon) {
        if (again != null) MAIN.removeCallbacks(again);
        again = front && soon ? () -> flush(app) : null;
        if (again != null) MAIN.postDelayed(again, RETRY_MS);
    }

    static String draft(Context context) { return prefs(context).getString(DRAFT, ""); }

    static void keepDraft(Context context, String text) { prefs(context).edit().putString(DRAFT, text).apply(); }

    private static SharedPreferences prefs(Context context) { return context.getApplicationContext().getSharedPreferences("feedback", Context.MODE_PRIVATE); }

    private static FeedbackOutbox outbox(Context app) { return new FeedbackOutbox(new File(app.getFilesDir(), "feedback-outbox")); }

    private static FeedbackOutbox.Sender sender(Context app) {
        return (id, body) -> {
            String[] to = UsageCount.address(app);
            if (to[0] == null) throw new IOException("this build has no address for feedback");
            return post(FeedbackReport.url(to[0], to[1], id), body);
        };
    }

    private static FeedbackOutbox.Answer post(String address, String body) throws IOException {
        HttpURLConnection connection = (HttpURLConnection) new URL(address).openConnection();
        try {
            byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
            connection.setRequestMethod("POST");
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(TIMEOUT_MS);
            connection.setReadTimeout(TIMEOUT_MS);
            connection.setUseCaches(false);
            connection.setDoOutput(true);
            connection.setFixedLengthStreamingMode(bytes.length);
            connection.setRequestProperty("Content-Type", "application/json");
            try (OutputStream out = connection.getOutputStream()) { out.write(bytes); }
            int status = connection.getResponseCode();
            return new FeedbackOutbox.Answer(status, FeedbackReport.arrived(status) ? "" : reason(connection));
        } finally {
            connection.disconnect();
        }
    }

    /** The start of a refusal's JSON (Firebase's are a few hundred bytes). */
    private static String reason(HttpURLConnection connection) {
        try (InputStream in = connection.getErrorStream()) {
            if (in == null) return "";
            ByteArrayOutputStream bytes = new ByteArrayOutputStream();
            byte[] chunk = new byte[1024];
            for (int n; (n = in.read(chunk)) > 0 && bytes.size() < 8192; ) bytes.write(chunk, 0, n);
            return bytes.toString("UTF-8");
        } catch (IOException unreadable) {
            return "";
        }
    }
}
