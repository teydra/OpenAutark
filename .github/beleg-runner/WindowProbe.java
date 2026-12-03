package org.teydra.runnerprobe;

import android.accessibilityservice.AccessibilityServiceInfo;
import android.app.Instrumentation;
import android.app.UiAutomation;
import android.graphics.Rect;
import android.os.Bundle;
import android.os.SystemClock;
import android.util.Base64;
import android.view.accessibility.AccessibilityNodeInfo;
import android.view.accessibility.AccessibilityWindowInfo;
import java.nio.charset.StandardCharsets;

// A read-only probe of a disposable emulator's Autark overlay. No permissions, no network, no input.
public final class WindowProbe extends Instrumentation {
    @Override public void onCreate(Bundle args) { super.onCreate(args); start(); }

    @Override public void onStart() {
        Bundle result = new Bundle();
        try {
            UiAutomation ui = getUiAutomation(UiAutomation.FLAG_DONT_SUPPRESS_ACCESSIBILITY_SERVICES);
            AccessibilityServiceInfo info = ui.getServiceInfo();
            info.flags |= AccessibilityServiceInfo.FLAG_RETRIEVE_INTERACTIVE_WINDOWS
                | AccessibilityServiceInfo.FLAG_INCLUDE_NOT_IMPORTANT_VIEWS;
            ui.setServiceInfo(info);
            SystemClock.sleep(350);
            StringBuilder rows = new StringBuilder("<nodes>");
            for (AccessibilityWindowInfo window : ui.getWindows()) {
                final boolean keyboard = window.getType() == AccessibilityWindowInfo.TYPE_INPUT_METHOD;
                if (!keyboard && window.getType() != AccessibilityWindowInfo.TYPE_ACCESSIBILITY_OVERLAY) continue;
                dump(window.getRoot(), rows, 0, keyboard);
            }
            rows.append("</nodes>");
            result.putString("overlay", Base64.encodeToString(rows.toString().getBytes(StandardCharsets.UTF_8), Base64.NO_WRAP));
            finish(-1, result);
        } catch (RuntimeException error) {
            result.putString("probeError", error.getClass().getSimpleName());
            finish(0, result);
        }
    }

    private static void dump(AccessibilityNodeInfo node, StringBuilder rows, int depth, boolean keyboard) {
        if (node == null || depth > 64 || rows.length() > 200000) return;
        if (node.isVisibleToUser() && (keyboard || "com.teydralab.autark.android".contentEquals(node.getPackageName() == null ? "" : node.getPackageName()))) {
            Rect r = new Rect();
            node.getBoundsInScreen(r);
            rows.append(keyboard ? "<node scope=\"keyboard\" text=\"" : "<node text=\"").append(escape(node.getText()))
              .append("\" content-desc=\"").append(escape(node.getContentDescription()))
              .append("\" hint=\"").append(escape(node.getHintText()))
              .append("\" class=\"").append(escape(node.getClassName()))
              .append("\" bounds=\"[").append(r.left).append(',').append(r.top).append("][")
              .append(r.right).append(',').append(r.bottom).append("]\"/>");
        }
        for (int i = 0; i < node.getChildCount(); i++) dump(node.getChild(i), rows, depth + 1, keyboard);
    }

    private static String escape(CharSequence s) {
        return s == null ? "" : s.toString().replace("&", "&amp;").replace("\"", "&quot;").replace("<", "&lt;").replace(">", "&gt;");
    }
}
