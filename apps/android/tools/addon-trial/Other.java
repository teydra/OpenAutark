package com.autark.trial;

import android.app.Activity;
import android.media.MediaRecorder;
import android.os.Bundle;
import android.util.Log;
import android.widget.TextView;

public final class Other extends Activity {
    private final Mike mike = new Mike();

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        TextView text = new TextView(this); text.setPadding(40, 200, 40, 40); text.setTextSize(24); text.setText("Another app records");
        setContentView(text);
    }

    @Override protected void onResume() { super.onResume(); Log.i("TRIAL", "other " + mike.start(MediaRecorder.AudioSource.MIC)); }
    @Override protected void onDestroy() { mike.stop(); super.onDestroy(); }
}
