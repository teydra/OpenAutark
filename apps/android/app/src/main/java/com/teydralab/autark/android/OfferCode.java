// Owns: the code of a request that a tap on "Add to this phone" started (CompanyOffers), as a native dialog over the page: the
// person types it on a device of that company. It stays until the request ended or "Cancel" ends it, and an activity that opens
// meanwhile shows it again. Main thread. Never: gives the code to the page (it may be another company's), a log or the disk.
package com.teydralab.autark.android;

import android.app.Activity;
import android.app.AlertDialog;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.view.WindowManager;
import android.widget.LinearLayout;
import android.widget.TextView;
import com.teydralab.autark.android.pair.PairLook;
import com.teydralab.autark.android.relay.CodeWords;
import java.util.LinkedHashMap;
import java.util.Map;

final class OfferCode {
    private static final class Shown {
        final int slot;
        final String text, code;
        final Runnable cancel;
        /** Not before this moment (uptime): a device that lets the phone in by itself needs no code. */
        final long due;
        Shown(int slot, String text, String code, long due, Runnable cancel) { this.slot = slot; this.text = text; this.code = code; this.due = due; this.cancel = cancel; }
    }

    /** By the company's key, in the order they were asked for: the first one shows. */
    private static final Map<String, Shown> WAITING = new LinkedHashMap<>();
    private static final Handler MAIN = new Handler(Looper.getMainLooper());
    private static AlertDialog open;
    private static Activity on;
    private static String openKey;

    private OfferCode() {}

    /** Shows it on the screen that is open, else on the next one; after `quietMs` when the other device may need no code. */
    static void show(String key, int slot, String text, String code, long quietMs, Runnable cancel) {
        WAITING.put(key, new Shown(slot, text, code, SystemClock.uptimeMillis() + quietMs, cancel));
        if (key.equals(openKey)) close();
        if (quietMs > 0) MAIN.postDelayed(() -> again(MainActivity.front()), quietMs);
        else again(MainActivity.front());
    }

    /** The request ended, one way or the other. */
    static void ended(String key) {
        WAITING.remove(key);
        if (key.equals(openKey)) close();
        again(MainActivity.front());
    }

    static void again(Activity activity) {
        if (activity == null || activity.isFinishing() || activity.isDestroyed()) return;
        int slot = MainActivity.selectedUser();
        if (open != null && on == activity && WAITING.get(openKey).slot == slot) return;
        close(); // it stood on a screen that is gone
        String next = null;
        for (Map.Entry<String, Shown> row : WAITING.entrySet()) if (next == null && row.getValue().slot == slot && row.getValue().due <= SystemClock.uptimeMillis()) next = row.getKey();
        if (next == null) return;
        String key = next;
        Shown shown = WAITING.get(key);
        PairLook look = new PairLook(activity);
        LinearLayout column = look.column(look.bg);
        column.addView(look.text(shown.text, 18, look.ink, true), look.spaced(16, 0));
        TextView digits = look.text(CodeWords.spaced(shown.code), 44, look.ink, true);
        digits.setVisibility(shown.code.isEmpty() ? android.view.View.GONE : android.view.View.VISIBLE); // only the Accept there is left
        digits.setMaxLines(1);
        digits.setAutoSizeTextTypeUniformWithConfiguration(20, 44, 1, android.util.TypedValue.COMPLEX_UNIT_SP);
        column.addView(digits, look.spaced(16, 64));
        column.addView(look.quiet("Cancel", look.link, () -> {
            WAITING.remove(key);
            close();
            shown.cancel.run();
            again(MainActivity.front());
        }), look.spaced(16, 0));
        AlertDialog dialog = new AlertDialog.Builder(activity).setView(column).setCancelable(false).create();
        open = dialog;
        on = activity;
        openKey = key;
        try {
            dialog.show();
            if (dialog.getWindow() != null) dialog.getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        } catch (RuntimeException going) { open = null; on = null; openKey = null; } // the next activity shows it
    }

    /** `activity` goes and its dialog with it; the request goes on. */
    static void gone(Activity activity) { if (on == activity) close(); }

    private static void close() {
        AlertDialog dialog = open;
        open = null;
        on = null;
        openKey = null;
        if (dialog != null) { try { dialog.dismiss(); } catch (RuntimeException gone) { /* already gone */ } }
    }
}
