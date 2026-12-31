// Owns: typing as a keyboard does, through the control add-on, for a field that refuses accessibility's own ways (ACTION_SET_TEXT,
// ACTION_IME_ENTER). From Android 13 on. Never: types into another app's field than the one asked for, or is the first way.
package com.teydralab.autark.android.phoneuse;

import android.accessibilityservice.AccessibilityServiceInfo;
import android.os.Build;
import android.os.SystemClock;
import android.text.TextUtils;
import android.view.KeyCharacterMap;
import android.view.KeyEvent;
import android.view.accessibility.AccessibilityNodeInfo;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.SurroundingText;
import com.teydralab.autark.hand.HandCode;

final class FieldKeys {
    /** As far as the end of a field is looked for; behind a longer text the words go in where the cursor is. */
    private static final int FAR = 20_000;

    private FieldKeys() { }

    /** Android gives the add-on the focused field only while this flag is set. */
    static void ready(Hands hands, AccessibilityServiceInfo info) {
        if (Build.VERSION.SDK_INT < 33 || info == null || (info.flags & AccessibilityServiceInfo.FLAG_INPUT_METHOD_EDITOR) != 0) return;
        info.flags |= AccessibilityServiceInfo.FLAG_INPUT_METHOD_EDITOR;
        hands.setServiceInfo(info);
    }

    /** Puts `text` behind what `field` holds; false: a keyboard would not write there. */
    static boolean write(UiNode field, String text) {
        if (Build.VERSION.SDK_INT < 33 || editor(field) == null) return false;
        SurroundingText there = around(FAR);
        if (there != null && there.getOffset() >= 0 && there.getText().length() < FAR) {
            int end = there.getOffset() + there.getText().length();
            HandDoor.yes(HandCode.SELECT, (in) -> { in.writeInt(end); in.writeInt(end); });
        }
        boolean sent = HandDoor.yes(HandCode.WRITE, (in) -> { TextUtils.writeToParcel(text, in, 0); in.writeInt(1); });
        around(1); // it answers after the words are in, so whoever reads the field next sees them
        return sent;
    }

    /** What Enter on a keyboard does there: the field's own action (Search, Send), else the key. */
    static boolean enter(UiNode field) {
        EditorInfo editor = editor(field);
        if (editor == null) return false;
        int action = editor.actionId != 0 ? editor.actionId : editor.imeOptions & EditorInfo.IME_MASK_ACTION;
        boolean own = (editor.imeOptions & EditorInfo.IME_FLAG_NO_ENTER_ACTION) == 0 && action != EditorInfo.IME_ACTION_NONE && action != EditorInfo.IME_ACTION_UNSPECIFIED;
        boolean sent = own ? HandDoor.yes(HandCode.EDITOR_ACTION, (in) -> in.writeInt(action)) : press(KeyEvent.ACTION_DOWN) && press(KeyEvent.ACTION_UP);
        around(1);
        return sent;
    }

    private static boolean press(int action) {
        long now = SystemClock.uptimeMillis();
        KeyEvent key = new KeyEvent(now, now, action, KeyEvent.KEYCODE_ENTER, 0, 0, KeyCharacterMap.VIRTUAL_KEYBOARD, 0, KeyEvent.FLAG_SOFT_KEYBOARD | KeyEvent.FLAG_KEEP_TOUCH_MODE);
        return HandDoor.yes(HandCode.PRESS, (in) -> key.writeToParcel(in, 0));
    }

    /** A keyboard has one field at a time, on whichever screen was touched last: with the same app open on two, that can be the person's.
     *  So its window and its words are compared too; two empty fields differ only in the window. */
    private static EditorInfo editor(UiNode field) {
        if (Build.VERSION.SDK_INT < 33) return null;
        EditorInfo editor = HandDoor.ask(HandCode.EDITOR, HandDoor.NOTHING, (out) -> out.readTypedObject(EditorInfo.CREATOR), null);
        if (editor == null || !UseService.str(field.getPackageName()).equals(editor.packageName)) return null;
        HandDoor.yes(HandCode.FRESH, HandDoor.NOTHING); // Android's kept copy may still name the field before
        UiNode focused = UiNode.ask(HandCode.FOCUS, (in) -> { in.writeInt(0); in.writeInt(AccessibilityNodeInfo.FOCUS_INPUT); in.writeInt(0); });
        if (focused == null || focused.getWindowId() != field.getWindowId() || !field.refresh()) return null;
        SurroundingText there = around(FAR);
        if (there == null) return editor; // the field does not say; the window is the right one
        CharSequence words = there.getText();
        return TypedText.holds(field.getText(), field.isShowingHintText() ? field.getText() : field.getHintText(), words, words.length() >= FAR, field.isPassword()) ? editor : null;
    }

    private static SurroundingText around(int far) {
        if (Build.VERSION.SDK_INT < 33) return null;
        return HandDoor.ask(HandCode.AROUND, (in) -> { in.writeInt(far); in.writeInt(far); in.writeInt(0); }, (out) -> out.readTypedObject(SurroundingText.CREATOR), null);
    }
}
