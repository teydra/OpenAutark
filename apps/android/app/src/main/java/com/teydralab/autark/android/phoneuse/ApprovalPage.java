// Android may take the person's screenshot. Autark itself must not photograph an approval page for an agent.
// onStart/onStop includes a paused page behind a window. An overlapping page or even a whole start/stop during
// one capture invalidates that picture. The activity callbacks are on the main thread; captures run off it.
package com.teydralab.autark.android.phoneuse;

import android.app.Activity;
import android.content.Intent;
import android.os.Build;
import android.os.Bundle;
import android.view.Display;

public abstract class ApprovalPage extends Activity {
    private static int visible;
    private static volatile Object clear = new Object();

    static Object captureTicket() throws ShotFail {
        Object ticket = clear;
        if (ticket == null) throw ShotFail.covered("Autark settings", "");
        return ticket;
    }

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        // Only Android's task thumbnail. The person's own screenshot still works.
        if (Build.VERSION.SDK_INT >= 33) setRecentsScreenshotEnabled(false);
    }

    /** A task may return from Home. Never give an earlier company's pending confirmation to a different one. */
    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        if (!java.util.Objects.equals(getIntent().getStringExtra("device"), intent.getStringExtra("device"))) {
            finish();
            startActivity(intent);
            return;
        }
        setIntent(intent);
    }

    @Override protected void onStart() {
        ScreenShare.privateWindow(this, true);
        clear = null;
        visible++;
        super.onStart();
        // These approvals belong on the phone, not on an agent's virtual display.
        if (getWindowManager().getDefaultDisplay().getDisplayId() != Display.DEFAULT_DISPLAY) finish();
    }

    @Override protected void onStop() {
        super.onStop();
        ScreenShare.privateWindow(this, false);
        if (--visible == 0) clear = new Object();
    }
}
