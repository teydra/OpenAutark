// Native owner approval, separate from the accessibility remote-control permission: one switch for files that agents copy, one for synced folders.
package com.teydralab.autark.android.phoneuse;

import android.Manifest;
import android.content.Intent;
import android.graphics.Typeface;
import android.net.Uri;
import android.os.*;
import android.provider.Settings;
import android.widget.*;

public final class FilesDisclosure extends ApprovalPage {
    private String device;
    /** What did not work last, and at which of the two approvals. */
    private String troubled = "", said = "";

    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        device = getIntent().getStringExtra("device");
        if (!SharedFiles.available(this) || !current()) { finish(); return; }
        SharedFiles.cancel(this);
    }

    private boolean current() {
        UseLink link = UseLink.linked();
        return device != null && link != null && device.equals(link.deviceId());
    }

    @Override protected void onResume() {
        super.onResume();
        if (!current()) { finish(); return; }
        says("", ""); // back from Android's settings, an earlier word no longer holds
    }

    private void render() {
        LinearLayout form = new LinearLayout(this);
        form.setOrientation(LinearLayout.VERTICAL);
        int px = px(24);
        form.setPadding(px, px * 2, px, px * 2);
        TextView title = new TextView(this);
        title.setTextSize(24); title.setText("Shared files"); form.addView(title);
        gate(form, SharedFiles.FILES, "Agents may copy files", "AI agents on this company's PCs can see, copy and add files in shared storage, like photos, downloads and documents. They can't delete or replace files, or read what other apps keep to themselves, like WhatsApp chats.");
        gate(form, SharedFiles.FOLDERS, "Synced folders", "This company's PCs keep the folders chosen for this phone the same here as on your other devices. In those folders they add, replace and delete files. What they replace or delete stays in the hidden folder .autark-sync for 30 days. If a file changed on two devices, you are asked which one to keep.");
        String recent = SharedFiles.activity(this, device);
        if (!recent.isEmpty()) {
            TextView heading = new TextView(this);
            heading.setTextSize(18); heading.setText("Recent requests"); heading.setPadding(0, px, 0, px(4)); form.addView(heading);
            form.addView(small(recent));
        }
        ScrollView scroll = new ScrollView(this); scroll.addView(form); setContentView(scroll);
    }

    /** One approval: its switch, which counts at once, what it covers, and right below it what still stands in its way. */
    private void gate(LinearLayout form, String what, String name, String text) {
        boolean on = SharedFiles.approved(this, what, device);
        Switch toggle = new Switch(this);
        toggle.setText(name); toggle.setTextSize(18); toggle.setPadding(0, px(24), 0, px(4)); toggle.setChecked(on);
        toggle.setFilterTouchesWhenObscured(true);
        // The change, not the click: when its thumb is pulled, Android's switch changes without a click.
        toggle.setOnCheckedChangeListener((view, now) -> {
            if (now) { approve(what); return; }
            says(what, SharedFiles.set(this, what, device, false) ? "" : "Could not turn this off. Turn off All files access for Autark in Android's settings.");
        });
        form.addView(toggle);
        form.addView(small(text));
        boolean blocked = on && !SharedFiles.permission(this);
        String trouble = what.equals(troubled) && !said.isEmpty() ? said : blocked ? "Not working yet: Android has to allow it too." : "";
        if (!trouble.isEmpty()) {
            TextView line = new TextView(this);
            line.setText(trouble); line.setTypeface(null, Typeface.BOLD); line.setPadding(0, px(12), 0, 0); form.addView(line);
        }
        if (blocked) {
            Button allow = new Button(this); allow.setText("Allow it in Android");
            allow.setFilterTouchesWhenObscured(true); allow.setOnClickListener(v -> approve(what)); form.addView(allow);
        }
    }

    private int px(int dp) { return (int) (dp * getResources().getDisplayMetrics().density); }

    private TextView small(String text) {
        TextView view = new TextView(this);
        view.setText(text); view.setAlpha(0.75f);
        return view;
    }

    /** The page as it stands now, with that word at the approval it is about; "" when all went well. */
    private void says(String what, String word) { troubled = what; said = word; render(); }

    private void approve(String what) {
        if (!current()) return;
        if (!SharedFiles.set(this, what, device, true)) { says(what, "Could not turn this on. Please try again."); return; }
        if (SharedFiles.permission(this)) { says(what, ""); return; }
        if (Build.VERSION.SDK_INT >= 30) {
            try { startActivity(new Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION, Uri.fromParts("package", getPackageName(), null))); }
            catch (android.content.ActivityNotFoundException missing) {
                try { startActivity(new Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION)); }
                catch (android.content.ActivityNotFoundException absent) { says(what, "Open Android's settings, find All files access and allow Autark."); }
            }
        } else requestPermissions(new String[]{Manifest.permission.READ_EXTERNAL_STORAGE, Manifest.permission.WRITE_EXTERNAL_STORAGE}, 1);
    }

    @Override public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(code, permissions, results);
        if (current()) render();
    }
}
