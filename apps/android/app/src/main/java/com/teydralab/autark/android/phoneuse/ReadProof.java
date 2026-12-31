// Proof branch only, never for main. Owns: what Android and Chrome hand over when the invented bank's page (two-sites.mjs) is read
// without its "Sign in" button, and which step brings the button back. Writes to the log under AXPROOF; the pages are invented.
package com.teydralab.autark.android.phoneuse;

import android.accessibilityservice.AccessibilityServiceInfo;
import android.graphics.Rect;
import android.os.Build;
import android.os.SystemClock;
import android.util.Log;
import android.view.accessibility.AccessibilityEvent;
import android.view.accessibility.AccessibilityNodeInfo;
import java.util.ArrayList;
import java.util.List;

final class ReadProof {
    private static final String TAG = "AXPROOF";
    private static final long STAYS = 2500; // a page that is still being built lacks its button for a moment too
    private static long last = -60_000, lackingSince;
    private static int nth;

    private ReadProof() {}

    private static final class Seen {
        final List<String> lines = new ArrayList<>();
        final List<AccessibilityNodeInfo> nodes = new ArrayList<>();
        boolean bank, password, button;
        int gone;
        boolean lacks() { return bank && password && !button; }
        String sum() { return (button ? "HAS" : "LACKS") + " button, nodes=" + nodes.size() + " nullChildren=" + gone; }
    }

    private static Seen see(AccessibilityNodeInfo root) {
        Seen seen = new Seen();
        if (root != null) walk(root, 0, seen);
        return seen;
    }

    private static void walk(AccessibilityNodeInfo node, int depth, Seen seen) {
        if (depth > 40 || seen.nodes.size() > 400) return;
        String text = String.valueOf(node.getText()), desc = String.valueOf(node.getContentDescription());
        if (text.contains("Probe bank")) seen.bank = true;
        if (node.isPassword()) seen.password = true;
        if (text.contains("Sign in") || desc.contains("Sign in")) seen.button = true;
        Rect at = new Rect();
        node.getBoundsInScreen(at);
        int count = node.getChildCount();
        StringBuilder line = new StringBuilder();
        for (int i = 0; i < depth; i++) line.append(' ');
        // hashCode is made of the window's, the view's and the element's own number: two readings can be compared by it
        line.append(ScreenTree.shortClass(node.getClassName())).append(" key=").append(node.hashCode()).append(" visible=").append(node.isVisibleToUser())
            .append(" at=").append(at.toShortString()).append(" children=").append(count);
        if (!node.isPassword()) line.append(" text=").append(clip(text));
        line.append(" desc=").append(clip(desc));
        int row = seen.lines.size();
        seen.lines.add("");
        seen.nodes.add(node);
        StringBuilder missing = new StringBuilder();
        for (int i = 0; i < count; i++) {
            AccessibilityNodeInfo child = node.getChild(i);
            if (child == null) { seen.gone++; missing.append(' ').append(i); }
            else walk(child, depth + 1, seen);
        }
        if (missing.length() > 0) line.append(" NULL:").append(missing);
        seen.lines.set(row, line.toString());
    }

    private static String clip(String text) { return text.length() > 40 ? text.substring(0, 40) : text; }

    private static void say(String line) { Log.i(TAG, nth + " " + line); }

    private static Seen dump(String step, AccessibilityNodeInfo root, boolean whole) {
        Seen seen = see(root);
        say(step + ": " + (root == null ? "no root" : seen.sum()));
        if (whole) for (String line : seen.lines) say(step + " | " + line);
        return seen;
    }

    /** After a reading. One line for each reading of the bank's page, everything else only when the button is missing. */
    static synchronized void look(UseService service, AccessibilityNodeInfo root, boolean fresh) {
        try {
            Seen first = see(root);
            if (!first.bank || !first.password) return;
            Log.i(TAG, "reading fresh=" + fresh + " " + first.sum());
            long now = SystemClock.uptimeMillis();
            if (!first.lacks()) { lackingSince = 0; return; }
            if (lackingSince == 0 || now - lackingSince > 30_000) lackingSince = now;
            if (now - lackingSince < STAYS || now - last < 15_000) return;
            nth++;
            say("FOUND on Android " + Build.VERSION.SDK_INT);
            for (String line : first.lines) say("as read | " + line);

            dump("same root again", service.front(), false);
            if (Build.VERSION.SDK_INT >= 33) say("clearCache " + service.clearCache());
            Seen cleared = dump("after clearCache", service.front(), true);

            // refresh() goes past Android's copy to Chrome for this one element
            for (AccessibilityNodeInfo node : cleared.nodes) {
                int before = node.getChildCount();
                boolean there = node.refresh();
                if (!there || node.getChildCount() != before)
                    say("refresh key=" + node.hashCode() + " there=" + there + " children " + before + " -> " + node.getChildCount());
            }
            dump("after refresh of each", service.front(), false);

            SystemClock.sleep(1500);
            if (Build.VERSION.SDK_INT >= 33) service.clearCache();
            dump("after 1.5 s and clearCache", service.front(), false);

            AccessibilityServiceInfo info = service.getServiceInfo();
            int types = info.eventTypes;
            info.eventTypes = types | AccessibilityEvent.TYPE_WINDOW_CONTENT_CHANGED;
            service.setServiceInfo(info);
            SystemClock.sleep(800);
            if (Build.VERSION.SDK_INT >= 33) service.clearCache();
            dump("after asking for content changes", service.front(), true);
            info.eventTypes = types;
            service.setServiceInfo(info);
            SystemClock.sleep(300);
            if (Build.VERSION.SDK_INT >= 33) service.clearCache();
            dump("with the old events again", service.front(), false);
            last = SystemClock.uptimeMillis();
        } catch (RuntimeException error) { Log.w(TAG, "the proof itself failed", error); }
    }
}
