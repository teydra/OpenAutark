// Owns: whether "Hey Autark" listens now, and if not, why (task 2.1.99, the owner on 22. and 23.12.2026: a closed text field of the
// bubble must not switch it off): with the switch on it listens while the bubble is there – open, only the round one or tucked in,
// whether or not it is drawn just now, any app in front, Autark's own too, the app swiped away – and on the locked or
// dark phone with that switch, whether or not a PC can be reached (task 8.1.28, the owner on 24.12.2026: with the display off and no
// internet it did nothing): without one the phone takes down what he says and keeps it (LaterTake).
// Once the person put the bubble away, it rests until the bubble is back, and on a dark phone nobody is at until somebody is there again
// (WakeRest). Each reason has its line for the phone's log (state and reason, never speech) and what
// the notice says meanwhile, so a deaf phone never says that it listens. Pure (WakeWhenTest).
// Never: the microphone, the switches, or when a lost microphone is tried again (WakePace).
package com.teydralab.autark.android.phoneuse;

enum WakeWhen {
    LISTENS("listening", "Listening for “Hey Autark”"),
    OFF("the switch is off", "“Hey Autark” is off"),
    RIGHT("the microphone is not allowed", "“Hey Autark” needs the microphone · tap to open Autark"),
    UNLINKED("no company is open on this phone", "“Hey Autark” waits · tap to open Autark"),
    /** Dropped on the red x or pushed back into the app's icon by the person; a bubble that only is not drawn just now is there. */
    HIDDEN("the bubble is put away", "“Hey Autark” rests while the bubble is put away"),
    LOCKED("the phone is locked and its switch for that is off", "“Hey Autark” rests until you unlock the phone"),
    /** Dark, and nobody was there for a while (WakeRest, which decides it: TodoButton.followWake sets this one over a state that may listen). */
    RESTS("nobody is there, it rests", "“Hey Autark” rests · press the power button"),
    /** Locked and no PC: it listens all the same, and what is said waits on the phone until a PC can read it. */
    ALONE("listening, and what is said is kept until a PC is reached", "Listening for “Hey Autark” · no connection, your words are kept"),
    /** A call, a dictation, a recording: it comes back by itself, and that voice shows on its own. */
    BUSY("the microphone is in use", "Listening for “Hey Autark”"),
    /** The listener is open, but Android gives another app the sound (MicWatch.others) and this one silence until that ends. */
    TAKEN("another app has the microphone", "“Hey Autark” waits · another app uses the microphone"),
    LOST("the microphone gave no sound and is tried again soon", "“Hey Autark” gets no sound · tap to open Autark");

    private final String log;
    private final String notice;

    WakeWhen(String log, String notice) { this.log = log; this.notice = notice; }

    /** The first reason that keeps it from listening, as the phone stands. */
    static WakeWhen now(boolean on, boolean right, boolean linked, boolean hidden, boolean dark, boolean darkToo, boolean reached, boolean busy) {
        if (!on) return OFF;
        if (!right) return RIGHT;
        if (!linked) return UNLINKED;
        if (hidden) return HIDDEN;
        if (dark && !darkToo) return LOCKED;
        return busy ? BUSY : dark && !reached ? ALONE : LISTENS;
    }

    /** The notice's line (KeepAlive.hears). `lifts`: this phone feels a lift (WakeSense), so a rest may promise that way back, too. */
    String notice(boolean lifts) { return this == RESTS && lifts ? notice + " or lift the phone" : notice; }

    /** With what became of it: it may listen, but no listener runs (its microphone went, or could not be had). */
    WakeWhen heard(boolean runs) { return listens() && !runs ? LOST : this; }

    private boolean listens() { return this == LISTENS || this == ALONE; }

    /** The phone's state lets it listen, whoever has the microphone at the moment. */
    boolean may() { return listens() || this == BUSY || this == TAKEN || this == LOST; }

    /** The log's line, one per change. */
    String line(boolean dark, boolean front, boolean bubble) {
        return (listens() ? "" : "not listening: ") + log + " (" + (dark ? "locked or dark" : front ? "Autark in front" : "open")
                + (bubble ? ", bubble out)" : ", no bubble)");
    }
}
