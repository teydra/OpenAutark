// Owns: how large a picture of the shared screen is (ScreenShare) and how many pixels one row of Android's buffer holds.
// Pure Java, so the host test runs it. Never: captures.
package com.teydralab.autark.android.phoneuse;

final class ScreenSize {
    /** The short side of a picture at most: text stays readable, and a JPEG of it stays small. */
    static final int SHORT = 720;

    /** {width, height} of the pictures for a screen of this size: the same shape, never larger, even (video wants that). */
    static int[] of(int width, int height) {
        float scale = Math.min(1f, SHORT / (float) Math.max(1, Math.min(width, height)));
        return new int[] { even(width * scale), even(height * scale) };
    }

    /** The pixels of one buffer row, the padding at its end included (rowStride and pixelStride are bytes). */
    static int rowPixels(int rowStride, int pixelStride) { return rowStride / pixelStride; }

    private static int even(float side) { return Math.max(2, Math.round(side / 2) * 2); }

    private ScreenSize() {}
}
