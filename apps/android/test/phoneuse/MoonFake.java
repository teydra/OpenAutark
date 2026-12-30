// A pretend thing on a pretend screen for MoonScreenTest and MoonStepTest: what the app says of a node, and what it says when it is
// asked once more right before the touch (`later`, `gone`).
package com.teydralab.autark.android.phoneuse;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

final class MoonFake implements MoonScreen.Node {
    final String cls;
    String text, desc, hint, id;
    int[] bounds;
    int itself;
    boolean clickable, scrollable, focused, edit, password, showsHint, lines, down, up, enabled = true, visible = true, gone;
    Boolean checked;
    /** What it shows once the app is asked again: Android's stored answer was older. */
    String later;
    final List<MoonFake> children = new ArrayList<>();

    MoonFake(String cls, String text, int left, int top, int right, int bottom, MoonFake... kids) {
        this.cls = "android.widget." + cls;
        this.text = text;
        bounds = new int[] {left, top, right, bottom};
        children.addAll(Arrays.asList(kids));
    }

    static MoonFake button(String text, int left, int top, int right, int bottom) {
        MoonFake out = new MoonFake("Button", text, left, top, right, bottom);
        out.clickable = true;
        return out;
    }

    static MoonFake field(String hint, String text, int left, int top, int right, int bottom) {
        MoonFake out = new MoonFake("EditText", text, left, top, right, bottom);
        out.clickable = out.edit = true;
        out.hint = hint;
        return out;
    }

    static MoonFake list(int left, int top, int right, int bottom, MoonFake... kids) {
        MoonFake out = new MoonFake("ListView", null, left, top, right, bottom, kids);
        out.scrollable = out.down = true;
        return out;
    }

    @Override public CharSequence text() { return text; }
    @Override public CharSequence desc() { return desc; }
    @Override public CharSequence hint() { return hint; }
    @Override public String id() { return id; }
    @Override public CharSequence cls() { return cls; }
    @Override public CharSequence pkg() { return "com.mail"; }
    @Override public int[] bounds() { return bounds; }
    @Override public boolean visible() { return visible; }
    @Override public boolean clickable() { return clickable; }
    @Override public boolean scrollable() { return scrollable; }
    @Override public boolean checkable() { return checked != null; }
    @Override public boolean checked() { return Boolean.TRUE.equals(checked); }
    @Override public boolean enabled() { return enabled; }
    @Override public boolean focused() { return focused; }
    @Override public boolean selected() { return false; }
    @Override public boolean password() { return password; }
    @Override public boolean editable() { return edit; }
    @Override public boolean showsHint() { return showsHint; }
    @Override public boolean heading() { return false; }
    @Override public boolean lines() { return lines; }
    @Override public boolean goesOn() { return down; }
    @Override public boolean goesBack() { return up; }
    @Override public int itself() { return itself; }
    @Override public boolean refresh() {
        if (later != null) text = later;
        return !gone;
    }
    @Override public int childCount() { return children.size(); }
    @Override public ScreenTree.Node child(int index) { return children.get(index); }
}
