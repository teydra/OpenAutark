package com.teydralab.autark.android.phonepc;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Typeface;
import android.os.Build;
import android.os.Bundle;
import android.util.Log;
import android.view.WindowInsets;
import android.widget.ArrayAdapter;
import android.widget.Button;
import android.widget.ListView;
import android.widget.TextView;
import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;

/**
 * The licences of the programs the app carries for the phone's PC: the notice first, from it the full texts. In the app and
 * offline, because the programs are in the APK whether the switch is on or not. One row per line: the longest text has 630 KB,
 * and a list draws only what is on the screen.
 * Owns: showing assets/phonepc/licenses. Never: their content (apps/android/native/proot makes it; RHINO.txt,
 * for the code field, lies in src/site/assets).
 */
public final class LicencesActivity extends Activity {
    private static final String FOLDER = "phonepc/licenses", FIRST = "NOTICE.txt", FILE = "file";

    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        String asked = getIntent().getStringExtra(FILE);
        List<String> files = new ArrayList<>();
        try { for (String name : getAssets().list(FOLDER)) if (!name.equals(FIRST)) files.add(name); }
        catch (IOException e) { Log.w("PhonePc", "no licences in this build", e); }
        String file = asked != null && files.contains(asked) ? asked : FIRST;
        setTitle(file.equals(FIRST) ? "Licences" : file);

        ListView list = new ListView(this);
        list.setDivider(null);
        int edge = Math.round(16 * getResources().getDisplayMetrics().density);
        list.setPadding(edge, edge, edge, edge);
        list.setClipToPadding(false);
        if (Build.VERSION.SDK_INT >= 30) { // from Android 15 the page lies under the bars
            list.setOnApplyWindowInsetsListener((view, insets) -> {
                android.graphics.Insets bars = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
                view.setPadding(edge + bars.left, edge + bars.top, edge + bars.right, edge + bars.bottom);
                return insets;
            });
        }
        if (file.equals(FIRST)) {
            for (String name : files) {
                Button open = new Button(this, null, android.R.attr.borderlessButtonStyle);
                open.setText(name);
                open.setAllCaps(false);
                open.setOnClickListener((view) -> startActivity(new Intent(this, LicencesActivity.class).putExtra(FILE, name)));
                list.addFooterView(open);
            }
        }
        list.setAdapter(new ArrayAdapter<String>(this, android.R.layout.simple_list_item_1, lines(file)) {
            @Override public boolean isEnabled(int position) { return false; }
            @Override public android.view.View getView(int position, android.view.View old, android.view.ViewGroup parent) {
                TextView line = old instanceof TextView ? (TextView) old : new TextView(LicencesActivity.this);
                line.setTypeface(Typeface.MONOSPACE);
                line.setTextSize(11);
                line.setText(getItem(position));
                return line;
            }
        });
        setContentView(list);
    }

    private List<String> lines(String file) {
        List<String> all = new ArrayList<>();
        try (BufferedReader in = new BufferedReader(new InputStreamReader(getAssets().open(FOLDER + "/" + file), StandardCharsets.UTF_8))) {
            for (String line = in.readLine(); line != null; line = in.readLine()) all.add(line);
        } catch (IOException e) { all.add("This build carries no " + file + "."); }
        return all;
    }
}
