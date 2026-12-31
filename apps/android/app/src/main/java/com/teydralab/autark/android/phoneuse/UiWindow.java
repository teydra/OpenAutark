// Owns: one window on the screen as the add-on sent it, under the names Android's AccessibilityWindowInfo has.
// Never: keeps its tree: getRoot reads it anew.
package com.teydralab.autark.android.phoneuse;

import android.annotation.TargetApi;
import android.graphics.Rect;
import android.graphics.Region;
import android.os.Parcel;
import android.view.accessibility.AccessibilityWindowInfo;
import com.teydralab.autark.hand.HandCode;
import java.util.ArrayList;
import java.util.List;

final class UiWindow {
    private final AccessibilityWindowInfo info;
    private final int over;

    private UiWindow(AccessibilityWindowInfo info, int over) { this.info = info; this.over = over; }

    static List<UiWindow> on(int display) {
        return HandDoor.ask(HandCode.WINDOWS, (in) -> in.writeInt(display), UiWindow::read, List.of());
    }

    private static List<UiWindow> read(Parcel out) {
        List<UiWindow> windows = new ArrayList<>();
        for (int left = out.readInt(); left > 0; left--) windows.add(new UiWindow(AccessibilityWindowInfo.CREATOR.createFromParcel(out), out.readInt()));
        return windows;
    }

    UiNode getRoot() { return root(HandCode.PAGE); }

    /** page 0: the root alone, for whoever wants its app or its place and no more. */
    UiNode root(int page) {
        return UiNode.ask(HandCode.ROOT, (in) -> { in.writeInt(1); info.writeToParcel(in, 0); in.writeInt(page); });
    }

    int getId() { return info.getId(); }
    /** It stands over another window of its app: a popup, a menu. */
    boolean belongs() { return over != -1; }
    int getType() { return info.getType(); }
    int getLayer() { return info.getLayer(); }
    CharSequence getTitle() { return info.getTitle(); }
    boolean isActive() { return info.isActive(); }
    boolean isFocused() { return info.isFocused(); }
    void getBoundsInScreen(Rect into) { info.getBoundsInScreen(into); }
    @TargetApi(33) void getRegionInScreen(Region into) { info.getRegionInScreen(into); }
    @TargetApi(33) int getDisplayId() { return info.getDisplayId(); }
}
