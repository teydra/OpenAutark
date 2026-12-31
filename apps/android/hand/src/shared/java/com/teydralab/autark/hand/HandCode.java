// Owns: the words between Autark and its control add-on, compiled into both. An add-on on a phone is never replaced, so a number here
// keeps its meaning for ever and its fields their order; something new gets a new number, and the app asks VERSION before it uses it.
// Never: a rule about what may be done – those stand in the app.
package com.teydralab.autark.hand;

public final class HandCode {
    private HandCode() { }

    public static final int VERSION = 1;
    /** The app's service that the add-on binds to. */
    public static final String ACTION = "com.teydralab.autark.HAND";
    /** The add-on's screen that asks Android for rights of its own; RIGHTS: which, a String[]. Opened for a result, RESULT_OK: all given. */
    public static final String ASK = "com.teydralab.autark.hand.Ask", RIGHTS = "rights";
    /** A good page for a tree, in bytes: Android carries 1 MB at a time for a whole app. 0 sends the node alone. */
    public static final int PAGE = 200_000;

    // The app asks the add-on. Every answer begins with writeNoException.
    public static final int STATE = 1;         // -> int version, bool hands, bool ears
    public static final int INFO = 2;          // -> AccessibilityServiceInfo or null
    public static final int SET_INFO = 3;      // AccessibilityServiceInfo
    public static final int WINDOWS = 4;       // int display -> int count, each: AccessibilityWindowInfo, int id of the window it belongs to (-1: none)
    public static final int ROOT = 5;          // window or null (the active one), int page -> tree
    public static final int CHILD = 6;         // node, int index, int page -> tree
    public static final int PARENT = 7;        // node, int page -> tree
    public static final int FOCUS = 8;         // node or null, int kind, int page -> tree
    public static final int REFRESH = 9;       // node, int page -> tree (absent: it is gone)
    public static final int ACT = 10;          // node, int action, Bundle -> bool
    public static final int FIND = 11;         // node, bool byId, String, int page -> int count, tree each
    public static final int SOURCE = 12;       // AccessibilityEvent, int page -> tree
    public static final int GLOBAL = 13;       // int action -> bool
    public static final int GESTURE = 14;      // answer binder, int display, int strokes, each: int id, int continues (-1), bool goesOn, long start, long ms, float[] points -> bool sent
    public static final int SHOT = 15;         // answer binder, int display
    public static final int SHOT_WINDOW = 16;  // answer binder, int window
    public static final int FRAME = 17;        // int id, WindowManager.LayoutParams, int color, Region that takes touches (Android 13+) or null: puts it up, or changes it
    public static final int PICTURE = 18;      // int id, SurfaceControlViewHost.SurfacePackage
    public static final int UNFRAME = 19;      // int id
    public static final int NOTICES = 20;      // -> int count (-1: not known), String key each; one of them whole: NOTICE
    public static final int NOTICE_GONE = 21;  // String key
    public static final int MIC = 22;          // int source, int rate, int channels, int encoding, int bytes -> bool, int session, int device type, String device name, ParcelFileDescriptor
    public static final int START = 23;        // Intent, Bundle
    public static final int KEYBOARD = 24;     // int show mode -> bool
    public static final int OFF = 25;          // the accessibility service switches itself off
    public static final int FRESH = 26;        // -> bool: Android's kept copy of the screen is dropped, the next reading is new (Android 13+)
    public static final int NOTICE = 27;       // String key -> StatusBarNotification or null (gone)
    // The next eight: the field with the input focus, as a keyboard has it (Android 13+, only while FLAG_INPUT_METHOD_EDITOR is set: SET_INFO).
    // Their bool: there was a field to give it to; what the field made of it, the field shows.
    public static final int EDITOR = 28;       // -> EditorInfo or null (no field)
    public static final int WRITE = 29;        // CharSequence (TextUtils), int cursor (1: behind it) -> bool
    public static final int PRESS = 30;        // KeyEvent -> bool
    public static final int EDITOR_ACTION = 31; // int action (EditorInfo.IME_ACTION_...) -> bool
    public static final int MENU_ACTION = 32;  // int id (android.R.id.paste ...) -> bool
    public static final int SELECT = 33;       // int start, int end -> bool
    public static final int DELETE = 34;       // int characters before the cursor, int behind it -> bool
    public static final int AROUND = 35;       // int characters before the cursor, int behind it, int flags -> SurroundingText or null
    /** A node with what Android gives only when asked, in its extras: where each character stands (EXTRA_DATA_TEXT_CHARACTER_LOCATION_KEY) and the like. */
    public static final int EXTRA = 36;        // node, String key, Bundle, int page -> tree (absent: it is gone)
    public static final int LAST = EXTRA;

    /** A broadcast from the app to the add-on, without content: the app runs, so the add-on may bind now and not only at its next look. */
    public static final String AWAKE = "com.teydralab.autark.hand.AWAKE";

    // "or null": int 0, or 1 and the object. A tree: int 0 (none), or 2 (there, but the page was full: ask with CHILD), or 1, the node,
    // int count of its children, and each child as a tree. A bool is an int, 0 or 1.

    // The add-on tells the app, one way.
    public static final int HELLO = 1;         // binder for the numbers above, int version, bool hands, bool ears
    public static final int NOW = 2;           // bool hands, bool ears
    public static final int EVENT = 3;         // AccessibilityEvent
    public static final int INTERRUPT = 4;
    public static final int POSTED = 5;        // String key, StatusBarNotification or null (too large to travel along: ask with NOTICE)
    public static final int REMOVED = 6;       // String key, StatusBarNotification or null (too large)
    public static final int TOKEN = 7;         // int frame, int width, int height, host token, InputTransferToken or null (Android 15+); again at each new size
    public static final int TOUCH = 8;         // int frame, MotionEvent (one outside the frame)
    public static final int KEY = 9;           // int frame, KeyEvent

    // To an answer binder, one way.
    public static final int DONE = 1;          // GESTURE: bool finished. SHOT: int error (0: none), then HardwareBuffer, int colour space id, long time
}
