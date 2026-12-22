package com.teydralab.autark.android.shell;

// The line a person types on when `adb shell` asks for a terminal: Java can open none, so the command runs on pipes and
// this plays what the terminal would do: shows what is typed, lets the last letter be taken back, hands a line over
// with Enter, knows Ctrl-C and Ctrl-D, and starts each line of output at the left.
// Owns: those few keys. Never: full-screen programs (vi, top without -b), arrow keys, history.

import java.io.ByteArrayOutputStream;

final class AdbServerTerminal {
    /** Free bytes before the text, for the head of the shell protocol. */
    private static final int HEAD = 5;

    static final class Typed {
        byte[] echo, lines;
        boolean interrupt, end;
    }

    private byte[] line = new byte[256];
    private int length;
    private int escape;

    synchronized Typed typed(byte[] bytes, int count) {
        ByteArrayOutputStream echo = head();
        ByteArrayOutputStream lines = new ByteArrayOutputStream();
        Typed typed = new Typed();
        for (int i = 0; i < count; i++) {
            int key = bytes[i] & 0xff;
            if (escaped(key)) continue;
            if (key == '\r' || key == '\n') {
                keep('\n');
                lines.write(line, 0, length);
                length = 0;
                echo.write('\r');
                echo.write('\n');
            } else if (key == 3) {
                typed.interrupt = true;
                length = 0;
                echo.write('^');
                echo.write('C');
                echo.write('\r');
                echo.write('\n');
            } else if (key == 4) {
                // At the start of a line it is the end; inside one it hands over what is there.
                if (length == 0) typed.end = true;
                lines.write(line, 0, length);
                length = 0;
            } else if (key == 8 || key == 127) {
                if (length == 0) continue;
                // One letter can be several bytes of UTF-8.
                while (length > 1 && (line[length - 1] & 0xc0) == 0x80) length--;
                length--;
                echo.write('\b');
                echo.write(' ');
                echo.write('\b');
            } else if (key >= ' ' || key == '\t') {
                keep(key);
                echo.write(key);
            }
        }
        typed.echo = echo.toByteArray();
        typed.lines = lines.toByteArray();
        return typed;
    }

    /** Output as a terminal shows it; HEAD free bytes come first. */
    byte[] shown(byte[] bytes, int at, int count) {
        ByteArrayOutputStream text = head();
        for (int i = at; i < at + count; i++) {
            if (bytes[i] == '\n') text.write('\r');
            text.write(bytes[i]);
        }
        return text.toByteArray();
    }

    /** Arrow and function keys: Escape, a bracket or O, digits, a letter. They do nothing here. */
    private boolean escaped(int key) {
        if (escape == 0) {
            if (key != 27) return false;
            escape = 1;
        } else if (escape == 1) {
            escape = key == '[' || key == 'O' ? 2 : 0;
        } else if (key >= '@' && key <= '~') {
            escape = 0;
        }
        return true;
    }

    private void keep(int key) {
        if (length == line.length) line = java.util.Arrays.copyOf(line, length * 2);
        line[length++] = (byte) key;
    }

    private static ByteArrayOutputStream head() {
        ByteArrayOutputStream text = new ByteArrayOutputStream();
        text.write(new byte[HEAD], 0, HEAD);
        return text;
    }
}
