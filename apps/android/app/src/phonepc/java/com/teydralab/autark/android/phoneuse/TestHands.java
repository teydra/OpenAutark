// Owns: what the emulator tests ask of the add-on through the app's own classes (TestPhoneReceiver, build type phonepc only): where the
// characters of a text stand, and typing as a keyboard into the field on the phone's own screen. Never: part of an app for people.
package com.teydralab.autark.android.phoneuse;

import android.graphics.RectF;
import android.os.Bundle;
import android.os.Parcelable;
import android.view.accessibility.AccessibilityNodeInfo;
import com.teydralab.autark.hand.HandCode;

public final class TestHands {
    private TestHands() { }

    /** "<characters> <places given> <left edge of the first> <of the last>" for the field with the input focus. */
    public static String letters() {
        UiNode field = UiNode.ask(HandCode.FOCUS, (in) -> { in.writeInt(0); in.writeInt(AccessibilityNodeInfo.FOCUS_INPUT); in.writeInt(0); });
        if (field == null || field.getText() == null) return "failed: no field with words";
        int count = field.getText().length();
        String key = AccessibilityNodeInfo.EXTRA_DATA_TEXT_CHARACTER_LOCATION_KEY;
        Bundle which = new Bundle();
        which.putInt(AccessibilityNodeInfo.EXTRA_DATA_TEXT_CHARACTER_LOCATION_ARG_START_INDEX, 0);
        which.putInt(AccessibilityNodeInfo.EXTRA_DATA_TEXT_CHARACTER_LOCATION_ARG_LENGTH, count);
        UiNode told = UiNode.ask(HandCode.EXTRA, (in) -> { field.write(in); in.writeString(key); in.writeBundle(which); in.writeInt(0); });
        if (told == null) return "failed: no answer";
        Parcelable[] places = told.getExtras().getParcelableArray(key);
        if (places == null || places.length == 0 || !(places[0] instanceof RectF) || !(places[places.length - 1] instanceof RectF)) return "failed: no places";
        return count + " " + places.length + " " + Math.round(((RectF) places[0]).left) + " " + Math.round(((RectF) places[places.length - 1]).left);
    }

    /** Words for the field of `app` on the phone's own screen, wherever the input focus is: "written" or "refused". */
    public static String keyboard(String app, String text) {
        for (UiWindow window : UiWindow.on(0)) {
            UiNode root = window.getRoot();
            if (root == null || !app.equals(UseService.str(root.getPackageName()))) continue;
            UiNode field = editable(root);
            if (field != null) return FieldKeys.write(field, text) ? "written" : "refused";
        }
        return "failed: no field of " + app;
    }

    private static UiNode editable(UiNode node) {
        if (node == null || node.isEditable()) return node;
        for (int at = 0; at < node.getChildCount(); at++) {
            UiNode found = editable(node.getChild(at));
            if (found != null) return found;
        }
        return null;
    }
}
