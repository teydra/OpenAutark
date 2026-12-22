/* What talloc.c takes from Samba's libreplace, for Android's C library alone (build.sh compiles that one file, no configure).
 * Owns: the includes and the few macros talloc.c uses. Never: replaces a function the C library has. */
#ifndef AUTARK_TALLOC_REPLACE_H
#define AUTARK_TALLOC_REPLACE_H
#include <errno.h>
#include <stdarg.h>
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/types.h>
#include <unistd.h>
#define _PUBLIC_ __attribute__((visibility("default")))
#define HAVE_VA_COPY 1
#define HAVE_CONSTRUCTOR_ATTRIBUTE 1
#define HAVE_SYS_AUXV_H 1
#define HAVE_GETAUXVAL 1
#ifndef MIN
#define MIN(a, b) ((a) < (b) ? (a) : (b))
#endif
#ifndef MAX
#define MAX(a, b) ((a) > (b) ? (a) : (b))
#endif
#define discard_const(ptr) ((void *)((uintptr_t)(ptr)))
#define discard_const_p(type, ptr) ((type *)discard_const(ptr))
#endif
