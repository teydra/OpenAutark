// Owns: where the to-do button sits (TodoButton) as plain numbers in screen pixels – a drag beyond the touch slop moves
// it, a drop over the app's header icon is its way home, a drop with the finger at a side edge turns it into the slim tab on that side, the dot and the panel stay whole on
// the screen, the dot rests only where the open panel's mark can lie over it (rest), so the mark never moves when the panel opens or
// closes (openSide, openTop: Stanislaus, 28.12.2026), the panel keeps above the keyboard while the person types, and a screenshot's
// size (longest side at most SHOT_MAX). Pure, so a host test pins it. Never: Android classes.
package com.teydralab.autark.android.phoneuse;

final class TodoPlace {
    /** A screenshot's longest side at most (JPEG ~85, as the page's own feedback shot). */
    static final int SHOT_MAX = 1600;
    /** The keyboard may take the screen below this share of its height. */
    static final float ABOVE_KEYBOARD = 0.42f;

    private TodoPlace() {}

    /** A finger that moved more than `slop` from where it came down drags; less is a tap. */
    static boolean dragged(float dx, float dy, float slop) { return dx * dx + dy * dy > slop * slop; }

    /** The nearest even number of px, so that a middle is a whole px: the dot and the mark in the panel then share theirs exactly. */
    static int even(float px) { return 2 * Math.round(px / 2); }

    /** The value moved into 0 … room − size (0 when it does not fit at all). */
    static int clamp(int value, int size, int room) { return Math.max(0, Math.min(value, room - size)); }

    /** task_244tjyzf: the open panel's top at `y`, but not above `floor` (the AI's bubble ends there; 0: none) while it fits
     *  below it; whole on the screen first. */
    static int below(int y, int size, int floor, int room) { return clamp(Math.max(y, floor), size, room); }

    /** The panel's y after a part above its head changed its height from `before` to `after`: the head stays where it was
     *  while the panel fits there, else below `floor` and whole on the screen (so a part taller than the room above stops
     *  at the top, and closing it again ends lower than it began). */
    static int grown(int y, int before, int after, int floor, int room) { return below(Math.max(0, y - (after - before)), after, floor, room); }

    /** Returned by clearOf when the dot has no room below the bubble: it hides while the bubble stands. */
    static final int HIDDEN = -1;

    /**
     * Where the resting dot (`size` square, at `y`) lies while the AI's bubble stack occupies `top` … `bottom`: where it is
     * when it does not touch the stack, else just below it – and HIDDEN when it would no longer fit on the screen there. The
     * dot never sits under a bubble (S9 check 09.12.2026: it peeked out behind the AI's question). `bottom` 0 (or less) = no bubble.
     */
    static int clearOf(int y, int size, int top, int bottom, int room) {
        if (bottom <= 0 || y + size <= top || y >= bottom) return y;
        return bottom + size <= room ? bottom : HIDDEN;
    }

    /** The dragged dot is back over the app's header icon: the finger or the dot's own middle lies within `reach` of the
     *  icon's middle (Stanislaus: dropped roughly over its place it goes back – a finger that took the dot at its edge is up
     *  to half a dot away from its middle). homeX or homeY < 0: the icon is not shown. */
    static boolean home(int fingerX, int fingerY, int dotX, int dotY, int homeX, int homeY, int reach) {
        if (homeX < 0 || homeY < 0) return false;
        return !dragged(fingerX - homeX, fingerY - homeY, reach) || !dragged(dotX - homeX, dotY - homeY, reach);
    }

    /** The middle of the red x the dragged dot is dropped on to hide the bubble (Stanislaus, 20.12.2026): at the bottom in
     *  the middle, `lift` px above the screen's bottom edge (above the navigation bar). */
    static int[] bin(int screenWidth, int screenHeight, int size, int lift) {
        return new int[] { screenWidth / 2, Math.max(size / 2, screenHeight - lift - size / 2) };
    }

    /** The dragged dot is over the red x: the finger or the dot's middle within `reach` of its middle (as home()). */
    static boolean overBin(int fingerX, int fingerY, int dotX, int dotY, int[] bin, int reach) {
        return bin != null && home(fingerX, fingerY, dotX, dotY, bin[0], bin[1], reach);
    }

    /** The finger let go within `edge` px of the left or right side: the dot becomes the tab there. */
    static boolean droppedAtEdge(float fingerX, int screenWidth, int edge) { return fingerX <= edge || fingerX >= screenWidth - edge; }

    /** The tab's side, and the side of the open panel's x: the side the dot's middle is nearer to. */
    static boolean left(int x, int width, int screenWidth) { return x + width / 2 < screenWidth / 2; }

    /** The x of a box of `width` glued to the side. */
    static int sideX(boolean left, int width, int screenWidth) { return left ? 0 : Math.max(0, screenWidth - width); }

    /**
     * The dot's place (`size` square, screen px) moved to where the open panel's mark can lie over it: its middle at least `side`, `top` and
     * `bottom` px inside the panel's room (BubbleTyping.room: left, top, width, height). So a dot at the very edge stands a few px off
     * it and never under the phone's own bars – and opening and closing the panel moves no mark. {x, y}.
     */
    static int[] rest(int x, int y, int size, int side, int top, int bottom, int[] room) {
        int left = room[0] + side - size / 2, first = room[1] + top - size / 2;
        return new int[] { left + clamp(x - left, 2 * side, room[2]), first + clamp(y - first, top + bottom, room[3]) };
    }

    /**
     * The opening panel's x and width, so that its mark, `inset` px in from one side, stays over the dot's middle: to the
     * right of the dot on the left half and to the left on the right half; to the other side when only there the whole
     * width fits; and where it fits on neither side, to the roomier one and that much narrower, but never under `least`
     * (its button row): the panel then reaches past the mark, which stands that much farther in. A dot nearer to the edge than rest()
     * lets it keeps the panel whole on the screen. Returns {x, width, 1 when the mark is at the panel's left, px the mark stands farther in}.
     */
    static int[] openSide(int dotX, int dotSize, int full, int least, int inset, int screenWidth) {
        int mid = dotX + dotSize / 2;
        int roomRight = screenWidth - (mid - inset), roomLeft = mid + inset;
        boolean right = left(dotX, dotSize, screenWidth);
        if ((right ? roomRight : roomLeft) < full) right = (right ? roomLeft : roomRight) >= full ? !right : roomRight >= roomLeft;
        int width = Math.min(Math.max(least, Math.min(full, right ? roomRight : roomLeft)), screenWidth);
        int x = clamp(right ? mid - inset : mid + inset - width, width, screenWidth);
        return new int[] { x, width, right ? 1 : 0, Math.max(0, right ? mid - inset - x : x + width - mid - inset) };
    }

    /**
     * The opening panel's y, so that its head's mark stays over the dot's middle: the head on top (the mark `markTop` px
     * under the panel's top); where the panel does not fit below that but does above, the head goes to the bottom (the mark
     * `markBottom` px above the panel's bottom). It goes there too where the panel fits below only until the keyboard comes, which
     * takes `keys` px of the room, and above are `rise` px more for what opens over the head: everything then grows upwards from the
     * mark, and the keyboard pushes nothing. Never above `floor` while it fits (below). Returns {y, 1 when the head goes to the bottom}.
     */
    static int[] openTop(int dotY, int dotSize, int height, int markTop, int markBottom, int floor, int room, int keys, int rise) {
        int mid = dotY + dotSize / 2;
        int down = mid - markTop, up = mid + markBottom - height, free = up - Math.max(0, floor);
        boolean flip = down + height > room ? free >= 0 : down + height > room - keys && free >= rise;
        return new int[] { below(flip ? up : down, height, floor, room), flip ? 1 : 0 };
    }

    /** The px of a room `room` high the keyboard will take: as many as the last one did in such a room, else a usual one's share of
     *  an upright room and nothing of a low one, where next to no place is left beside it. */
    static int keys(int last, int lastRoom, int room, int width) {
        return last > 0 && lastRoom == room ? last : room > width ? Math.round(room * 0.4f) : 0;
    }

    /**
     * The dot's stored place, taken on a screen of fromWidth × fromHeight, on today's: at the same distance from the side
     * it is nearer to and at the same share of the height, whole on the screen. {x, y}.
     */
    static int[] turned(int x, int y, int size, int fromWidth, int fromHeight, int screenWidth, int screenHeight) {
        if (fromWidth != screenWidth && !left(x, size, fromWidth)) x = screenWidth - (fromWidth - x);
        if (fromHeight != screenHeight && fromHeight > size) y = Math.round(y * (float) (screenHeight - size) / (fromHeight - size));
        return new int[] { clamp(x, size, screenWidth), clamp(y, size, screenHeight) };
    }

    /** The open panel dragged by (dx, dy) from where the finger came down (FCMWUW6A 30.11.2026), whole on the screen. {x, y}. */
    static int[] movePanel(int startX, int startY, float dx, float dy, int width, int height, int screenWidth, int screenHeight) {
        return new int[] { clamp(startX + Math.round(dx), width, screenWidth), clamp(startY + Math.round(dy), height, screenHeight) };
    }

    /** Height already excludes the bars. A floating keyboard reserves no bottom edge. */
    static int keyboardRoom(int height, int barBottom, int imeBottom) {
        return Math.max(1, height - Math.max(0, imeBottom - barBottom));
    }

    /** While the person types: the panel's y with its bottom above the keyboard's likely top (unchanged when it already is). */
    static int aboveKeyboard(int y, int height, int screenHeight) {
        int bottom = Math.round(screenHeight * ABOVE_KEYBOARD);
        return y + height <= bottom ? y : Math.max(0, bottom - height);
    }

    /**
     * The panel's y after its content changed height, so the send button (the row above the status line) keeps its place on
     * the screen: `height…` is the panel's whole height, `below…` what lies under the send row (status line, padding). The
     * part above the row's bottom grew by (heightAfter − belowAfter) − (heightBefore − belowBefore): the top moves up by that
     * much (down when it shrank), then the panel stays whole on the screen (so only a panel that cannot fit moves the button).
     */
    static int keepSend(int y, int heightBefore, int belowBefore, int heightAfter, int belowAfter, int screenHeight) {
        int grew = (heightAfter - belowAfter) - (heightBefore - belowBefore);
        return clamp(y - grew, heightAfter, screenHeight);
    }

    /** A screenshot of width × height scaled so its longest side is at most SHOT_MAX: {width, height}. */
    static int[] shotSize(int width, int height) {
        int longest = Math.max(width, height);
        if (longest <= SHOT_MAX || longest <= 0) return new int[] { width, height };
        float scale = SHOT_MAX / (float) longest;
        return new int[] { Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale)) };
    }
}
