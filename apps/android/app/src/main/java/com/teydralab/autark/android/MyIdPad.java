// Owns: the numeric pad and its Scan, Paste link, Connect and Try again keys over the place the app's page left for them.
// - No editable text for anything else to fill in. Only the phone's glass produces a key; the last digit submits at once.
// - A different view, even at the same place, starts empty. The page hears what to submit, not how to make a press.
// Never: a system keyboard, a picture, or a request that does not go through PersonPage.
package com.teydralab.autark.android;

import android.content.ClipData;
import android.content.ClipboardManager;
import android.graphics.Rect;
import android.view.MotionEvent;
import android.view.View;
import android.webkit.WebView;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import com.teydralab.autark.android.pair.PairLook;
import com.teydralab.autark.android.person.OwnInput;
import com.teydralab.autark.android.relay.Json;
import java.util.function.Consumer;
import org.json.JSONObject;

final class MyIdPad {
    private final MyIdScreen screen;
    private final WebView web;
    private final Consumer<String> send;
    private final PairLook look;
    private LinearLayout pad;
    private TextView display, action, paste;
    private String id, mode, group, digits = "";
    /** Why a paste brought nothing, until the next key. */
    private String said;
    private int places;
    private boolean scan, instead, busy, waits;

    MyIdPad(MainActivity activity, MyIdScreen screen, WebView web, Consumer<String> send) {
        this.screen = screen;
        this.web = web;
        this.send = send;
        look = new PairLook(activity);
    }

    boolean asks() { return "enter".equals(mode) && pad != null && pad.isShown(); }

    void close() {
        if (pad != null && pad.getParent() instanceof FrameLayout parent) parent.removeView(pad);
        pad = null;
        display = action = paste = null;
        id = mode = group = said = null;
        digits = "";
    }

    void forget() { digits = ""; draw(); }

    /** CSS pixels, clipped to what stands in the menu even when the person scrolls. */
    void place(JSONObject word) {
        String key = word.optString("id"), what = word.optString("mode");
        if (what.isEmpty()) { if (key.equals(id)) close(); return; }
        if (!("enter".equals(what) || "connect".equals(what) || "again".equals(what)) || key.isEmpty() || key.length() > 64) return;
        if (!(web.getParent() instanceof FrameLayout host)) return;
        if (!key.equals(id)) {
            close();
            id = key;
            mode = what;
            group = word.optString("group", null);
            places = word.optInt("places") == 4 ? 4 : 2; // an older page names none
            scan = word.optBoolean("scan");
            instead = word.optBoolean("instead");
            build(word.optBoolean("newNumbers"), word.optBoolean("paste"));
            host.addView(pad);
        }
        busy = word.optBoolean("busy");
        waits = word.optBoolean("waits");
        draw();
        float scale = web.getWidth() / (float) Math.max(1, word.optDouble("viewport", 1));
        int left = Math.round((float) word.optDouble("x", 0) * scale), top = Math.round((float) word.optDouble("y", 0) * scale);
        int width = Math.round((float) word.optDouble("width", 0) * scale), height = Math.round((float) word.optDouble("height", 0) * scale);
        if (width <= 0 || height <= 0 || width > web.getWidth() || height > look.dp(600)) { pad.setVisibility(View.INVISIBLE); return; }
        FrameLayout.LayoutParams at = new FrameLayout.LayoutParams(width, height);
        at.leftMargin = left + web.getLeft();
        at.topMargin = top + web.getTop();
        at.gravity = android.view.Gravity.LEFT | android.view.Gravity.TOP;
        pad.setLayoutParams(at);
        int from = Math.max(0, Math.round((float) word.optDouble("from", 0) * scale));
        int to = Math.min(height, Math.round((float) word.optDouble("to", 0) * scale));
        pad.setClipBounds(new Rect(0, from, width, Math.max(from, to)));
        pad.setVisibility(from < to ? View.VISIBLE : View.INVISIBLE);
        if (from < to && pad.getContentDescription() == null) explain(pad);
    }

    /** A TalkBack double tap never reaches the key. Explain that before the first press, once per visible entry.
     *  Keep the explanation on the group too, so it can be read again or found after TalkBack is turned on. */
    private void explain(LinearLayout keys) {
        String help = "My ID keys need direct taps. TalkBack double taps don't work here. "
            + ("enter".equals(mode) ? "If this request also appears on your PC, enter the numbers there. " : "")
            + "If you can, turn off TalkBack briefly and tap with one finger, then turn it back on. Otherwise, go back.";
        keys.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_YES);
        keys.setContentDescription(help);
        if (screen.reader()) keys.post(() -> {
            if (pad == keys && keys.isShown() && screen.reader()) keys.announceForAccessibility(help);
        });
    }

    private void build(boolean newNumbers, boolean pastes) {
        pad = look.column(look.bg);
        pad.setPadding(0, 0, 0, 0);
        if (!"again".equals(mode)) {
            display = look.text("", "enter".equals(mode) ? 26 : 20, look.ink, true);
            pad.addView(display, PairLook.fill());
            for (String line : new String[] { "123", "456", "789", " 0⌫" }) {
                LinearLayout row = new LinearLayout(web.getContext());
                pad.addView(row, PairLook.fill());
                for (String label : line.split("")) {
                    if (label.isEmpty()) continue;
                    TextView key = button(label, false);
                    row.addView(key, space());
                }
            }
        }
        if (!"enter".equals(mode)) {
            LinearLayout row = new LinearLayout(web.getContext());
            pad.addView(row, PairLook.fill());
            if (scan && "again".equals(mode)) row.addView(button("Scan", false), space());
            if (pastes && "connect".equals(mode)) row.addView(paste = button("Paste link", false), space());
            String retry = newNumbers ? "New numbers" : "Try again";
            action = button("again".equals(mode) ? retry : "Connect", true);
            row.addView(action, space());
        }
    }

    private LinearLayout.LayoutParams space() {
        LinearLayout.LayoutParams space = new LinearLayout.LayoutParams(0, -1, 1);
        int gap = look.dp(2);
        space.setMargins(gap, gap, gap, gap);
        return space;
    }

    private TextView button(String label, boolean main) {
        TextView key = look.text(label, main ? 16 : 19, main ? 0xFFFFFFFF : look.ink, true);
        if (label.equals(" ")) return key;
        key.setBackground(look.round(main ? 0xFF2C665A : look.card, 10, 0));
        key.setOnTouchListener(new View.OnTouchListener() {
            private boolean down;
            @Override public boolean onTouch(View view, MotionEvent event) {
                screen.key(null, null, null, false);
                int type = event.getActionMasked();
                Rect clip = pad == null ? null : pad.getClipBounds();
                int y = view.getTop() + ((View) view.getParent()).getTop() + (int) event.getY();
                boolean here = !busy && MyIdScreen.glass(event) && view.isEnabled() && view.isShown() && clip != null && y >= clip.top && y < clip.bottom
                    && event.getX() >= 0 && event.getX() < view.getWidth() && event.getY() >= 0 && event.getY() < view.getHeight();
                down = here && (type == MotionEvent.ACTION_DOWN || down && type != MotionEvent.ACTION_CANCEL);
                if (down && type == MotionEvent.ACTION_UP) { down = false; press(key.getText().toString()); }
                key.setAlpha(down ? 0.6f : 1f);
                return true;
            }
        });
        return key;
    }

    private void draw() {
        if (display != null) {
            StringBuilder line = new StringBuilder();
            int size = "enter".equals(mode) ? places : 9;
            for (int i = 0; i < size; i++) {
                if (i > 0 && (size < 9 || i % 3 == 0)) line.append("  ");
                line.append(i < digits.length() ? digits.charAt(i) : '–');
            }
            display.setText(said != null ? said : line);
            display.setTextSize(said != null ? 15 : "enter".equals(mode) ? 26 : 20);
        }
        if ("connect".equals(mode)) {
            boolean camera = digits.isEmpty() && scan;
            action.setText(camera ? "Scan" : "Connect");
            PairLook.enable(action, camera || digits.length() == 9);
            if (paste != null) paste.setVisibility(digits.isEmpty() ? View.VISIBLE : View.GONE);
        }
        if ("again".equals(mode)) PairLook.enable(action, !waits); // Scan beside it stays usable
    }

    private void press(String label) {
        String call, link = null;
        said = null;
        if ("Scan".equals(label)) call = "scan";
        else if ("again".equals(mode)) call = "again";
        else if ("Connect".equals(label)) call = "connect";
        else if ("Paste link".equals(label)) {
            String text = OwnInput.pasted(copied());
            if (text == null) said = "Copy the link on your other device first.";
            else if (text.length() == 9) digits = text;
            else link = text;
            draw();
            if (link == null) return;
            call = "connect";
        }
        else {
            if ("⌫".equals(label)) digits = digits.substring(0, Math.max(0, digits.length() - 1));
            else if (digits.length() < 9) digits += label;
            draw();
            if (!"enter".equals(mode) || digits.length() != places) return;
            call = "enter";
        }
        String value = link != null ? link : "connect".equals(call) || "enter".equals(call) ? digits : null;
        screen.key(call, value, group, instead);
        send.accept(Json.write(Json.map("t", "myId.pressed", "id", id, "call", call, "value", value)));
        if ("enter".equals(call)) forget();
    }

    private CharSequence copied() {
        ClipboardManager board = web.getContext().getSystemService(ClipboardManager.class);
        ClipData held = board == null ? null : board.getPrimaryClip();
        return held == null || held.getItemCount() == 0 ? null : held.getItemAt(0).getText();
    }
}
