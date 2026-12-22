package com.autark.probe;

import android.app.Activity;
import android.app.ActivityOptions;
import android.content.Intent;
import android.os.Bundle;

/** An app that insists on the phone's own screen: wherever it is started, it goes on in a window on display 0. */
public final class Stray extends Activity {
    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        Intent next = new Intent(this, Main.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        startActivity(next, ActivityOptions.makeBasic().setLaunchDisplayId(0).toBundle());
        finish();
    }
}
