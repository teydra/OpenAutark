/* Linked into proot, never read. On arm64 Android's C library ends a static program at its start ("executable's TLS segment is
 * underaligned: alignment is 8 …, needs to be at least 64 for ARM64 Bionic") unless its thread-local part is aligned to 64 bytes;
 * one aligned thread-local byte sees to that. Built with -fno-emulated-tls: for the app's oldest Android clang would otherwise keep
 * the byte outside that part. Seen on the arm64 machine in CI on 22 Dec 2026; the x86_64 emulator has no such rule and never shows it. */
__attribute__((used, aligned(64))) __thread char autark_tls_align;
