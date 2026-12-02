// Owns: a host stand-in for android.content.res.Resources (the screen size UseLink's attach reports). Never: Android's.
package android.content.res;

public class Resources {
    public android.util.DisplayMetrics getDisplayMetrics() {
        android.util.DisplayMetrics metrics = new android.util.DisplayMetrics();
        metrics.widthPixels = 1080;
        metrics.heightPixels = 2400;
        return metrics;
    }
}