package com.autark.probe;

import android.app.Activity;
import android.content.Intent;
import android.os.Bundle;

/** As Chrome does with a link: an ordinary first activity that hands over to the app's one main window. */
public final class Door extends Activity {
    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        startActivity(new Intent(this, Main.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        finish();
    }
}