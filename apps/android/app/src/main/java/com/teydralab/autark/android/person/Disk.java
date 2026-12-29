// Owns: the few steps My ID takes on the disk, so that a test can stop the app between any two of them and in the middle of one.
// In the app it is FolderDisk, with a folder of My ID's own.
package com.teydralab.autark.android.person;

import java.io.File;
import java.io.IOException;

public interface Disk {
    /** What stands in the file `name`; null: there is none. */
    byte[] read(String name) throws IOException;
    /** Writes the file `name` anew. When it returns, all of it is on the disk; after a stop on the way the file may hold a part. */
    void write(String name, byte[] bytes) throws IOException;
    /** Gives the file `from` the name `to`, in place of one that has it: at any moment either the old or the new one stands there whole. */
    void move(String from, String to) throws IOException;
    /** Right too when there is none. */
    void delete(String name) throws IOException;
    /** Adds to the end of the file `name`, which there may be none of yet. After a stop on the way a part of it may stand there. */
    void append(String name, byte[] bytes) throws IOException;
    /** The folder `name` in this one. */
    Disk within(String name);
    /** The same as a folder, for what keeps files of its own there (relay/Texts); null: it is none. */
    default File folder() { return null; }
}
