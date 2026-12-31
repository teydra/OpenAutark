// Proof branch only, never for main. Owns: what Android and Chrome hand over when the invented bank's page (two-sites.mjs) is read
// without its "Sign in" button, and which step brings the button back. Writes to the log under AXPROOF; the pages are invented.
package com.teydralab.autark.android.phoneuse;

import android.accessibilityservice.AccessibilityService;
import android.accessibilityservice.AccessibilityServiceInfo;
import android.graphics.Rect;
import android.os.Build;
import android.os.Bundle;
import android.os.SystemClock;
import android.util.Log;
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
        boolean bank, user, password, button;
        int gone;
        int parts() { return (user ? 1 : 0) + (password ? 1 : 0) + (button ? 1 : 0); }
        boolean lacks() { return bank && parts() == 2; } // the page after the sign-in has none of them
        String sum() { return (lacks() ? "LACKS" + (user ? "" : " user") + (password ? "" : " password") + (button ? "" : " button") : "HAS all") + ", nodes=" + nodes.size() + " nullChildren=" + gone; }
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
        if (text.contains("User name")) seen.user = true;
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

    /** The elements of the page that take up room and hold nothing: where the missing piece belongs. */
    private static List<AccessibilityNodeInfo> empty(Seen seen) {
        List<AccessibilityNodeInfo> found = new ArrayList<>();
        for (AccessibilityNodeInfo node : seen.nodes) {
            Rect at = new Rect();
            node.getBoundsInScreen(at);
            if ("android.view.View".contentEquals(String.valueOf(node.getClassName())) && node.getChildCount() == 0 && (node.getText() == null || node.getText().length() == 0)
                && (node.getContentDescription() == null || node.getContentDescription().length() == 0) && !node.isClickable() && node.getViewIdResourceName() == null && at.height() > 4) found.add(node);
        }
        return found;
    }

    private static String nudge(UseService service, String nudge, Seen seen) {
        StringBuilder did = new StringBuilder();
        List<AccessibilityNodeInfo> holes = empty(seen);
        did.append("holes ").append(holes.size());
        AccessibilityServiceInfo info = service.getServiceInfo();
        switch (nudge) {
            case "textData": // asks Chrome for the place of single letters
                for (AccessibilityNodeInfo hole : holes) {
                    Bundle args = new Bundle();
                    args.putInt(AccessibilityNodeInfo.EXTRA_DATA_TEXT_CHARACTER_LOCATION_ARG_START_INDEX, 0);
                    args.putInt(AccessibilityNodeInfo.EXTRA_DATA_TEXT_CHARACTER_LOCATION_ARG_LENGTH, 1);
                    did.append(' ').append(hole.refreshWithExtraData(AccessibilityNodeInfo.EXTRA_DATA_TEXT_CHARACTER_LOCATION_KEY, args));
                }
                break;
            case "jump": // Chrome looks for the next control in its own tree, not in the elements it stored for readers, and names it by moving the reader's focus
                for (AccessibilityNodeInfo hole : holes) {
                    Bundle kind = new Bundle();
                    kind.putString(AccessibilityNodeInfo.ACTION_ARGUMENT_HTML_ELEMENT_STRING, "CONTROL");
                    did.append(' ').append(hole.performAction(AccessibilityNodeInfo.ACTION_NEXT_HTML_ELEMENT, kind));
                    SystemClock.sleep(400);
                    AccessibilityNodeInfo found = service.findFocus(AccessibilityNodeInfo.FOCUS_ACCESSIBILITY);
                    if (found == null) { did.append(" no focus"); continue; }
                    Rect in = new Rect(), at = new Rect();
                    hole.getBoundsInScreen(in);
                    found.getBoundsInScreen(at);
                    AccessibilityNodeInfo parent = found.getParent();
                    did.append(" found ").append(ScreenTree.shortClass(found.getClassName())).append(" key=").append(found.hashCode()).append(" password=").append(found.isPassword())
                        .append(" text=").append(found.isPassword() ? "-" : clip(String.valueOf(found.getText()))).append(" clickable=").append(found.isClickable())
                        .append(" at=").append(at.toShortString()).append(" insideHole=").append(in.contains(at));
                    for (int up = 0; parent != null && up < 3; up++, parent = parent.getParent())
                        did.append(" parent").append(up).append('=').append(parent.hashCode()).append(parent.equals(hole) ? "=hole" : "").append(" children=").append(parent.getChildCount());
                    did.append(" hole refreshed ").append(hole.refresh()).append(" children=").append(hole.getChildCount());
                    did.append(" focus away ").append(found.performAction(AccessibilityNodeInfo.ACTION_CLEAR_ACCESSIBILITY_FOCUS));
                }
                break;
            case "readerFocus":
                for (AccessibilityNodeInfo hole : holes) {
                    did.append(' ').append(hole.performAction(AccessibilityNodeInfo.ACTION_ACCESSIBILITY_FOCUS));
                    SystemClock.sleep(200);
                    did.append(' ').append(hole.performAction(AccessibilityNodeInfo.ACTION_CLEAR_ACCESSIBILITY_FOCUS));
                }
                break;
            case "showOnScreen":
                for (AccessibilityNodeInfo hole : holes)
                    did.append(' ').append(hole.performAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_SHOW_ON_SCREEN.getId()));
                break;
            case "scroll":
                for (AccessibilityNodeInfo node : seen.nodes)
                    if ("android.webkit.WebView".contentEquals(String.valueOf(node.getClassName()))) {
                        did.append(" down ").append(node.performAction(AccessibilityNodeInfo.ACTION_SCROLL_FORWARD));
                        SystemClock.sleep(300);
                        did.append(" up ").append(node.performAction(AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD));
                    }
                break;
            case "keyboard": // a field that is there: its keyboard makes the page smaller, so Chrome lays it out again
                for (AccessibilityNodeInfo node : seen.nodes)
                    if (node.isEditable() && node.getViewIdResourceName() == null) { did.append(' ').append(node.performAction(AccessibilityNodeInfo.ACTION_CLICK)); break; }
                SystemClock.sleep(1000);
                break;
            case "focus": // the last control of the page that is there
                AccessibilityNodeInfo control = null;
                for (AccessibilityNodeInfo node : seen.nodes)
                    if (node.isFocusable() && !node.isFocused() && node.getViewIdResourceName() == null && node.isClickable()) control = node;
                did.append(' ').append(control == null ? "none" : ScreenTree.shortClass(control.getClassName()) + " " + control.performAction(AccessibilityNodeInfo.ACTION_FOCUS));
                break;
            case "quiet": // Chrome puts its tree away when nobody reads for a while
                SystemClock.sleep(8000);
                break;
            case "flags":
                int flags = info.flags;
                info.flags = flags ^ AccessibilityServiceInfo.FLAG_INCLUDE_NOT_IMPORTANT_VIEWS;
                service.setServiceInfo(info);
                SystemClock.sleep(900);
                info.flags = flags;
                service.setServiceInfo(info);
                break;
            case "spoken": // Chrome builds a fuller tree for a reader that speaks
                int kinds = info.feedbackType;
                info.feedbackType = kinds | AccessibilityServiceInfo.FEEDBACK_SPOKEN;
                service.setServiceInfo(info);
                SystemClock.sleep(900);
                if (Build.VERSION.SDK_INT >= 33) service.clearCache();
                did.append(" while on: ").append(see(service.front()).sum());
                info.feedbackType = kinds;
                service.setServiceInfo(info);
                break;
            default:
                did.append(' ').append(service.performGlobalAction(AccessibilityService.GLOBAL_ACTION_RECENTS));
                SystemClock.sleep(1200);
                did.append(' ').append(service.performGlobalAction(AccessibilityService.GLOBAL_ACTION_BACK));
                SystemClock.sleep(600);
        }
        SystemClock.sleep(900);
        return did.toString();
    }

    /** After a reading. One line for each reading of the bank's page, everything else only when the button is missing. */
    static synchronized void look(UseService service, AccessibilityNodeInfo root, boolean fresh) {
        try {
            Seen first = see(root);
            if (!first.bank || first.parts() < 2) return;
            Log.i(TAG, "reading fresh=" + fresh + " " + first.sum());
            long now = SystemClock.uptimeMillis();
            if (!first.lacks()) { lackingSince = 0; return; }
            if (lackingSince == 0 || now - lackingSince > 30_000) lackingSince = now;
            if (now - lackingSince < STAYS || now - last < 15_000) return;
            nth++;
            say("FOUND on Android " + Build.VERSION.SDK_INT);
            for (String line : first.lines) say("as read | " + line);

            // One nudge at a time in a random order, until the missing piece is there again; every try stands in the log.
            List<String> order = new ArrayList<>(List.of("jump"));
            say("order " + order);
            for (String nudge : order) {
                Seen now2 = see(service.front());
                if (!now2.lacks()) { say("BACK by itself before " + nudge); break; }
                String did = nudge(service, nudge, now2);
                if (Build.VERSION.SDK_INT >= 33) service.clearCache();
                Seen after = see(service.front());
                say((after.lacks() ? "still away after " : after.bank && after.parts() == 3 ? "BACK after " : "another screen after ") + nudge + " (" + did + "): " + after.sum());
                if (!after.lacks()) break;
            }
            last = SystemClock.uptimeMillis();
        } catch (RuntimeException error) { Log.w(TAG, "the proof itself failed", error); }
    }
}
