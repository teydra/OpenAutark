// Owns: a host stand-in for android.os.Build (the device name UseLink's hello sends). Never: Android's.
package android.os;

public final class Build {
    public static final String MANUFACTURER = "Host";
    public static final String MODEL = "Test phone";
    private Build() { }
}