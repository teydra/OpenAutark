// What gate.c offers: to jni.c in the app and to gate_test.c on a Linux machine.
#pragma once

#define GATE_ROOTS 4

/**
 * Closes the app's data for every thread of this process, for good.
 * own: the code's folder. settings: the folder of all the app's settings; in it the code has the names that begin with prefix.
 * app: the app's data folders, at most GATE_ROOTS. Every folder must exist.
 * NULL once the gate stands and was seen to hold; else why not, and then no code may run in this process.
 */
const char *gate_close(const char *own, const char *settings, const char *prefix, const char *const *app, int count);
