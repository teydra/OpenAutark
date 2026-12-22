package com.autark.lockprobe;

import android.app.Activity;
import android.os.Bundle;

/** Autark's WakeActivity: turns the display on over the lock screen and leaves. */
public class Wake extends Activity {
    @Override protected void onCreate(Bundle b) { super.onCreate(b); setShowWhenLocked(true); setTurnScreenOn(true); }
    @Override protected void onResume() { super.onResume(); getWindow().getDecorView().postDelayed(this::finish, 800); }
}