// Owns: one question an agent's code has for the person: what is asked, how it comes to the screen (at once when the phone is in
// use, else as a notification to tap; as one too once Android took its window away without an answer) and that answer. One stands
// at a time; CodeAsk is its window.
// Never: an answer of its own, or a limit of time (CodeRun's clock closes it).
package com.teydralab.autark.android.code;

import android.app.KeyguardManager;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.IntentSender;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.os.SystemClock;
import com.teydralab.autark.android.PhoneUseAsk;

final class CodeQuestion {
    enum Kind { PERMISSIONS, CONFIRM, WINDOW }

    private static final int NOTICE = 4115;
    /** Android starts a window from the background only for some apps and says nothing when it does not. */
    private static final long SHOWS_MS = 2_500;
    private static volatile CodeQuestion standing;

    final Kind kind;
    final String[] permissions;
    final IntentSender confirm;
    /** Who asks, in the words the person reads. */
    final String by;
    private String[] answer;
    private CodeAsk window;
    private boolean closed, told;

    CodeQuestion(Kind kind, String[] permissions, IntentSender confirm, String by) {
        this.kind = kind;
        this.permissions = permissions;
        this.confirm = confirm;
        this.by = by;
    }

    static CodeQuestion standing() { return standing; }

    /** Brings the question to the person and waits: the answer, or null and in one sentence why there is none. */
    String[] put(Context app) {
        standing = this;
        try {
            Intent intent = new Intent(app, CodeAsk.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_NO_ANIMATION | Intent.FLAG_ACTIVITY_EXCLUDE_FROM_RECENTS);
            boolean inUse = inUse(app);
            if (inUse) try { app.startActivity(intent); } catch (RuntimeException refused) { inUse = false; }
            synchronized (this) {
                for (long now, end = SystemClock.elapsedRealtime() + SHOWS_MS; inUse && answer == null && window == null && (now = SystemClock.elapsedRealtime()) < end; ) wait(end - now);
                while (answer == null) {
                    if (window == null && !told) {
                        told = true;
                        PhoneUseAsk.post(app, NOTICE, PhoneUseAsk.builder(app).setContentTitle(by + " needs you").setContentText(words())
                            .setContentIntent(PendingIntent.getActivity(app, NOTICE, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE)).build());
                    }
                    wait();
                }
                return answer;
            }
        } catch (InterruptedException ended) {
            Thread.currentThread().interrupt();
            return new String[]{null, "The run has ended."};
        } finally {
            unposted(app);
            if (kind != Kind.WINDOW) close();
        }
    }

    private String words() {
        switch (kind) {
            case WINDOW: return "Tap, so that Android gives it the location.";
            case CONFIRM: return "Tap to see what it wants to change.";
            default: return "Tap to see what it asks for.";
        }
    }

    private static boolean inUse(Context app) {
        PowerManager power = app.getSystemService(PowerManager.class);
        KeyguardManager lock = app.getSystemService(KeyguardManager.class);
        return power != null && power.isInteractive() && lock != null && !lock.isKeyguardLocked();
    }

    private static void unposted(Context app) {
        NotificationManager notices = app.getSystemService(NotificationManager.class);
        try { if (notices != null) notices.cancel(NOTICE); } catch (RuntimeException nothing) { /* none stood */ }
    }

    /** The window is there; false when it is not needed any more or another one has the question. */
    synchronized boolean shown(CodeAsk by) {
        if (closed || window != null) return false;
        window = by;
        notifyAll();
        return true;
    }

    /** Its window went and nobody had answered: the question waits as a notification, and nothing comes over the screen by itself again. */
    synchronized void lost(CodeAsk by) {
        if (closed || window != by) return;
        window = null;
        told = false;
        notifyAll();
    }

    synchronized void answer(String said, String wrong) {
        if (answer != null) return;
        answer = new String[]{said, wrong};
        notifyAll();
    }

    /** The question is over, answered or not: its window goes, with what Android shows on top of it. */
    void close() {
        CodeAsk open;
        synchronized (this) {
            closed = true;
            open = window;
        }
        answer(null, "The run has ended.");
        if (standing == this) standing = null;
        if (open != null) new Handler(Looper.getMainLooper()).post(open::finishAndRemoveTask);
    }
}
