// Owns: one element on the screen as the add-on sent it, with what stands below it, under the names Android's AccessibilityNodeInfo has.
// Reading asks nobody; only a part that did not fit the page, refresh and an action go through the door. Never: keeps a tree
// longer than its caller does.
package com.teydralab.autark.android.phoneuse;

import android.annotation.TargetApi;
import android.graphics.Rect;
import android.os.Bundle;
import android.os.Parcel;
import android.view.accessibility.AccessibilityNodeInfo;
import com.teydralab.autark.hand.HandCode;
import java.util.ArrayList;
import java.util.List;

final class UiNode {
    private static final int NONE = 0, HERE = 1;

    /** Android's own snapshot, for its fields and for questions about it. */
    private AccessibilityNodeInfo info;
    private UiNode parent;
    private UiNode[] children;
    /** By place: true where the page was full and the child is still to be asked for. */
    private boolean[] missing;

    private UiNode(AccessibilityNodeInfo info) { this.info = info; }

    /** A tree as Door writes it; null where there is none. */
    static UiNode read(Parcel out) { return out.readInt() == HERE ? here(out) : null; }

    private static UiNode here(Parcel out) {
        UiNode node = new UiNode(AccessibilityNodeInfo.CREATOR.createFromParcel(out));
        int count = out.readInt();
        node.children = new UiNode[count];
        node.missing = new boolean[count];
        for (int at = 0; at < count; at++) {
            int kind = out.readInt();
            if (kind == HERE) { node.children[at] = here(out); node.children[at].parent = node; }
            else node.missing[at] = kind != NONE;
        }
        return node;
    }

    static UiNode ask(int code, HandDoor.Write write) { return HandDoor.ask(code, write, UiNode::read, null); }

    /** A copy goes: older Androids empty a node as they write it. */
    @SuppressWarnings("deprecation") void write(Parcel in) { AccessibilityNodeInfo.obtain(info).writeToParcel(in, 0); }

    int getChildCount() { return children.length; }

    UiNode getChild(int at) {
        if (at < 0 || at >= children.length) return null;
        if (missing[at]) {
            missing[at] = false;
            children[at] = ask(HandCode.CHILD, (in) -> { write(in); in.writeInt(at); in.writeInt(HandCode.PAGE); });
            if (children[at] != null) children[at].parent = this;
        }
        return children[at];
    }

    UiNode getParent() {
        if (parent == null) parent = ask(HandCode.PARENT, (in) -> { write(in); in.writeInt(0); });
        return parent;
    }

    UiNode findFocus(int kind) {
        return ask(HandCode.FOCUS, (in) -> { in.writeInt(1); write(in); in.writeInt(kind); in.writeInt(0); });
    }

    /** False: it is gone from the screen. */
    boolean refresh() {
        UiNode now = ask(HandCode.REFRESH, (in) -> { write(in); in.writeInt(0); });
        if (now == null) return false;
        info = now.info;
        children = now.children;
        missing = now.missing;
        return true;
    }

    boolean performAction(int action) { return performAction(action, null); }

    boolean performAction(int action, Bundle with) {
        return HandDoor.yes(HandCode.ACT, (in) -> { write(in); in.writeInt(action); in.writeBundle(with); });
    }

    List<UiNode> findAccessibilityNodeInfosByViewId(String id) { return find(true, id); }
    List<UiNode> findAccessibilityNodeInfosByText(String text) { return find(false, text); }

    private List<UiNode> find(boolean byId, String what) {
        return HandDoor.ask(HandCode.FIND, (in) -> { write(in); in.writeInt(byId ? 1 : 0); in.writeString(what); in.writeInt(0); }, (out) -> {
            List<UiNode> found = new ArrayList<>();
            for (int left = out.readInt(); left > 0; left--) {
                UiNode one = read(out);
                if (one != null) found.add(one);
            }
            return found;
        }, List.of());
    }

    @Override public boolean equals(Object other) { return other instanceof UiNode && info.equals(((UiNode) other).info); }
    @Override public int hashCode() { return info.hashCode(); }

    AccessibilityNodeInfo info() { return info; }
    CharSequence getText() { return info.getText(); }
    CharSequence getContentDescription() { return info.getContentDescription(); }
    CharSequence getHintText() { return info.getHintText(); }
    CharSequence getPackageName() { return info.getPackageName(); }
    CharSequence getClassName() { return info.getClassName(); }
    String getViewIdResourceName() { return info.getViewIdResourceName(); }
    int getWindowId() { return info.getWindowId(); }
    int getInputType() { return info.getInputType(); }
    int getTextSelectionStart() { return info.getTextSelectionStart(); }
    int getTextSelectionEnd() { return info.getTextSelectionEnd(); }
    List<AccessibilityNodeInfo.AccessibilityAction> getActionList() { return info.getActionList(); }
    AccessibilityNodeInfo.RangeInfo getRangeInfo() { return info.getRangeInfo(); }
    AccessibilityNodeInfo.CollectionInfo getCollectionInfo() { return info.getCollectionInfo(); }
    Bundle getExtras() { return info.getExtras(); }
    void getBoundsInScreen(Rect into) { info.getBoundsInScreen(into); }
    boolean isVisibleToUser() { return info.isVisibleToUser(); }
    boolean isClickable() { return info.isClickable(); }
    boolean isLongClickable() { return info.isLongClickable(); }
    boolean isScrollable() { return info.isScrollable(); }
    boolean isEditable() { return info.isEditable(); }
    boolean isEnabled() { return info.isEnabled(); }
    boolean isFocusable() { return info.isFocusable(); }
    boolean isFocused() { return info.isFocused(); }
    boolean isSelected() { return info.isSelected(); }
    boolean isCheckable() { return info.isCheckable(); }
    @SuppressWarnings("deprecation") boolean isChecked() { return info.isChecked(); }
    boolean isPassword() { return info.isPassword(); }
    boolean isMultiLine() { return info.isMultiLine(); }
    boolean isShowingHintText() { return info.isShowingHintText(); }
    @TargetApi(28) boolean isHeading() { return info.isHeading(); }
}
