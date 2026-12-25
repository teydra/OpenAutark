package com.autark.probe;

import android.app.Activity;
import android.app.PictureInPictureParams;
import android.content.Intent;
import android.graphics.Color;
import android.os.Bundle;
import android.util.Log;
import android.view.Gravity;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;

/** The app under the bubble: rows with a button on the left and nothing on the right, so a tap can hit either. */
public final class Main extends Activity {
    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        boolean one = getPackageName().endsWith("one");
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(20, 140, 20, 60);
        box.setBackgroundColor(one ? 0xffcfe8ff : 0xffffd9a8);
        TextView title = new TextView(this);
        title.setTextSize(22);
        title.setTextColor(Color.BLACK);
        title.setText(one ? "App one" : "App two");
        box.addView(title);
        for (int i = 1; i <= 9; i++) {
            Button button = new Button(this);
            String name = "Row " + i;
            int[] count = {0};
            button.setText(name + ": 0");
            button.setAllCaps(false);
            button.setOnClickListener((v) -> { button.setText(name + ": " + ++count[0]); Log.i("PROBE", (one ? "one " : "two ") + name + " clicked " + count[0]); });
            LinearLayout row = new LinearLayout(this);
            row.setGravity(Gravity.CENTER_VERTICAL);
            row.addView(button, new LinearLayout.LayoutParams(0, -2, 1));
            row.addView(new android.view.View(this), new LinearLayout.LayoutParams(0, 10, 2));
            box.addView(row, new LinearLayout.LayoutParams(-1, 0, 1));
        }
        setContentView(box);
        act(getIntent());
    }

    @Override protected void onNewIntent(Intent intent) { super.onNewIntent(intent); act(intent); }

    private void act(Intent intent) {
        String what = intent.getStringExtra("do");
        if ("beside".equals(what)) getWindow().getDecorView().postDelayed(() -> startActivity(getPackageManager().getLaunchIntentForPackage("com.autark.probe.two")
                .setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_LAUNCH_ADJACENT)), 1500);
        if ("small".equals(what)) getWindow().getDecorView().postDelayed(() -> enterPictureInPictureMode(new PictureInPictureParams.Builder().build()), 1500);
    }
}
