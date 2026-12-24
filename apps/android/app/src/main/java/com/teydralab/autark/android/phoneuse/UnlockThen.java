// Owns: opening something from the bubble while the phone is locked (owner 29.11.2026: a tap in the bubble on the lock
// screen that opens an app did nothing visible – Android started it behind the lock screen). Unlocked: the target opens at
// once. Locked: this activity – invisible, one pixel, untouchable, in a task of its own that leaves no trace in Recents –
// shows over the lock screen, asks Android to unlock (KeyguardManager.requestDismissKeyguard: the phone's own PIN,
// pattern, fingerprint or face) and opens the target once the phone is unlocked; cancelled, nothing opens. The one way
// out of the bubble into an app: the Autark app (TodoButton.openApp) today, a gallery or a document picker later.
// Never: unlocks anything itself, opens the target while the phone is still locked, or stays on the screen (GIVE_UP_MS).
package com.teydralab.autark.android.phoneuse;

import android.app.Activity;
import android.app.KeyguardManager;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.drawable.ColorDrawable;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.view.Gravity;
import android.view.Window;
import android.view.WindowManager;

public final class UnlockThen extends Activity {
    private static final String TARGET = "target";
    private static final String ASK = "ask", UNTIL = "until";
    /** No answer from the lock screen this long (it never showed): the activity goes, nothing opens. */
    static final long GIVE_UP_MS = 120_000;

    private final Handler main = new Handler(Looper.getMainLooper());
    private final Runnable giveUp = this::finish;
    private Intent target;
    private boolean asked, only; // only: there is nothing to open

    /** Opens `target` (an activity of any app) from a service; on the lock screen the person unlocks first. False: Android refused. */
    static boolean open(Context context, Intent target) {
        target.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        KeyguardManager keyguard = (KeyguardManager) context.getSystemService(Context.KEYGUARD_SERVICE);
        Intent start = keyguard != null && keyguard.isKeyguardLocked()
                ? new Intent(context, UnlockThen.class).putExtra(TARGET, target)
                        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_NO_ANIMATION | Intent.FLAG_ACTIVITY_EXCLUDE_FROM_RECENTS)
                : target;
        try { context.startActivity(start); return true; } catch (RuntimeException refused) { return false; }
    }

    /** Only asks for the unlock; who asked goes on by itself (TodoButton.whenOpen). Also with the screen off: it asks once that is on, and
     *  GIVE_UP_MS later no more – by the clock that goes on while the phone sleeps. False: Android refused. */
    static boolean ask(Context context) {
        try {
            context.startActivity(new Intent(context, UnlockThen.class).putExtra(ASK, true).putExtra(UNTIL, SystemClock.elapsedRealtime() + GIVE_UP_MS)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_NO_ANIMATION | Intent.FLAG_ACTIVITY_EXCLUDE_FROM_RECENTS));
            return true;
        } catch (RuntimeException refused) { return false; }
    }

    @SuppressWarnings("deprecation") // getParcelableExtra(String) below Android 13
    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        overridePendingTransition(0, 0);
        target = Build.VERSION.SDK_INT >= 33 ? getIntent().getParcelableExtra(TARGET, Intent.class) : getIntent().getParcelableExtra(TARGET);
        only = state == null && getIntent().getBooleanExtra(ASK, false);
        if (target == null && !only) { finish(); return; } // recreated by Android without a tap asking: nothing to open
        Window window = getWindow();
        window.setBackgroundDrawable(new ColorDrawable(Color.TRANSPARENT));
        window.clearFlags(WindowManager.LayoutParams.FLAG_DIM_BEHIND);
        window.addFlags(WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE | WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE);
        if (Build.VERSION.SDK_INT >= 27) setShowWhenLocked(true); // the unlock is asked from over the lock screen
        else window.addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED);
        WindowManager.LayoutParams at = window.getAttributes();
        at.width = 1;
        at.height = 1;
        at.gravity = Gravity.TOP | Gravity.START;
        window.setAttributes(at);
        main.postDelayed(giveUp, GIVE_UP_MS);
    }

    /** Asked once the activity is on the screen (Android answers an unlock request only from a visible activity). */
    @Override protected void onResume() {
        super.onResume();
        if (asked || target == null && !only || isFinishing()) return;
        if (only && SystemClock.elapsedRealtime() > getIntent().getLongExtra(UNTIL, 0)) { finish(); return; }
        asked = true;
        KeyguardManager keyguard = getSystemService(KeyguardManager.class);
        if (keyguard == null || !keyguard.isKeyguardLocked()) { go(); return; } // unlocked meanwhile
        keyguard.requestDismissKeyguard(this, new KeyguardManager.KeyguardDismissCallback() {
            @Override public void onDismissSucceeded() { go(); }
            @Override public void onDismissCancelled() { finish(); }
            @Override public void onDismissError() { finish(); }
        });
    }

    private void go() {
        if (target != null) try { startActivity(target); } catch (RuntimeException gone) { /* the app went meanwhile */ }
        finish();
    }

    @Override public void finish() {
        main.removeCallbacks(giveUp);
        super.finish();
        overridePendingTransition(0, 0);
    }
}
