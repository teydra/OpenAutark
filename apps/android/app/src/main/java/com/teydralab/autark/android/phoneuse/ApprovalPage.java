// Android may take the person's screenshot. Autark itself must not photograph an approval page for an agent.
// onStart/onStop includes a paused page behind a window. An overlapping page or even a whole start/stop during
// one capture invalidates that picture. The activity callbacks are on the main thread; captures run off it.
package com.teydralab.autark.android.phoneuse;

import android.app.Activity;
import android.view.Display;

public abstract class ApprovalPage extends Activity {
    private static int visible;
    private static volatile Object clear = new Object();

    static Object captureTicket() throws ShotFail {
        Object ticket = clear;
        if (ticket == null) throw ShotFail.covered("Autark settings", "");
        return ticket;
    }

    @Override protected void onStart() {
        clear = null;
        visible++;
        super.onStart();
        // These approvals belong on the phone, not on an agent's virtual display.
        if (getWindowManager().getDefaultDisplay().getDisplayId() != Display.DEFAULT_DISPLAY) finish();
    }

    @Override protected void onStop() {
        super.onStop();
        if (--visible == 0) clear = new Object();
    }
}
