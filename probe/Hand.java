package com.autark.probe;

import android.accessibilityservice.AccessibilityServiceInfo;
import android.app.Instrumentation;
import android.app.UiAutomation;
import android.graphics.Rect;
import android.net.LocalServerSocket;
import android.net.LocalSocket;
import android.os.Bundle;
import android.view.accessibility.AccessibilityNodeInfo;
import android.view.accessibility.AccessibilityWindowInfo;
import org.json.JSONArray;
import org.json.JSONObject;

/** Answers every connection with the windows and their views as JSON, without switching other accessibility services off (uiautomator would). */
public final class Hand extends Instrumentation {
    @Override public void onCreate(Bundle arguments) { super.onCreate(arguments); start(); }

    @Override public void onStart() {
        UiAutomation ui = getUiAutomation(UiAutomation.FLAG_DONT_SUPPRESS_ACCESSIBILITY_SERVICES);
        AccessibilityServiceInfo info = ui.getServiceInfo();
        info.flags |= AccessibilityServiceInfo.FLAG_RETRIEVE_INTERACTIVE_WINDOWS | AccessibilityServiceInfo.FLAG_REPORT_VIEW_IDS | AccessibilityServiceInfo.FLAG_INCLUDE_NOT_IMPORTANT_VIEWS;
        ui.setServiceInfo(info);
        try {
            LocalServerSocket door = new LocalServerSocket("autarkhand");
            while (true) {
                try (LocalSocket caller = door.accept()) {
                    ui.setServiceInfo(info); // empties the cache: a view that came a moment ago is seen
                    JSONArray all = new JSONArray();
                    for (AccessibilityWindowInfo window : ui.getWindows()) {
                        Rect at = new Rect();
                        window.getBoundsInScreen(at);
                        AccessibilityNodeInfo root = window.getRoot();
                        JSONArray nodes = new JSONArray();
                        if (root != null) walk(root, nodes);
                        all.put(new JSONObject().put("type", window.getType()).put("layer", window.getLayer()).put("title", String.valueOf(window.getTitle()))
                                .put("focused", window.isFocused()).put("pkg", root == null ? "" : String.valueOf(root.getPackageName()))
                                .put("at", at(at)).put("nodes", nodes));
                    }
                    caller.getOutputStream().write(all.toString().getBytes("UTF-8"));
                } catch (Exception broken) { android.util.Log.w("PROBE", "hand", broken); }
            }
        } catch (Exception end) { android.util.Log.e("PROBE", "hand ended", end); }
    }

    private static JSONArray at(Rect r) { return new JSONArray().put(r.left).put(r.top).put(r.right).put(r.bottom); }

    private static void walk(AccessibilityNodeInfo node, JSONArray out) throws Exception {
        if (node == null || !node.isVisibleToUser() || out.length() > 700) return;
        Rect r = new Rect();
        node.getBoundsInScreen(r);
        String id = node.getViewIdResourceName();
        out.put(new JSONObject().put("id", id == null ? "" : id.substring(id.indexOf('/') + 1)).put("text", node.getText() == null ? "" : node.getText().toString())
                .put("desc", node.getContentDescription() == null ? "" : node.getContentDescription().toString())
                .put("cls", String.valueOf(node.getClassName()).replaceAll(".*\\.", "")).put("tap", node.isClickable()).put("at", at(r)));
        for (int i = 0; i < node.getChildCount(); i++) walk(node.getChild(i), out);
    }
}
