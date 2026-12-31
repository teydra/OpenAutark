// Owns: Android's accessibility service for Autark. It passes every event on and does what the app asks through Door.
// Never: decides anything, or keeps what it reads.
package com.teydralab.autark.hand;

import android.accessibilityservice.AccessibilityService;
import android.content.Intent;
import android.view.accessibility.AccessibilityEvent;

public final class Hand extends AccessibilityService {
    static volatile Hand now;

    @Override protected void onServiceConnected() { now = this; Line.changed(this); }

    @Override public void onAccessibilityEvent(AccessibilityEvent event) {
        if (event != null) Line.tell(HandCode.EVENT, (out) -> event.writeToParcel(out, 0));
    }

    @Override public void onInterrupt() { Line.tell(HandCode.INTERRUPT, null); }

    @Override public boolean onUnbind(Intent intent) { gone(); return super.onUnbind(intent); }

    @Override public void onDestroy() { gone(); super.onDestroy(); }

    private void gone() {
        if (now != this) return;
        now = null;
        Frames.clear();
        Line.changed(this);
    }
}
