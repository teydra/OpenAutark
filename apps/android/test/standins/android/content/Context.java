// Owns: a host stand-in for android.content.Context – only what phoneuse/UseLink reads (test.ps1 compiles test/standins with
// the host tests; the app's own build never sees it). Never: an Android Context.
package android.content;

public class Context {
    public Context getApplicationContext() { return this; }
    public android.content.res.Resources getResources() { return new android.content.res.Resources(); }
}